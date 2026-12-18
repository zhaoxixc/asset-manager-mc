import { v4 as uuidv4 } from 'uuid';
import { Database } from '../database/index.js';
import { InventoryTaskRow, InventoryRecordRow } from '../types/index.js';
import { toCamelCase } from '../utils/mapper.js';
import { AuditLogService } from './audit-log.service.js';
import { recordAssetChange } from '../utils/asset-change-log.js';
import { CATALOG_ORDER } from '../utils/catalog-order.js';
import { parseAssetValues } from '../utils/asset-values.js';
import type { TransferActor } from './asset-transfer.service.js';
import dayjs from 'dayjs';

function getNow(): string { return dayjs().format('YYYY-MM-DD HH:mm:ss'); }

const inventoryFilters = {
  department: { table: 'departments', column: 'department' },
  assetType: { table: 'asset_types', column: 'type' },
  location: { table: 'asset_locations', column: 'location' },
  detailedLocation: { table: 'asset_detailed_locations', column: 'detailed_location' },
} as const;

type InventoryScope = Record<keyof typeof inventoryFilters, string[]>;
const filterKeys = Object.keys(inventoryFilters) as (keyof InventoryScope)[];
type TaskWithRecords = Omit<InventoryTaskRow, 'scope_filters'> & { scope: InventoryScope; records: InventoryRecordRow[] };

// 旧任务没有 SN 快照；新任务即使当时未填写，也保留创建时的原值。
const inventorySerialNumber = "COALESCE(r.serial_number, a.serial_number, '') AS resolved_serial_number";

function inventoryRecordData({ resolved_serial_number, ...row }: Record<string, unknown>) {
  return toCamelCase({ ...row, serial_number: resolved_serial_number });
}

function taskData({ scope_filters, ...fields }: Record<string, unknown>) {
  const task = toCamelCase(fields);
  const scope: InventoryScope = {
    department: task.department && task.department !== '全部部门' ? [task.department] : [],
    assetType: task.assetType ? [task.assetType] : [],
    location: task.location ? [task.location] : [],
    detailedLocation: [],
  };
  if (typeof scope_filters === 'string' && scope_filters) {
    try {
      const saved = JSON.parse(scope_filters);
      for (const key of filterKeys) {
        if (Array.isArray(saved?.[key])) scope[key] = saved[key].filter((value: unknown) => typeof value === 'string');
      }
    } catch { /* 兼容旧任务及缺失的筛选快照 */ }
  }
  return { ...task, scope };
}

export class InventoryService {
  private db: Database;
  private auditLogService: AuditLogService;
  constructor(db: Database, auditLogService: AuditLogService) { this.db = db; this.auditLogService = auditLogService; }

  listLatest(keyword: string, status: string, pagination?: { page: number; pageSize: number }) {
    const conditions: string[] = [];
    const params: string[] = [];
    if (keyword) {
      const fields = ['a.asset_code', 'a.name', 'a."user"', 'a.detailed_location', 'a.serial_number'];
      conditions.push(`(${fields.map((field) =>
        `INSTR(LOWER(${field}), LOWER(?)) > 0`).join(' OR ')})`);
      params.push(...fields.map(() => keyword));
    }
    if (status) {
      conditions.push("COALESCE(i.status, '未盘点') = ?");
      params.push(status);
    }
    const from = `FROM assets a LEFT JOIN asset_inventory_latest i ON i.asset_id = a.id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}`;
    const limit = pagination ? 'LIMIT ? OFFSET ?' : '';
    const pageArgs = pagination ? [pagination.pageSize, (pagination.page - 1) * pagination.pageSize] : [];
    const items = this.db.all(`SELECT a.id AS asset_id, a.asset_code, a.name AS asset_name, a.type AS asset_type,
       a.department, a.location, a.detailed_location, a.serial_number, a."user" AS asset_user, COALESCE(i.status, '未盘点') AS status,
       i.checked_at, i.checked_by ${from}
       ORDER BY a.asset_code COLLATE NOCASE, a.id ${limit}`, [...params, ...pageArgs]);
    const total = pagination ? Number(this.db.get(`SELECT COUNT(*) AS total ${from}`, params)?.total ?? 0) : items.length;
    return { items: items.map(toCamelCase), total };
  }

  latestResult(assetId: string) {
    const row = this.db.get('SELECT status, checked_at, checked_by FROM asset_inventory_latest WHERE asset_id = ?', [assetId]);
    return row ? toCamelCase(row) : { status: '未盘点', checkedAt: null, checkedBy: null };
  }

