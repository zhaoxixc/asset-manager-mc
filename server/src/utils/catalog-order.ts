import { Database } from '../database/index.js';

// 未保存过顺序的旧数据按原有规则排列；排序后使用独立的连续序号。
export const CATALOG_ORDER = {
  asset_statuses: 'sort_order, created_at, id',
  asset_types: 'sort_order, created_at, rowid',
  asset_locations: 'sort_order, name COLLATE NOCASE, name',
  asset_detailed_locations: 'sort_order, name COLLATE NOCASE, name',
  departments: 'sort_order, created_at, rowid',
} as const;

export type OrderedCatalog = keyof typeof CATALOG_ORDER;

export function moveCatalogItem(db: Database, table: OrderedCatalog, id: string, target: number | 'up' | 'down',
  onMoved: (name: string, from: number, to: number) => void): boolean {
  const rows = db.all(`SELECT id, name, sort_order FROM ${table} ORDER BY ${CATALOG_ORDER[table]}`);
  const from = rows.findIndex((row) => row.id === id);
  if (from < 0) return false;
  const to = typeof target === 'number' ? target - 1 : from + (target === 'up' ? -1 : 1);
  if (!Number.isInteger(to) || to < 0 || to >= rows.length) return false;
  if (from === to) return true;
  const [item] = rows.splice(from, 1);
  rows.splice(to, 0, item);
  db.transaction(() => {
    rows.forEach((row, index) => {
      const position = index + 1;
      if (row.sort_order !== position) {
        db.run(`UPDATE ${table} SET sort_order = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`, [position, row.id]);
      }
    });
    onMoved(String(item.name), from + 1, to + 1);
  });
  return true;
}
