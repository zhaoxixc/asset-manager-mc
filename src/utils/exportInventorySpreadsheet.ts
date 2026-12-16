import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';

export type InventorySpreadsheetFormat = 'xlsx' | 'csv';

function csvCell(value: string): string {
  const text = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/g, '""')}"`;
}

export function exportInventorySpreadsheet(
  format: InventorySpreadsheetFormat, name: string, headers: string[], rows: string[][],
) {
  const data = [headers, ...rows];
  if (format === 'csv') {
    const csv = data.map((row) => row.map(csvCell).join(',')).join('\r\n');
    saveAs(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
    return;
  }

  const worksheet = XLSX.utils.aoa_to_sheet(data);
  worksheet['!cols'] = headers.map((header) => ({ wch: Math.max(16, header.length * 2 + 2) }));
  if (worksheet['!ref']) worksheet['!autofilter'] = { ref: worksheet['!ref'] };
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, '资产盘点清单');
  const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name}.xlsx`);
}