  recordScan(assetId: string, status: '已盘点' | '异常', actor: TransferActor) {
    const asset = this.db.get('SELECT asset_code, name FROM assets WHERE id = ?', [assetId]);
    if (!asset) return null;
    const before = this.latestResult(assetId);
    const checkedAt = dayjs().format('YYYY-MM-DD HH:mm:ss.SSS');
    const detail = `长期盘点清单：${before.status} → ${status}`;
    this.db.transaction(() => {
      this.db.run(`INSERT INTO asset_inventory_latest (asset_id, status, checked_at, checked_by) VALUES (?, ?, ?, ?)
        ON CONFLICT(asset_id) DO UPDATE SET status = excluded.status, checked_at = excluded.checked_at, checked_by = excluded.checked_by`,
      [assetId, status, checkedAt, actor.username]);
      recordAssetChange(this.db, asset.asset_code, asset.name, '盘点更新', detail, actor.username);
      this.auditLogService.create({ userId: actor.id, username: actor.username, ip: actor.ip, action: '扫码盘点资产',
        resource: 'inventory', detail: `${asset.name}（${asset.asset_code}）${detail}` });
    });
    return { status, checkedAt, checkedBy: actor.username };
  }

  private withRecords(task: Record<string, unknown>): TaskWithRecords {
    const records = this.db.all(`SELECT r.*, ${inventorySerialNumber} FROM inventory_records r
      LEFT JOIN assets a ON a.id = r.asset_id WHERE r.task_id = ? ORDER BY r.created_at, r.rowid`, [task.id]);
    return { ...taskData(task), records: records.map(inventoryRecordData) } as TaskWithRecords;
  }

  listTasks(): TaskWithRecords[] {
    return this.db.all('SELECT * FROM inventory_tasks ORDER BY created_at DESC, rowid DESC').map((task) => this.withRecords(task));
  }

  getTask(id: string): TaskWithRecords | null {
    const task = this.db.get('SELECT * FROM inventory_tasks WHERE id = ?', [id]);
    return task ? this.withRecords(task) : null;
  }

  getPrintableTask(id: string, includeAssetRemark: boolean) {
    const task = this.db.get('SELECT * FROM inventory_tasks WHERE id = ?', [id]);
    if (!task) return null;
    const rows = this.db.all(`SELECT r.*, ${inventorySerialNumber},
      a.id AS current_id, a.asset_code AS current_asset_code, a.name AS current_name,
      a.type AS current_type, a.department AS current_department, a."user" AS current_user,
      a.location AS current_location, a.detailed_location AS current_detailed_location,
      a.status AS current_status, a.wired_macs AS current_wired_macs,
      a.wireless_macs AS current_wireless_macs, a.hostnames AS current_hostnames
      ${includeAssetRemark ? ', a.remark AS current_remark' : ''}
      FROM inventory_records r LEFT JOIN assets a ON a.id = r.asset_id
      WHERE r.task_id = ? ORDER BY r.created_at, r.rowid`, [id]);
    const records = rows.map(({
      current_id, current_asset_code, current_name, current_type, current_department, current_user,
      current_location, current_detailed_location, current_status, current_wired_macs, current_wireless_macs, current_hostnames,
      current_remark, ...record
    }) => ({
      ...inventoryRecordData(record),
      asset: current_id ? {
        assetCode: current_asset_code,
        name: current_name,
        type: current_type,
        department: current_department,
        user: current_user,
        location: current_location,
        detailedLocation: current_detailed_location,
        status: current_status,
        wiredMacs: parseAssetValues(current_wired_macs),
        wirelessMacs: parseAssetValues(current_wireless_macs),
        hostnames: parseAssetValues(current_hostnames),
        ...(includeAssetRemark ? { remark: current_remark } : {}),
      } : null,
    }));
    return { ...taskData(task), records };
  }

  filterOptions(): InventoryScope {
    const options: InventoryScope = { department: [], assetType: [], location: [], detailedLocation: [] };
    for (const key of filterKeys) {
      const { table, column } = inventoryFilters[key];
      const configured = this.db.all(`SELECT name FROM ${table} ORDER BY ${CATALOG_ORDER[table]}`);
      const existing = this.db.all(`SELECT DISTINCT TRIM(${column}) AS name FROM assets
        WHERE TRIM(${column}) <> '' ORDER BY name COLLATE NOCASE, name`);
      options[key] = [...new Set([...configured, ...existing].map(({ name }) => String(name).trim()).filter(Boolean))];
    }
    return options;
  }

