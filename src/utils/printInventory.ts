import type { Asset, InventoryRecord, InventoryTask } from '../types';
import { InventoryStatus } from '../types';

type PrintAsset = Pick<Asset, 'assetCode' | 'name' | 'type' | 'department' | 'user' | 'location' | 'detailedLocation' |
  'status' | 'wiredMacs' | 'wirelessMacs' | 'hostnames'> & { remark?: string };
type PrintRecord = InventoryRecord & { asset?: PrintAsset | null };
export type PrintableInventoryTask = Omit<InventoryTask, 'records'> & { records: PrintRecord[] };
export type PrintColumnMode = 'omit' | 'fill' | 'blank';

export interface InventoryPrintColumn {
  key: string;
  label: string;
  width: number;
  defaultMode: PrintColumnMode;
  superAdminOnly?: boolean;
  value: (record: PrintRecord, index: number) => string;
}

export const inventoryPrintColumns: InventoryPrintColumn[] = [
  { key: 'number', label: '序号', width: 5, defaultMode: 'fill', value: (_, index) => String(index + 1) },
  { key: 'assetCode', label: '资产编号', width: 13, defaultMode: 'fill', value: (r) => r.asset?.assetCode ?? r.assetCode },
  { key: 'serialNumber', label: 'SN号', width: 14, defaultMode: 'fill', value: (r) => r.serialNumber },
  { key: 'name', label: '资产名称', width: 12, defaultMode: 'fill', value: (r) => r.asset?.name ?? r.assetName },
  { key: 'type', label: '资产类型', width: 10, defaultMode: 'fill', value: (r) => r.asset?.type ?? r.assetType },
  { key: 'department', label: '部门', width: 12, defaultMode: 'fill', value: (r) => r.asset?.department ?? r.department },
  { key: 'location', label: '位置', width: 10, defaultMode: 'fill', value: (r) => r.asset?.location ?? r.location },
  { key: 'detailedLocation', label: '详细位置', width: 13, defaultMode: 'fill', value: (r) => r.asset?.detailedLocation ?? r.detailedLocation },
  { key: 'user', label: '使用人', width: 9, defaultMode: 'fill', value: (r) => r.asset?.user ?? r.assetUser },
  { key: 'assetStatus', label: '资产状态', width: 9, defaultMode: 'omit', value: (r) => r.asset?.status || '' },
  { key: 'wiredMacs', label: '有线 MAC', width: 13, defaultMode: 'omit', value: (r) => r.asset?.wiredMacs?.join('\n') || '' },
  { key: 'wirelessMacs', label: '无线 MAC', width: 13, defaultMode: 'omit', value: (r) => r.asset?.wirelessMacs?.join('\n') || '' },
  { key: 'hostnames', label: '主机名', width: 12, defaultMode: 'omit', value: (r) => r.asset?.hostnames?.join('\n') || '' },
  { key: 'assetRemark', label: '资产备注', width: 17, defaultMode: 'omit', superAdminOnly: true, value: (r) => r.asset?.remark || '' },
  {
    key: 'inventoryStatus', label: '盘点结果', width: 12, defaultMode: 'fill',
    value: (r) => `${r.status === InventoryStatus.CHECKED ? '☑' : '□'} 符合　${r.status === InventoryStatus.ABNORMAL ? '☑' : '□'} 不符合`,
  },
  { key: 'inventoryRemark', label: '盘点备注', width: 17, defaultMode: 'blank', value: (r) => r.remark },
];

export type SelectedPrintColumn = { column: InventoryPrintColumn; mode: Exclude<PrintColumnMode, 'omit'> };

export function inventoryScopeText(task: InventoryTask, includeDetailedLocation = true): string {
  const department = task.scope?.department.join('、') ?? task.department;
  const assetType = task.scope?.assetType.join('、') ?? task.assetType;
  const location = task.scope?.location.join('、') ?? task.location;
  const detailedLocation = includeDetailedLocation && task.scope?.detailedLocation?.join('、');
  return `部门：${department || '全部部门'} · 类型：${assetType || '全部类型'} · 位置：${location || '全部位置'}`
    + (detailedLocation ? ` · 详细位置：${detailedLocation}` : '');
}

