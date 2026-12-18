import { v4 as uuidv4 } from 'uuid';
import { Database } from '../database/index.js';
import { AssetRow, ChangeLogRow } from '../types/index.js';
import { toCamelCase } from '../utils/mapper.js';
import { AuditLogService } from './audit-log.service.js';
import { CodePrefixService } from './code-prefix.service.js';
import { recordAssetChange } from '../utils/asset-change-log.js';
import { AssetTransferService, type TransferActor } from './asset-transfer.service.js';
import { macFieldLabels, macFormatError, normalizeMacAddress, parseAssetValues, type MacField } from '../utils/asset-values.js';
import dayjs from 'dayjs';

function stringifyArray(val: unknown): string {
  return JSON.stringify(parseAssetValues(val));
}

function getNow(): string { return dayjs().format('YYYY-MM-DD HH:mm:ss'); }

const ASSET_SORT_FIELDS = new Map<string, string>([
  ['createdAt', 'created_at'], ['updatedAt', 'updated_at'],
  ['assetCode', 'asset_code'], ['purchaseDate', 'purchase_date'],
  ['created_at', 'created_at'], ['updated_at', 'updated_at'],
  ['asset_code', 'asset_code'], ['purchase_date', 'purchase_date'],
  ['name', 'name'], ['type', 'type'],
  ['serialNumber', 'serial_number'],
  ['department', 'department'], ['status', 'status'], ['location', 'location'],
  ['detailedLocation', 'detailed_location'],
  ['user', '"user"'], ['wiredMacs', 'wired_macs'], ['wirelessMacs', 'wireless_macs'],
  ['bmcMac', 'bmc_mac'],
  ['bmcMacs', 'bmc_mac'],
]);

function assetOrderBy(sortBy?: string, sortOrder?: string): string {
  const column = ASSET_SORT_FIELDS.get(sortBy || '') || 'created_at';
  const direction = sortOrder === 'asc' ? 'ASC' : 'DESC';
  if (column === 'asset_code') return `${column} ${direction}`;
  return `${column} ${direction}, asset_code ASC`;
}

function toAssetResponse(row: Record<string, unknown>, includeRemark = true): AssetRow {
  const asset = toCamelCase(row) as AssetRow & {
    wiredMacs?: unknown;
    wirelessMacs?: unknown;
    bmcMac: string;
    bmcMacs: string[];
    hostnames?: unknown;
  };
  asset.wiredMacs = parseAssetValues(asset.wiredMacs);
  asset.wirelessMacs = parseAssetValues(asset.wirelessMacs);
  asset.bmcMacs = parseAssetValues(row.bmc_macs ?? row.bmc_mac);
  asset.bmcMac = asset.bmcMacs[0] ?? '';
  asset.hostnames = parseAssetValues(asset.hostnames);
  if (!includeRemark) asset.remark = '';
  return asset;
}

type AssetQuery = {
  keyword?: string; user?: string; type?: string; department?: string;
  status?: string; location?: string; locationExact?: boolean; detailedLocation?: string; detailedLocationExact?: boolean;
  sortBy?: string; sortOrder?: string; includeRemark?: boolean;
};

