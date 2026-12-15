import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { Database } from '../database/index.js';
import { authMiddleware } from '../middleware/auth.js';
import { roleMiddleware } from '../middleware/role.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { toCamelCase } from '../utils/mapper.js';
import { error, success } from '../utils/response.js';
import { registerCatalogReorder } from './catalog-order.js';
import { recordAffectedAssets } from '../utils/asset-change-log.js';

export function createAssetLocationRouter(db: Database): Router {
  const router = Router();
  const auditLogService = new AuditLogService(db);
  const managers = roleMiddleware(['super_admin', 'admin']);
  router.use(authMiddleware);

  const listWithCount = () => db.all(`SELECT l.*, COALESCE(a.asset_count, 0) AS asset_count
      FROM asset_locations l
      LEFT JOIN (
        SELECT TRIM(location) AS name, COUNT(*) AS asset_count FROM assets GROUP BY TRIM(location)
      ) a ON a.name = l.name
      ORDER BY l.sort_order, l.name COLLATE NOCASE, l.name`).map(toCamelCase);

  registerCatalogReorder(router, db, 'asset_locations', listWithCount);
  router.get('/', (_req, res) => {
    res.json(success(listWithCount()));
  });

  // 筛选也支持资产上已有、但已不属于预设的位置。
  router.get('/options', (_req, res) => {
    const rows = db.all(`SELECT name FROM (
      SELECT name, sort_order, 0 AS unconfigured FROM asset_locations
      UNION ALL
      SELECT DISTINCT TRIM(a.location) AS name, 0 AS sort_order, 1 AS unconfigured FROM assets a
      WHERE TRIM(a.location) <> '' AND NOT EXISTS (
        SELECT 1 FROM asset_locations l WHERE l.name = TRIM(a.location)
      )
    ) ORDER BY unconfigured, sort_order, name COLLATE NOCASE, name`);
    res.json(success(rows.map(({ name }) => name)));
  });

  router.post('/', managers, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json(error(40000, '位置名称不能为空'));
      return;
    }
    if (db.get('SELECT id FROM asset_locations WHERE name = ?', [name])) {
      res.status(409).json(error(40900, '位置名称已存在'));
      return;
    }
    const id = uuidv4();
    db.transaction(() => {
      db.run(`INSERT INTO asset_locations (id, name, sort_order)
        VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM asset_locations))`, [id, name]);
      auditLogService.create({ userId: req.user!.userId, username: req.user!.username, action: '新增资产位置', resource: 'asset-locations', detail: name, ip: req.clientIp || req.ip || 'unknown' });
    });
    res.status(201).json(success(toCamelCase(db.get('SELECT * FROM asset_locations WHERE id = ?', [id]))));
  });

  router.put('/:id', managers, (req, res) => {
    const id = String(req.params.id);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json(error(40000, '位置名称不能为空'));
      return;
    }
    const existing = db.get('SELECT name FROM asset_locations WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json(error(40400, '资产位置不存在'));
      return;
    }
    if (db.get('SELECT id FROM asset_locations WHERE name = ? AND id != ?', [name, id])) {
      res.status(409).json(error(40900, '位置名称已存在'));
      return;
    }
    if (name !== existing.name) {
      db.transaction(() => {
        const affected = recordAffectedAssets(db, 'location', String(existing.name), name, '位置变更', req.user!.username);
        db.run("UPDATE asset_locations SET name = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [name, id]);
        db.run("UPDATE assets SET location = ?, updated_at = datetime('now', 'localtime') WHERE TRIM(location) = ?", [name, existing.name]);
        auditLogService.create({ userId: req.user!.userId, username: req.user!.username, action: '编辑资产位置', resource: 'asset-locations', detail: `${existing.name} → ${name}，更新资产 ${affected} 台`, ip: req.clientIp || req.ip || 'unknown' });
      });
    }
    res.json(success(toCamelCase(db.get('SELECT * FROM asset_locations WHERE id = ?', [id]))));
  });

  router.delete('/:id', managers, (req, res) => {
    const id = String(req.params.id);
    const existing = db.get('SELECT name FROM asset_locations WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json(error(40400, '资产位置不存在'));
      return;
    }
    db.transaction(() => {
      db.run('DELETE FROM asset_locations WHERE id = ?', [id]);
      auditLogService.create({ userId: req.user!.userId, username: req.user!.username, action: '删除资产位置预设', resource: 'asset-locations', detail: String(existing.name), ip: req.clientIp || req.ip || 'unknown' });
    });
    res.json(success(null, '删除成功'));
  });

  return router;
}