export function inventoryDocument(task: PrintableInventoryTask, selected: SelectedPrintColumn[], spreadsheet = false) {
  const totalWidth = selected.reduce((total, { column }) => total + column.width, 0);
  return {
    title: `${task.name}｜资产盘点清单`,
    scope: inventoryScopeText(task, selected.some(({ column, mode }) => column.key === 'detailedLocation' && mode === 'fill')),
    summary: `创建时间：${task.createdAt}　　资产数量：${task.records.length} 台`,
    signature: '盘点人：________________　　复核人：________________　　盘点日期：________________',
    columns: selected.map(({ column }) => ({ key: column.key, label: column.label, fraction: column.width / totalWidth })),
    rows: task.records.map((record, index) => selected.map(({ column, mode }) => {
      if (mode === 'blank') return '';
      if (spreadsheet && column.key === 'inventoryStatus') return record.status;
      return column.value(record, index) || '';
    })),
  };
}

export const inventoryPage = { width: 297, height: 210, margin: 8 };
export const inventoryCodeColumns = ['assetCode', 'serialNumber', 'wiredMacs', 'wirelessMacs'];

export async function printInventoryList(printWindow: Window, task: PrintableInventoryTask, columns: SelectedPrintColumn[]) {
  if (printWindow.closed) return;
  const content = inventoryDocument(task, columns);
  const doc = printWindow.document;
  doc.documentElement.lang = 'zh-CN';
  doc.title = `${task.name} - 资产盘点清单`;
  const style = doc.createElement('style');
  style.textContent = `
    @page { size: A4 landscape; margin: ${inventoryPage.margin}mm; }
    body { margin: 0; color: #161616; font: 8pt/1.2 sans-serif; }
    h1 { margin: 0 0 1mm; font-size: 13pt; }
    p { margin: .5mm 0; }
    header { margin-bottom: 2mm; break-inside: avoid; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; font: inherit; color: inherit; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th, td { box-sizing: border-box; border: 1px solid #777; padding: .45mm 1mm; vertical-align: middle; overflow-wrap: anywhere; }
    th { font-weight: bold; text-align: left; }
    td { height: 4.2mm; white-space: pre-line; }
    .number { text-align: center; }
    .asset-code { font-family: monospace; }
    .sign { margin-top: 2mm; break-inside: avoid; }
  `;
  doc.head.append(style);

  const header = doc.createElement('header');
  const title = doc.createElement('h1');
  title.textContent = content.title;
  header.append(title);
  const scope = doc.createElement('p');
  scope.textContent = content.scope;
  const summary = doc.createElement('p');
  summary.textContent = content.summary;
  header.append(scope, summary);

  const table = doc.createElement('table');
  const colgroup = doc.createElement('colgroup');
  const headerRow = table.createTHead().insertRow();
  for (const column of content.columns) {
    const col = doc.createElement('col');
    col.style.width = `${column.fraction * 100}%`;
    colgroup.append(col);
    const th = doc.createElement('th');
    th.scope = 'col';
    th.textContent = column.label;
    headerRow.append(th);
  }
  table.prepend(colgroup);
  const body = table.createTBody();
  for (const values of content.rows) {
    const row = body.insertRow();
    values.forEach((value, index) => {
      const { key } = content.columns[index];
      const cell = row.insertCell();
      cell.textContent = value;
      if (key === 'number') cell.className = 'number';
      if (inventoryCodeColumns.includes(key)) cell.className = 'asset-code';
    });
  }
  const sign = doc.createElement('p');
  sign.className = 'sign';
  sign.textContent = content.signature;
  doc.body.replaceChildren(header, table, sign);
  await doc.fonts.ready;
  if (!printWindow.closed) {
    printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true });
    printWindow.focus();
    printWindow.print();
  }
}
