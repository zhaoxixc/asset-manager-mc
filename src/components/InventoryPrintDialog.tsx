import { useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, TextField, Typography,
} from '@mui/material';
import { PrintOutlined as PrintIcon } from '@mui/icons-material';
import { saveAs } from 'file-saver';
import api from '../services/api';
import useAuthStore from '../store/useAuthStore';
import type { InventoryTask } from '../types';
import { inventoryDocument, inventoryPrintColumns, printInventoryList } from '../utils/printInventory';
import type { PrintableInventoryTask, PrintColumnMode, SelectedPrintColumn } from '../utils/printInventory';
import { exportInventorySpreadsheet, type InventorySpreadsheetFormat } from '../utils/exportInventorySpreadsheet';

type Output = 'print' | 'word' | 'pdf' | InventorySpreadsheetFormat;
const exportButtons = [
  { format: 'word', label: 'Word' }, { format: 'pdf', label: 'PDF' },
  { format: 'xlsx', label: 'Excel' }, { format: 'csv', label: 'CSV' },
] as const;

export default function InventoryPrintDialog({ task, onClose }: { task: InventoryTask; onClose: () => void }) {
  const superAdmin = useAuthStore((state) => state.currentUser?.role === 'super_admin');
  const columns = inventoryPrintColumns.filter((column) => !column.superAdminOnly || superAdmin);
  const [modes, setModes] = useState<Record<string, PrintColumnMode>>({});
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState('');
  const getMode = (key: string, fallback: PrintColumnMode) => modes[key] ?? fallback;
  const selected: SelectedPrintColumn[] = columns.flatMap((column) => {
    const mode = getMode(column.key, column.defaultMode);
    return mode === 'omit' ? [] : [{ column, mode }];
  });

  const handleOutput = async (format: Output) => {
    if (output || selected.length === 0) return;
    setError('');
    const printWindow = format === 'print' ? window.open('', '_blank') : null;
    if (format === 'print' && !printWindow) {
      setError('浏览器阻止了打印窗口，请允许本站打开弹窗后重试。');
      return;
    }
    if (printWindow) printWindow.opener = null;
    setOutput(format);
    try {
      const { data } = await api.post(`/inventory/tasks/${task.id}/print`, { format });
      const printable: PrintableInventoryTask = data.data;
      if (printWindow) {
        await printInventoryList(printWindow, printable, selected);
        onClose();
      } else {
        const name = printable.name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').slice(0, 100);
        const filename = `资产盘点清单-${name}`;
        const spreadsheet = format === 'xlsx' || format === 'csv';
        const document = inventoryDocument(printable, selected, spreadsheet);
        if (spreadsheet) {
          exportInventorySpreadsheet(format, filename, document.columns.map(({ label }) => label), document.rows);
        } else {
          const blob = format === 'word'
            ? await import('../utils/exportInventoryWord').then(({ exportInventoryWord }) => exportInventoryWord(document))
            : await import('../utils/exportInventoryPdf').then(({ exportInventoryPdf }) => exportInventoryPdf(document));
          saveAs(blob, `${filename}.${format === 'word' ? 'docx' : 'pdf'}`);
        }
      }
    } catch {
      printWindow?.close();
      setError(format === 'print' ? '无法加载盘点清单，请重试。' : '无法导出盘点清单，请重试。');
    } finally {
      setOutput(null);
    }
  };

  return (
    <Dialog open onClose={output ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>盘点清单打印与导出</DialogTitle>
      <DialogContent dividers>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{task.name} · 共 {task.records.length} 台</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          打印和导出共用下方列设置。「留空」可保留空白单元格供现场填写。Excel 和 CSV 使用实际盘点状态。
        </Typography>
        <Grid container spacing={1.5}>
          {columns.map((column) => (
            <Grid item xs={12} sm={6} key={column.key}>
              <TextField select fullWidth size="small" label={column.label} disabled={!!output}
                value={getMode(column.key, column.defaultMode)}
                onChange={(event) => setModes((previous) => ({ ...previous, [column.key]: event.target.value as PrintColumnMode }))}>
                 <MenuItem value="omit">不包含此列</MenuItem>
                <MenuItem value="fill">填写系统值</MenuItem>
                <MenuItem value="blank">留空</MenuItem>
              </TextField>
            </Grid>
          ))}
        </Grid>
        {selected.length === 0 && <Alert severity="warning" sx={{ mt: 2 }}>请至少选择一列。</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        <Button disabled={!!output} onClick={onClose}>取消</Button>
        {exportButtons.map(({ format, label }) => (
          <Button key={format} onClick={() => handleOutput(format)} disabled={!!output || !selected.length}>
            {output === format ? `生成 ${label}…` : `导出 ${label}`}
          </Button>
        ))}
        <Button variant="contained" startIcon={<PrintIcon />} onClick={() => handleOutput('print')} disabled={!!output || !selected.length}>
          {output === 'print' ? '准备打印…' : '打印'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