function assetFilter(params: AssetQuery) {
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (params.keyword) {
    const fields = ['name', 'asset_code', 'serial_number', '"user"', 'detailed_location', 'wired_macs', 'wireless_macs', 'bmc_mac', 'bmc_macs', 'hostnames'];
    if (params.includeRemark !== false) fields.push('remark');
    conditions.push(`(${fields.map((field) => `${field} LIKE ?`).join(' OR ')})`);
    values.push(...fields.map(() => `%${params.keyword}%`));
  }
  if (params.user) { conditions.push('"user" = ?'); values.push(params.user); }
  if (params.type) { conditions.push('type = ?'); values.push(params.type); }
  if (params.department) { conditions.push('department = ?'); values.push(params.department); }
  if (params.status) { conditions.push('status = ?'); values.push(params.status); }
  if (params.location) {
    conditions.push(params.locationExact ? 'TRIM(location) = ?' : 'location LIKE ?');
    values.push(params.locationExact ? params.location.trim() : `%${params.location}%`);
  }
  if (params.detailedLocation) {
    conditions.push(params.detailedLocationExact ? 'TRIM(detailed_location) = ?' : 'INSTR(LOWER(detailed_location), LOWER(?)) > 0');
    values.push(params.detailedLocation);
  }
  return { whereClause: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

/** 动态解析使用人与登录用户的关联（存储的owner_username为空时，按 cn_name → real_name → username 匹配启用用户） */
function enrichOwnerUsername(db: Database, rows: Record<string, unknown>[]): void {
  const pending = rows.filter((r) => !r.owner_username && r.user);
  if (pending.length === 0) return;
  const users = db.all("SELECT username, real_name, cn_name FROM users WHERE status = 'active'");
  const byCn = new Map<string, string>();
  const byReal = new Map<string, string>();
  const byUsername = new Map<string, string>();
  for (const u of users) {
    const username = String(u.username);
    byUsername.set(username, username);
    if (u.cn_name) byCn.set(String(u.cn_name), username);
    if (u.real_name) byReal.set(String(u.real_name), username);
  }
  for (const r of pending) {
    const name = String(r.user);
    r.owner_username = byCn.get(name) || byReal.get(name) || byUsername.get(name) || '';
  }
}

export class AssetUpdateError extends Error {
  constructor(readonly status: 400 | 403 | 409, message: string) { super(message); }
}

function submittedSerialNumber(value: unknown, current = ''): string {
  if (value == null) return current;
  if (typeof value !== 'string') throw new AssetUpdateError(400, 'SN号必须是文本');
  return value.trim();
}

function validateMacList(input: unknown, field: MacField, current: string[] = []): string[] {
  if (!Array.isArray(input)) throw new AssetUpdateError(400, `${macFieldLabels[field]}必须是地址列表`);
  // 不改动的旧地址列表可以保留；新增或修改列表时校验每条地址。
  if (input.length === current.length && input.every((value, index) => value === current[index])) return current;
  const addresses = new Set<string>();
  for (const entry of input) {
    const address = typeof entry === 'string' ? normalizeMacAddress(entry) : null;
    if (address === null) throw new AssetUpdateError(400, macFormatError(field));
    if (address) addresses.add(address);
  }
  return [...addresses];
}

function submittedMacs(value: unknown, field: 'wiredMacs' | 'wirelessMacs', saved?: unknown): string {
  const current = parseAssetValues(saved);
  if (value == null) return JSON.stringify(current);
  let input: unknown = value;
  if (typeof value === 'string') {
    input = [value];
    if (value.trimStart().startsWith('[')) {
      try { input = JSON.parse(value); } catch { /* 后续按地址格式报错 */ }
    }
  }
  return JSON.stringify(validateMacList(input, field, current));
}

function submittedBmcMacs(data: Record<string, unknown>, current: string[] = []): string[] {
  if (data.bmcMacs === undefined && data.bmcMac === undefined) return current;
  const input = data.bmcMacs === undefined ? [data.bmcMac ?? '', ...current.slice(1)] : data.bmcMacs;
  return validateMacList(input, 'bmcMacs', current);
}

export class AssetService {
  private db: Database;
  private auditLogService: AuditLogService;
  private codePrefixService: CodePrefixService;
  constructor(db: Database, auditLogService: AuditLogService) { this.db = db; this.auditLogService = auditLogService; this.codePrefixService = new CodePrefixService(db, auditLogService); }

  list(params: AssetQuery & { page: number; pageSize: number }): { items: AssetRow[]; total: number } {
    const { whereClause, values } = assetFilter(params);
    const countRow = this.db.get(`SELECT COUNT(*) as count FROM assets ${whereClause}`, values);
    const total = (countRow?.count as number) || 0;
    const offset = (params.page - 1) * params.pageSize;
    const items = this.db.all(`SELECT *, owner_username AS linked_owner_username,
      EXISTS(SELECT 1 FROM asset_transfers WHERE asset_id = assets.id AND status = 'pending') AS transfer_pending
      FROM assets ${whereClause} ORDER BY ${assetOrderBy(params.sortBy, params.sortOrder)} LIMIT ? OFFSET ?`, [...values, params.pageSize, offset]);
    enrichOwnerUsername(this.db, items);
    return { items: items.map((item) => toAssetResponse(item, params.includeRemark)), total };
  }

  getById(id: string): AssetRow | null {
    const row = this.db.get('SELECT * FROM assets WHERE id = ?', [id]);
    return row ? toAssetResponse(row) : null;
  }

  getViewDetails(id: string, includeRemark: boolean) {
    const asset = this.getById(id);
    return asset && (includeRemark ? asset : { ...asset, remark: '' });
  }

  getScanDetails(id: string) {
    const row = this.db.get(`SELECT asset_code, name, type, model, serial_number, department, "user", purchase_date,
      status, location, detailed_location, wired_macs, wireless_macs, bmc_mac, bmc_macs, hostnames, created_at, updated_at FROM assets WHERE id = ?`, [id]);
    return row ? toAssetResponse(row) : null;
  }

  /**
   * 解析部门对应的编号前缀配置
   * 优先级：部门精确匹配 → 部门为空的全局默认配置 → 硬编码ZC
   */
  private resolvePrefixConfig(department: string): { prefix: string; suffix: string } {
    const row = this.db.get('SELECT prefix, suffix FROM code_prefixes WHERE department = ?', [department]) as Record<string, unknown> | undefined;
    if (row) return { prefix: String(row.prefix), suffix: String(row.suffix || '') };
    const def = this.db.get("SELECT prefix, suffix FROM code_prefixes WHERE department = ''") as Record<string, unknown> | undefined;
    if (def) return { prefix: String(def.prefix), suffix: String(def.suffix || '') };
    return { prefix: 'ZC', suffix: '' };
  }

  private matchTypedOwner(value: string): { user: string; ownerUsername: string } | undefined {
    const name = value.trim();
    if (!name) return undefined;
    const matches = this.db.all(`SELECT username, cn_name, real_name FROM users
      WHERE status = 'active' AND ldap_out_of_scope = 0
        AND (TRIM(cn_name) = ? OR TRIM(real_name) = ? OR username = ?) LIMIT 2`, [name, name, name]);
    if (matches.length !== 1) return undefined;
    const match = matches[0];
    return {
      user: String(match.cn_name || '').trim() || String(match.real_name || '').trim() || String(match.username),
      ownerUsername: String(match.username),
    };
  }

  create(data: Record<string, unknown>, userId: string, username: string, ip: string): AssetRow {
    const serialNumber = submittedSerialNumber(data.serialNumber);
    const wiredMacs = submittedMacs(data.wiredMacs, 'wiredMacs');
    const wirelessMacs = submittedMacs(data.wirelessMacs, 'wirelessMacs');
    const bmcMacs = submittedBmcMacs(data);
    // 资产编号：如果提供了则使用，否则根据前缀自动生成
    let assetCode = String(data.assetCode || '').trim();
    if (!assetCode) {
      // 自动生成：根据部门匹配前缀+后缀，未匹配则使用全局默认
      const { prefix, suffix } = this.resolvePrefixConfig(String(data.department || ''));
      assetCode = this.codePrefixService.generateNextCode(prefix, suffix);
    } else {
      // 手动输入时校验唯一性
      const existing = this.db.get('SELECT id FROM assets WHERE asset_code = ?', [assetCode]);
      if (existing) {
        throw new Error('资产编号已存在');
      }
    }
    const id = uuidv4();
    const now = getNow();
    const hostnames = stringifyArray(data.hostnames);
    const matched = data.matchOwnerByName === true && !data.ownerUsername && typeof data.user === 'string'
      ? this.matchTypedOwner(data.user) : undefined;
    const user = matched?.user ?? (data.user || '');
    const owner = matched?.ownerUsername ?? (data.ownerUsername || '');
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO assets (id, asset_code, name, type, model, serial_number, department, "user", owner_username, purchase_date, status, location, detailed_location, remark, wired_macs, wireless_macs, bmc_mac, bmc_macs, hostnames, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, assetCode, data.name || '', data.type || '其他', data.model || '', serialNumber, data.department || '', user, owner,
          data.purchaseDate || '', data.status || '在用', data.location || '', String(data.detailedLocation ?? '').trim(),
          data.remark || '', wiredMacs, wirelessMacs, bmcMacs[0] ?? '', JSON.stringify(bmcMacs), hostnames, now, now]
      );
      recordAssetChange(this.db, assetCode, data.name, '新增', `新增资产：${data.name}`, username);
      this.auditLogService.create({ userId, username, action: '新增资产', resource: 'assets',
        detail: `新增资产：${data.name}(${assetCode})${matched ? `；使用人：${user}；归属账号：${owner}` : ''}`, ip });
    });
    return this.getById(id)!;
  }

  update(id: string, data: Record<string, unknown>, actor: TransferActor): AssetRow | null {
    const existing = this.db.get('SELECT * FROM assets WHERE id = ?', [id]) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const serialNumber = submittedSerialNumber(data.serialNumber, String(existing.serial_number ?? ''));
    const currentCode = String(existing.asset_code);
    const currentUser = String(existing.user ?? '');
    const currentOwner = String(existing.owner_username ?? '');
    if ([data.assetCode, data.user, data.ownerUsername].some((value) => value != null && typeof value !== 'string')) {
      throw new AssetUpdateError(400, '资产编号、使用人和归属账号必须是文本');
    }
    const assetCode = typeof data.assetCode === 'string' ? data.assetCode.trim() : currentCode;
    const typedUser = typeof data.user === 'string' ? data.user.trim() : currentUser;
    const explicitOwner = typeof data.ownerUsername === 'string' ? data.ownerUsername.trim() : undefined;
    const matchRequested = data.matchOwnerByName === true && !explicitOwner && typeof data.user === 'string';
    const matched = matchRequested ? this.matchTypedOwner(typedUser) : undefined;
    const user = matched?.user ?? typedUser;
    const owner = matched?.ownerUsername ?? (matchRequested ? '' :
      explicitOwner ?? (user === currentUser ? currentOwner : ''));
    if (assetCode !== currentCode) {
      if (actor.role !== 'super_admin') throw new AssetUpdateError(403, '只有超级管理员可以修改资产编号');
      if (!assetCode) throw new AssetUpdateError(400, '资产编号不能为空');
      if (this.db.get('SELECT id FROM assets WHERE asset_code = ? AND id <> ?', [assetCode, id])) {
        throw new AssetUpdateError(409, `资产编号「${assetCode}」已存在`);
      }
    }
    if ((user !== currentUser || owner !== currentOwner) && (currentUser || currentOwner) && actor.role !== 'super_admin') {
      throw new AssetUpdateError(409, '更换已有资产的使用人请通过资产转交办理');
    }
    if (owner !== currentOwner && owner &&
        !this.db.get("SELECT id FROM users WHERE username = ? AND status = 'active' AND ldap_out_of_scope = 0", [owner])) {
      throw new AssetUpdateError(400, '所选归属账号不存在或未启用，请重新选择');
    }
    const now = getNow();
    const wiredMacs = submittedMacs(data.wiredMacs, 'wiredMacs', existing.wired_macs);
    const wirelessMacs = submittedMacs(data.wirelessMacs, 'wirelessMacs', existing.wireless_macs);
    const bmcMacs = submittedBmcMacs(data, parseAssetValues(existing.bmc_macs ?? existing.bmc_mac));
    const hostnames = stringifyArray(data.hostnames ?? existing.hostnames);
    this.db.transaction(() => {
      this.db.run(
        `UPDATE assets SET asset_code = ?, name = ?, type = ?, model = ?, serial_number = ?, department = ?, "user" = ?, owner_username = ?,
         purchase_date = ?, status = ?, location = ?, detailed_location = ?, remark = ?, wired_macs = ?, wireless_macs = ?,
         bmc_mac = ?, bmc_macs = ?, hostnames = ?, updated_at = ? WHERE id = ?`,
        [assetCode, String(data.name ?? existing.name), String(data.type ?? existing.type), String(data.model ?? existing.model), serialNumber,
          String(data.department ?? existing.department), user, owner, String(data.purchaseDate ?? existing.purchase_date),
          String(data.status ?? existing.status), String(data.location ?? existing.location),
          String(data.detailedLocation ?? existing.detailed_location).trim(), String(data.remark ?? existing.remark),
          wiredMacs, wirelessMacs, bmcMacs[0] ?? '', JSON.stringify(bmcMacs), hostnames, now, id]
      );
      if (owner !== currentOwner) new AssetTransferService(this.db).cancelPendingForOwnershipChange(actor, id);
      const updated = this.db.get('SELECT * FROM assets WHERE id = ?', [id])!;
      const fields = {
        asset_code: '资产编号', name: '名称', type: '类型', model: '型号', department: '部门', user: '使用人',
        owner_username: '归属账号', purchase_date: '购入日期', status: '状态', location: '位置',
        detailed_location: '详细位置', serial_number: 'SN号',
        remark: '备注', wired_macs: '有线 MAC', wireless_macs: '无线 MAC', bmc_macs: 'BMC MAC', hostnames: '主机名',
      };
      const arrayFields = new Set(['wired_macs', 'wireless_macs', 'bmc_macs', 'hostnames']);
      const privateFields = new Set(['remark', ...arrayFields]);
      const changed = Object.entries(fields).flatMap(([key, label]) => {
        const previous = key === 'bmc_macs' ? existing.bmc_macs ?? existing.bmc_mac : existing[key];
        if (arrayFields.has(key) ? stringifyArray(previous) === stringifyArray(updated[key]) : previous === updated[key]) return [];
        return [privateFields.has(key) ? `${label}已更新` : `${label}：${previous || '未设置'} → ${updated[key] || '未设置'}`];
      });
      const detail = changed.join('；');
      if (detail) {
        recordAssetChange(this.db, assetCode, updated.name,
          existing.status !== updated.status ? '状态变更' : '编辑', detail, actor.username);
      }
      this.auditLogService.create({ userId: actor.id, username: actor.username, action: '编辑资产', resource: 'assets',
        detail: `${updated.name}(${assetCode})：${detail || '未更改资产字段'}`, ip: actor.ip });
    });
    return this.getById(id);
  }

  delete(id: string, userId: string, username: string, ip: string): boolean {
    const existing = this.db.get('SELECT * FROM assets WHERE id = ?', [id]) as Record<string, unknown> | undefined;
    if (!existing) return false;
    this.db.transaction(() => {
      this.db.run('DELETE FROM assets WHERE id = ?', [id]);
      recordAssetChange(this.db, existing.asset_code, existing.name, '删除', `删除资产：${existing.name}`, username);
      this.auditLogService.create({ userId, username, action: '删除资产', resource: 'assets', detail: `删除资产：${existing.name}(${existing.asset_code})`, ip });
    });
    return true;
  }

  batchDelete(ids: string[], userId: string, username: string, ip: string): { deleted: number } {
    const placeholders = ids.map(() => '?').join(',');
    const assets = this.db.all(`SELECT * FROM assets WHERE id IN (${placeholders})`, ids);
    this.db.transaction(() => {
      this.db.run(`DELETE FROM assets WHERE id IN (${placeholders})`, ids);
      for (const asset of assets) recordAssetChange(this.db, asset.asset_code, asset.name, '删除', `批量删除资产：${asset.name}`, username);
      this.auditLogService.create({ userId, username, action: '批量删除资产', resource: 'assets', detail: `批量删除 ${assets.length} 条资产：${assets.map((asset) => asset.asset_code).join('、')}`, ip });
    });
    return { deleted: assets.length };
  }

  import(dataList: Record<string, unknown>[], userId: string, username: string, ip: string): { success: number; fail: number; errors: string[] } {
    let success = 0; let fail = 0; const errors: string[] = [];
    this.db.transaction(() => {
      for (let i = 0; i < dataList.length; i++) {
        const data = dataList[i];
        if (!data.name) { fail++; errors.push(`第${i + 1}行：资产名称不能为空`); continue; }
        if (!data.type) { fail++; errors.push(`第${i + 1}行：资产类型不能为空`); continue; }
        if (!data.status) { fail++; errors.push(`第${i + 1}行：资产状态不能为空`); continue; }
        try {
          const serialNumber = submittedSerialNumber(data.serialNumber);
          const wiredMacs = submittedMacs(data.wiredMacs, 'wiredMacs');
          const wirelessMacs = submittedMacs(data.wirelessMacs, 'wirelessMacs');
          const bmcMacs = submittedBmcMacs(data);
          const id = uuidv4();
          // 导入时如果提供了assetCode则使用，否则自动生成
          let assetCode = String(data.assetCode || '').trim();
          if (!assetCode) {
            const { prefix, suffix } = this.resolvePrefixConfig(String(data.department || ''));
            assetCode = this.codePrefixService.generateNextCode(prefix, suffix);
          } else {
            // 如果提供了assetCode，校验唯一性
            const existing = this.db.get('SELECT id FROM assets WHERE asset_code = ?', [assetCode]);
            if (existing) {
              fail++; errors.push(`第${i + 1}行：资产编号"${assetCode}"已存在`); continue;
            }
          }
          const now = getNow();
          const hostnames = stringifyArray(data.hostnames);
          // 归属用户：优先使用导入数据提供的值，否则按使用人姓名自动匹配（cn_name → real_name → username）
          let ownerUsername = String(data.ownerUsername || '').trim();
          const userName = String(data.user || '').trim();
          if (!ownerUsername && userName) {
            const findUserBy = (col: 'cn_name' | 'real_name' | 'username'): string => {
              const row = this.db.get(`SELECT username FROM users WHERE status = 'active' AND ${col} = ?`, [userName]) as Record<string, unknown> | undefined;
              return row ? String(row.username) : '';
            };
            ownerUsername = findUserBy('cn_name') || findUserBy('real_name') || findUserBy('username');
          }
          this.db.run(`INSERT INTO assets (id, asset_code, name, type, model, serial_number, department, "user", owner_username, purchase_date, status, location, detailed_location, remark, wired_macs, wireless_macs, bmc_mac, bmc_macs, hostnames, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, assetCode, String(data.name), String(data.type), String(data.model || ''), serialNumber, String(data.department || ''),
              String(data.user || ''), ownerUsername, String(data.purchaseDate || ''), String(data.status),
              String(data.location || ''), String(data.detailedLocation ?? '').trim(), String(data.remark || ''),
              wiredMacs, wirelessMacs, bmcMacs[0] ?? '', JSON.stringify(bmcMacs), hostnames, now, now]);
          recordAssetChange(this.db, assetCode, data.name, '导入', `导入资产：${data.name}`, username);
          success++;
        } catch (err) { fail++; errors.push(`第${i + 1}行：导入失败 - ${(err as Error).message}`); }
      }
    });
    this.auditLogService.create({ userId, username, action: '导入资产', resource: 'assets', detail: `导入资产：成功${success}条，失败${fail}条`, ip });
    return { success, fail, errors };
  }

  listAll(params: AssetQuery = {}): AssetRow[] {
    const { whereClause, values } = assetFilter(params);
    const items = this.db.all(`SELECT * FROM assets ${whereClause} ORDER BY ${assetOrderBy(params.sortBy, params.sortOrder)}`, values);
    enrichOwnerUsername(this.db, items);
    return items.map((item) => toAssetResponse(item, params.includeRemark));
  }

  getChangeLogs(params: { page: number; pageSize: number; assetCode?: string }): { items: ChangeLogRow[]; total: number } {
    const conditions: string[] = []; const values: unknown[] = [];
    if (params.assetCode) { conditions.push('asset_code = ?'); values.push(params.assetCode); }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRow = this.db.get(`SELECT COUNT(*) as count FROM change_logs ${whereClause}`, values);
    const total = (countRow?.count as number) || 0;
    const offset = (params.page - 1) * params.pageSize;
    const items = this.db.all(`SELECT * FROM change_logs ${whereClause} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`, [...values, params.pageSize, offset]);
    return { items: items.map((item) => toCamelCase(item) as ChangeLogRow), total };
  }

}
