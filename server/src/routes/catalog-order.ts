import { Router } from 'express';
import { Database } from '../database/index.js';
import { roleMiddleware } from '../middleware/role.js';
import { moveCatalogItem, OrderedCatalog } from '../utils/catalog-order.js';
import { error, success } from '../utils/response.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { auditRequest } from '../utils/audit-request.js';

const catalogs = {
  asset_statuses: ['资产状态', 'asset-statuses'],
  asset_types: ['资产类型', 'asset-types'],
  asset_locations: ['资产位置', 'asset-locations'],
  asset_detailed_locations: ['资产详细位置', 'asset-detailed-locations'],
  departments: ['部门', 'departments'],
} as const;

export function registerCatalogReorder(router: Router, db: Database, table: OrderedCatalog, list: () => unknown[]) {
  const audit = new AuditLogService(db);
  const [label, resource] = catalogs[table];
  router.post('/reorder', roleMiddleware(['admin', 'super_admin']), (req, res) => {
    const { id, position, direction } = req.body || {};
    const legacyDirection = table === 'asset_statuses' && position === undefined && (direction === 'up' || direction === 'down');
    if (typeof id !== 'string' || !id || (!legacyDirection && (!Number.isSafeInteger(position) || position < 1))) {
      res.status(400).json(error(40000, '请填写有效的序号'));
      return;
    }
    if (!moveCatalogItem(db, table, id, legacyDirection ? direction : position, (name, from, to) => {
      auditRequest(audit, req, `${label}排序`, resource, `${name}：第 ${from} 位 → 第 ${to} 位`);
    })) {
      res.status(400).json(error(40000, '序号超出当前范围，或该条目已不存在'));
      return;
    }
    res.json(success(list(), '排序已更新'));
  });
}
