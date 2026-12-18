import { randomBytes } from 'node:crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { config } from '../config/index.js';
import { Database } from '../database/index.js';
import { authMiddleware } from '../middleware/auth.js';
import { AssetService } from '../services/asset.service.js';
import { InventoryService } from '../services/inventory.service.js';
import { AssetTransferService, TransferActor, TransferError } from '../services/asset-transfer.service.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { auditRequest } from '../utils/audit-request.js';
import { error, success } from '../utils/response.js';

export function createAssetQrRouter(db: Database) {
  const router = Router();
  const audit = new AuditLogService(db);
  const assets = new AssetService(db, audit);
  const inventory = new InventoryService(db, audit);
  const transfers = new AssetTransferService(db);

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/labels', authMiddleware, (req, res) => {
    const { assetIds } = req.body || {};
    if (!Array.isArray(assetIds) || !assetIds.length || assetIds.length > 100 ||
        assetIds.some((id) => typeof id !== 'string' || !id || id.length > 128)) {
      res.status(400).json(error(40000, '请选择 1 至 100 台有效资产'));
      return;
    }
    const ids = [...new Set<string>(assetIds)];
    const rows = db.all(`SELECT a.id, a.asset_code, q.token FROM assets a
      LEFT JOIN asset_qr_labels q ON q.asset_id = a.id
      WHERE a.id IN (${ids.map(() => '?').join(',')})`, ids);
    if (rows.length !== ids.length) {
      res.status(404).json(error(40400, '所选资产中有记录已不存在，请刷新后重试'));
      return;
    }
    const labels = rows.map((row) => ({ id: row.id, assetCode: row.asset_code, token: row.token || randomBytes(16).toString('base64url') }));
    const missing = labels.filter((label, index) => !rows[index].token);
    if (missing.length) {
      db.transaction(() => {
        for (const { id, token } of missing) {
          db.run('INSERT INTO asset_qr_labels (asset_id, token) VALUES (?, ?)', [id, token]);
        }
        auditRequest(audit, req, '生成资产扫码链接', 'assets', `${missing.length} 台资产：${missing.map(({ assetCode }) => assetCode).join('、')}`);
      });
    }
    const byId = new Map(labels.map((label) => [label.id, label]));
    res.json(success({ baseUrl: config.assetQrBaseUrl, labels: ids.map((id) => byId.get(id)) }));
  });

  const scannedAsset = (token: string) => /^[A-Za-z0-9_-]{22}$/.test(token)
    ? db.get(`SELECT a.id, a.asset_code, a."user", a.detailed_location, a.serial_number FROM asset_qr_labels q JOIN assets a ON a.id = q.asset_id WHERE q.token = ?`, [token])
    : undefined;

  router.get('/:token', (req, res) => {
    const asset = scannedAsset(String(req.params.token));
    if (!asset) { res.status(404).json(error(40400, '资产扫码链接无效或资产已移除')); return; }
    res.json(success({ assetCode: asset.asset_code }));
  });

  router.get('/:token/owner', (req, res) => {
    const asset = scannedAsset(String(req.params.token));
    if (!asset) { res.status(404).json(error(40400, '资产扫码链接无效或资产已移除')); return; }
    res.json(success({ user: asset.user }));
  });

  router.get('/:token/details', (req, res) => {
    const scanned = scannedAsset(String(req.params.token));
    const asset = scanned ? assets.getScanDetails(String(scanned.id)) : null;
    if (!asset) { res.status(404).json(error(40400, '资产扫码链接无效或资产已移除')); return; }
    res.json(success(asset));
  });

  const protectedScan = (action: (asset: { id: string; code: string; detailedLocation: string; serialNumber: string }, actor: TransferActor, req: Request) => unknown) =>
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = transfers.actor(req.user!.userId, req.clientIp || req.ip || 'unknown');
        const asset = scannedAsset(String(req.params.token));
        if (!asset) throw new TransferError(404, '资产扫码链接无效或资产已移除');
        res.json(success(action({
          id: String(asset.id), code: String(asset.asset_code),
          detailedLocation: String(asset.detailed_location), serialNumber: String(asset.serial_number),
        }, actor, req)));
      } catch (err) {
        if (err instanceof TransferError) res.status(err.status).json(error(err.status * 100, err.message));
        else next(err);
      }
    };

  router.get('/:token/transfer', authMiddleware, protectedScan(({ id }, actor) => transfers.transferForm(actor, id)));
  router.get('/:token/system-details', authMiddleware, protectedScan(({ id, code }, actor, req) => {
    const asset = assets.getViewDetails(id, actor.role === 'super_admin');
    if (!asset) throw new TransferError(404, '资产不存在');
    auditRequest(audit, req, '扫码查看资产详情', 'assets', `${code}（${id}）`);
    return asset;
  }));

  const requireInventoryAdmin = (actor: TransferActor) => {
    if (actor.role !== 'super_admin') throw new TransferError(403, '仅超级管理员可以扫码盘点');
  };
  router.get('/:token/inventory', authMiddleware, protectedScan(({ id, detailedLocation, serialNumber }, actor) => {
    requireInventoryAdmin(actor);
    return { ...inventory.latestResult(id), detailedLocation, serialNumber };
  }));
  router.post('/:token/inventory', authMiddleware, protectedScan(({ id }, actor, req) => {
    requireInventoryAdmin(actor);
    const status = req.body?.status;
    if (status !== '已盘点' && status !== '异常') throw new TransferError(400, '请选择盘点完成或盘点异常');
    const result = inventory.recordScan(id, status, actor);
    if (!result) throw new TransferError(404, '资产不存在');
    return result;
  }));

  return router;
}
