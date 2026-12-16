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

export function createAssetLocationRouter(db: Database, column: 'location' | 'detailed_location' = 'location'): Router {
  const router = Router();
  const auditLogService = new AuditLogService(db);
  const managers = roleMiddleware(['super_admin', 'admin']);
  const detailed = column === 'detailed_location';
  const table = detailed ? 'asset_detailed_locations' : 'asset_locations';
  const label = detailed ? '详细位置' : '位置';
  const resource = detailed ? 'asset-detailed-locations' : 'asset-locations';
  router.use(authMiddleware);

  const listWithCount = () => db.all(`SELECT l.*, COALESCE(a.asset_count, 0) AS asset_count
      FROM ${table} l
      LEFT JOIN (
        SELECT TRIM(${column}) AS name, COUNT(*) AS asset_count FROM assets GROUP BY TRIM(${column})
      ) a ON a.name = l.name
      ORDER BY l.sort_order, l.name COLLATE NOCASE, l.name`).map(toCamelCase);

  registerCatalogReorder(router, db, table, listWithCount);
  router.get('/', (_req, res) => {
    res.json(success(listWithCount()));
  });

  // 筛选也支持资产上已有、但已不属于预设的位置。
  router.get('/options', (_req, res) => {
    const rows = db.all(`SELECT name FROM (
      SELECT name, sort_order, 0 AS unconfigured FROM ${table}
      UNION ALL
      SELECT DISTINCT TRIM(a.${column}) AS name, 0 AS sort_order, 1 AS unconfigured FROM assets a
      WHERE TRIM(a.${column}) <> '' AND NOT EXISTS (
        SELECT 1 FROM ${table} l WHERE l.name = TRIM(a.${column})
      )
    ) ORDER BY unconfigured, sort_order, name COLLATE NOCASE, name`);
    res.json(success(rows.map(({ name }) => name)));
  });

  router.post('/', managers, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json(error(40000, `${label}名称不能为空`));
      return;
    }
    if (db.get(`SELECT id FROM ${table} WHERE name = ?`, [name])) {
      res.status(409).json(error(40900, `${label}名称已存在`));
      return;
    }
    const id = uuidv4();
    db.transaction(() => {
      db.run(`INSERT INTO ${table} (id, name, sort_order)
        VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM ${table}))`, [id, name]);
      auditLogService.create({ userId: req.user!.userId, username: req.user!.username, action: `新增资产${label}`, resource, detail: name, ip: req.clientIp || req.ip || 'unknown' });
    });
    res.status(201).json(success(toCamelCase(db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]))));
  });

  router.put('/:id', managers, (req, res) => {
    const id = String(req.params.id);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json(error(40000, `${label}名称不能为空`));
      return;
    }
    const existing = db.get(`SELECT name FROM ${table} WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json(error(40400, `资产${label}不存在`));
      return;
    }
    if (db.get(`SELECT id FROM ${table} WHERE name = ? AND id != ?`, [name, id])) {
      res.status(409).json(error(40900, `${label}名称已存在`));
      return;
    }
    if (name !== existing.name) {
      db.transaction(() => {
        const affected = recordAffectedAssets(db, column, String(existing.name), name, `${label}变更`, req.user!.username);
        db.run(`UPDATE ${table} SET name = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`, [name, id]);
        db.run(`UPDATE assets SET ${column} = ?, updated_at = datetime('now', 'localtime') WHERE TRIM(${column}) = ?`, [name, existing.name]);
        auditLogService.create({ userId: req.user!.userId, username: req.user!.username, action: `编辑资产${label}`, resource, detail: `${existing.name} → ${name}，更新资产 ${affected} 台`, ip: req.clientIp || req.ip || 'unknown' });
      });
    }
    res.json(success(toCamelCase(db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]))));
  });

  router.delete('/:id', managers, (req, res) => {
    const id = String(req.params.id);
    const existing = db.get(`SELECT name FROM ${table} WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json(error(40400, `资产${label}不存在`));
      return;
    }
    db.transaction(() => {
      db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
      auditLogService.create({ userId: req.user!.userId, username: req.user!.username, action: `删除资产${label}预设`, resource, detail: String(existing.name), ip: req.clientIp || req.ip || 'unknown' });
    });
    res.json(success(null, '删除成功'));
  });

  return router;
}