  createTask(params: { scope: InventoryScope; name: string; userId: string; username: string; ip: string }): TaskWithRecords | null {
    const { scope } = params;
    const selectedFilters = filterKeys.filter((key) => scope[key].length > 0);
    const conditions = selectedFilters.map((key) => `TRIM(${inventoryFilters[key].column}) IN (SELECT value FROM json_each(?))`);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const assets = this.db.all(`SELECT id, asset_code, name, serial_number, department, type, location, detailed_location, "user" FROM assets ${where}
      ORDER BY department COLLATE NOCASE, type COLLATE NOCASE, location COLLATE NOCASE, asset_code`, selectedFilters.map((key) => JSON.stringify(scope[key])));
    if (!assets.length) return null;

    const taskId = uuidv4();
    const department = scope.department.join('、') || '全部部门';
    const assetType = scope.assetType.join('、');
    const location = scope.location.join('、');
    this.db.transaction(() => {
      this.db.run('INSERT INTO inventory_tasks (id, name, department, asset_type, location, scope_filters) VALUES (?, ?, ?, ?, ?, ?)',
        [taskId, params.name, department, assetType, location, JSON.stringify(scope)]);
      for (const asset of assets) {
        this.db.run(`INSERT INTO inventory_records (id, task_id, asset_id, asset_code, asset_name, serial_number, department, asset_type, location, detailed_location, asset_user)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [uuidv4(), taskId, asset.id, asset.asset_code, asset.name, asset.serial_number, asset.department, asset.type, asset.location, asset.detailed_location, asset.user]);
      }
      this.auditLogService.create({ userId: params.userId, username: params.username, action: '创建盘点任务', resource: 'inventory',
        detail: `${params.name}（${taskId}）：部门 ${department}；类型 ${assetType || '全部'}；位置 ${location || '全部'}；详细位置 ${scope.detailedLocation.join('、') || '全部'}；共 ${assets.length} 台`, ip: params.ip });
    });
    return this.getTask(taskId);
  }

  updateRecord(params: { taskId: string; recordId: string; status: string; remark: string; userId: string; username: string; ip: string }): InventoryRecordRow | null {
    const existing = this.db.get('SELECT * FROM inventory_records WHERE id = ? AND task_id = ?', [params.recordId, params.taskId]) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const now = getNow();
    const checkedAt = params.status !== '未盘点' ? now : '';
    const task = this.db.get('SELECT name FROM inventory_tasks WHERE id = ?', [params.taskId]);
    const detail = `任务「${task?.name || params.taskId}」：${existing.status} → ${params.status}${existing.remark !== params.remark ? '，备注已更新' : ''}`;
    this.db.transaction(() => {
      this.db.run('UPDATE inventory_records SET status = ?, remark = ?, checked_at = ?, updated_at = ? WHERE id = ?', [params.status, params.remark, checkedAt, now, params.recordId]);
      if (existing.status !== params.status || existing.remark !== params.remark) {
        recordAssetChange(this.db, existing.asset_code, existing.asset_name, '盘点更新', detail, params.username);
      }
      this.auditLogService.create({ userId: params.userId, username: params.username, action: '更新盘点记录', resource: 'inventory', detail: `${existing.asset_name}（${existing.asset_code}）${detail}`, ip: params.ip });
    });
    const updated = this.db.get(`SELECT r.*, ${inventorySerialNumber} FROM inventory_records r
      LEFT JOIN assets a ON a.id = r.asset_id WHERE r.id = ?`, [params.recordId]);
    return inventoryRecordData(updated!) as InventoryRecordRow;
  }

  deleteTask(id: string, userId: string, username: string, ip: string): boolean {
    const existing = this.db.get('SELECT * FROM inventory_tasks WHERE id = ?', [id]) as Record<string, unknown> | undefined;
    if (!existing) return false;
    // 级联删除：先删除盘点记录，再删除任务
    this.db.run('DELETE FROM inventory_records WHERE task_id = ?', [id]);
    this.db.run('DELETE FROM inventory_tasks WHERE id = ?', [id]);
    this.auditLogService.create({ userId, username, action: '删除盘点任务', resource: 'inventory', detail: `删除盘点任务：${existing.name}`, ip });
    this.db.scheduleSave();
    return true;
  }
}
