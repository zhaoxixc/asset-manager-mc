import { v4 as uuidv4 } from 'uuid';
import { Database } from '../database/index.js';

export function recordAssetChange(db: Database, assetCode: unknown, assetName: unknown, action: string, detail: string, operator: string) {
  db.run(`INSERT INTO change_logs (id, asset_code, asset_name, action, detail, operator_username)
    VALUES (?, ?, ?, ?, ?, ?)`, [uuidv4(), assetCode, assetName || '', action, detail, operator]);
}

/** 在修改目录项之前记录受影响的资产。 */
export function recordAffectedAssets(db: Database, field: 'department' | 'type' | 'status' | 'location' | 'detailed_location', oldValue: string,
  newValue: string, action: string, operator: string) {
  const column = field === 'location' || field === 'detailed_location' ? `TRIM(${field})` : field;
  const rows = db.all(`SELECT asset_code, name FROM assets WHERE ${column} = ?`, [oldValue]);
  const detail = `${oldValue} → ${newValue || '未设置'}`;
  rows.forEach((row) => recordAssetChange(db, row.asset_code, row.name, action, detail, operator));
  return rows.length;
}
