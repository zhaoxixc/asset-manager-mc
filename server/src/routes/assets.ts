import { Router, Request, Response } from 'express';
import { Database } from '../database/index.js';
import { AssetService, AssetUpdateError } from '../services/asset.service.js';
import { AssetTransferService, TransferError } from '../services/asset-transfer.service.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { authMiddleware } from '../middleware/auth.js';
import { roleMiddleware } from '../middleware/role.js';
import { success, error, paginate } from '../utils/response.js';
import express from 'express';
import { auditRequest } from '../utils/audit-request.js';
import { httpOrigin } from '../utils/http-origin.js';

function locationFilters(query: Request['query']) {
  return {
    location: typeof query.location === 'string' ? query.location : undefined,
    locationExact: query.locationMatch === 'exact',
    detailedLocation: typeof query.detailedLocation === 'string' ? query.detailedLocation.trim() : undefined,
    detailedLocationExact: query.detailedLocationMatch === 'exact',
  };
}

export function createAssetRouter(db: Database): Router {
  const router = Router();
  const auditLogService = new AuditLogService(db);
  const assetService = new AssetService(db, auditLogService);
  const transfers = new AssetTransferService(db);
  const manageAssets = roleMiddleware(['admin', 'super_admin']);
  const canReadRemark = (req: Request) => ['admin', 'super_admin'].includes(req.user?.role || '') &&
    !!db.get(`SELECT id FROM users WHERE id = ? AND role IN ('admin', 'super_admin')
      AND status = 'active' AND ldap_out_of_scope = 0`, [req.user?.userId]);

  // 所有路由都需要认证
  router.use(authMiddleware);

  /** GET /api/assets - 资产列表（分页） */
  router.get('/', (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 10;
    const keyword = req.query.keyword as string | undefined;
    const user = req.query.user as string | undefined;
    const type = req.query.type as string | undefined;
    const department = req.query.department as string | undefined;
    const status = req.query.status as string | undefined;
    const sortBy = req.query.sortBy as string | undefined;
    const sortOrder = req.query.sortOrder as string | undefined;

    const result = assetService.list({
      page, pageSize, keyword, user, type, department, status, ...locationFilters(req.query), sortBy, sortOrder, includeRemark: canReadRemark(req),
    });

    res.json(paginate(result.items, result.total, page, pageSize));
  });

  /** GET /api/assets/export - 导出全部资产（无分页） */
  router.get('/export', (req: Request, res: Response) => {
    const keyword = req.query.keyword as string | undefined;
    const user = req.query.user as string | undefined;
    const type = req.query.type as string | undefined;
    const department = req.query.department as string | undefined;
    const status = req.query.status as string | undefined;
    const sortBy = req.query.sortBy as string | undefined;
    const sortOrder = req.query.sortOrder as string | undefined;
    const items = assetService.listAll({ keyword, user, type, department, status, ...locationFilters(req.query), sortBy, sortOrder, includeRemark: canReadRemark(req) });
    auditRequest(auditLogService, req, '读取资产导出数据', 'assets', `返回 ${items.length} 条资产`);
    res.json(success(items));
  });

  /** 登录后从扫码页或邮件进入对应资产。 */
  router.get('/:id/view', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const actor = transfers.actor(req.user!.userId, req.clientIp || req.ip || 'unknown');
      const asset = assetService.getViewDetails(String(req.params.id), actor.role === 'super_admin');
      if (!asset) { res.status(404).json(error(40400, '资产不存在或已移除')); return; }
      res.json(success(asset));
    } catch (err) {
      if (err instanceof TransferError) res.status(err.status).json(error(err.status * 100, err.message));
      else next(err);
    }
  });

  /** GET /api/assets/:id - 资产详情 */
  router.get('/:id', (req: Request, res: Response) => {
    const asset = assetService.getViewDetails(String(req.params.id), canReadRemark(req));
    if (!asset) {
      res.status(404).json(error(40400, '资产不存在'));
      return;
    }
    res.json(success(asset));
  });

  /** POST /api/assets - 新增资产 */
  router.post('/', manageAssets, (req: Request, res: Response) => {
    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    try {
      const asset = assetService.create(req.body, userId, username, ip);
      res.status(201).json(success(asset, '新增成功'));
    } catch (err) {
      const message = (err as Error).message || '新增失败';
      if (message.includes('已存在')) {
        res.status(409).json(error(40900, message));
      } else {
        res.status(400).json(error(40000, message));
      }
    }
  });

  /** PUT /api/assets/:id - 更新资产 */
  router.put('/:id', manageAssets, (req, res, next) => {
    try {
      const actor = transfers.actor(req.user!.userId, req.clientIp || req.ip || 'unknown',
        httpOrigin(`${req.protocol}://${req.get('host') || ''}`));
      if (!['admin', 'super_admin'].includes(actor.role)) {
        res.status(403).json(error(40300, '没有权限编辑资产'));
        return;
      }
      const asset = assetService.update(String(req.params.id), req.body || {}, actor);
      if (!asset) {
        res.status(404).json(error(40400, '资产不存在'));
        return;
      }
      res.json(success(asset, '更新成功'));
    } catch (err) {
      if (err instanceof AssetUpdateError || err instanceof TransferError) {
        res.status(err.status).json(error(err.status * 100, err.message));
      } else {
        next(err);
      }
    }
  });

  /** DELETE /api/assets/:id - 删除资产 */
  router.delete('/:id', manageAssets, (req: Request, res: Response) => {
    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const deleted = assetService.delete(String(req.params.id), userId, username, ip);
    if (!deleted) {
      res.status(404).json(error(40400, '资产不存在'));
      return;
    }
    res.json(success(null, '删除成功'));
  });

  /** POST /api/assets/batch-delete - 批量删除 */
  router.post('/batch-delete', manageAssets, (req: Request, res: Response) => {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json(error(40000, '请选择要删除的资产'));
      return;
    }
    if (ids.length > 500) {
      res.status(400).json(error(40000, '单次批量删除不能超过500条'));
      return;
    }

    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const result = assetService.batchDelete(ids, userId, username, ip);
    res.json(success(result, '批量删除成功'));
  });

  /** POST /api/assets/import - 导入资产（允许大请求体） */
  router.post('/import', manageAssets, express.json({ limit: '50mb' }), (req: Request, res: Response) => {
    const { assets } = req.body;
    if (!Array.isArray(assets) || assets.length === 0) {
      res.status(400).json(error(40000, '导入数据不能为空'));
      return;
    }

    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const result = assetService.import(assets, userId, username, ip);
    res.json(success(result));
  });

  return router;
}
