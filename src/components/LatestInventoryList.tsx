import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, InputAdornment, MenuItem, Table, TableBody, TableCell,
  TableContainer, TableHead, TablePagination, TableRow, TextField, Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import api from '../services/api';
import { InventoryStatus, latestInventoryStatusLabels, type LatestInventoryResult } from '../types';
import { exportInventorySpreadsheet, type InventorySpreadsheetFormat } from '../utils/exportInventorySpreadsheet';

type InventoryRow = LatestInventoryResult & {
  assetId: string; assetCode: string; assetName: string; assetType: string; serialNumber: string;
  department: string; location: string; detailedLocation: string; assetUser: string;
};

const headers = ['资产编号', 'SN号', '资产名称', '资产类型', '部门', '位置', '详细位置', '使用人', '盘点状态', '最近盘点时间', '盘点人'];
const formats = [{ format: 'xlsx', label: 'Excel' }, { format: 'csv', label: 'CSV' }] as const;

export default function LatestInventoryList() {
  const [items, setItems] = useState<InventoryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [searchInput, setSearchInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState<InventorySpreadsheetFormat | null>(null);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    const refreshOnFocus = () => setRefresh((previous) => previous + 1);
    window.addEventListener('focus', refreshOnFocus);
    return () => window.removeEventListener('focus', refreshOnFocus);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get('/inventory/latest', { params: { page: page + 1, pageSize, keyword, status }, signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      const result = data.data as { items: InventoryRow[]; total: number };
      const lastPage = Math.max(0, Math.ceil(result.total / pageSize) - 1);
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setItems(result.items);
      setTotal(result.total);
    }).catch(() => {
      if (!controller.signal.aborted) setError('无法加载长期盘点清单，请刷新重试');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [page, pageSize, keyword, status, refresh]);

  const handleExport = async (format: InventorySpreadsheetFormat) => {
    setExporting(format);
    setExportError('');
    try {
      const { data } = await api.get('/inventory/latest/export', { params: { keyword, status, format } });
      const rows = (data.data as InventoryRow[]).map((item) => [
        item.assetCode, item.serialNumber, item.assetName, item.assetType, item.department, item.location, item.detailedLocation,
        item.assetUser, latestInventoryStatusLabels[item.status], item.checkedAt?.split('.')[0] ?? '', item.checkedBy ?? '',
      ]);
      exportInventorySpreadsheet(format, '长期盘点清单', headers, rows);
    } catch {
      setExportError('无法导出长期盘点清单，请重试。');
    } finally {
      setExporting(null);
    }
  };

  return (
    <Card variant="outlined">
      <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 2 }}>
          <Box>
            <Typography component="h2" variant="h6">长期盘点清单</Typography>
            <Typography variant="body2" color="text.secondary">
              自动包含全部在册资产，记录每台资产最新的扫码盘点结果。
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {formats.map(({ format, label }) => (
              <Button key={format} variant="outlined" size="small" disabled={loading || !!error || !total || !!exporting}
                onClick={() => handleExport(format)}>{exporting === format ? `生成 ${label}…` : `导出 ${label}`}</Button>
            ))}
            <Button startIcon={<RefreshIcon />} disabled={loading} onClick={() => setRefresh((previous) => previous + 1)}>刷新</Button>
          </Box>
        </Box>
        <Box component="form" onSubmit={(event) => {
          event.preventDefault();
          setPage(0);
          setKeyword(searchInput.trim());
          setRefresh((previous) => previous + 1);
        }} sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
          <TextField size="small" placeholder="搜索编号、SN号、名称、使用人或详细位置" value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            inputProps={{ 'aria-label': '搜索长期盘点清单', maxLength: 200 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ width: { xs: '100%', sm: 310 } }} />
          <TextField size="small" select label="盘点状态" value={status} onChange={(event) => {
            setPage(0);
            setStatus(event.target.value);
          }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 132 }}>
            <MenuItem value="">全部状态</MenuItem>
            {Object.entries(latestInventoryStatusLabels).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="outlined">搜索</Button>
          <Button disabled={!keyword && !searchInput && !status} onClick={() => {
            setPage(0);
            setSearchInput('');
            setKeyword('');
            setStatus('');
          }}>清空</Button>
        </Box>
        {exportError && <Alert severity="error" sx={{ mb: 2 }}>{exportError}</Alert>}
        {error ? <Alert severity="error">{error}</Alert> : loading ? (
          <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={26} aria-label="正在加载长期盘点清单" /></Box>
        ) : !total ? <Typography color="text.secondary">{keyword || status ? '没有符合条件的资产' : '暂无在册资产'}</Typography> : (
          <>
            <TableContainer>
              <Table size="small" aria-label="长期盘点清单" sx={{ minWidth: 850 }}>
                <TableHead>
                  <TableRow>{headers.map(
                    (column) => <TableCell scope="col" key={column}>{column}</TableCell>,
                  )}</TableRow>
                </TableHead>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.assetId} hover>
                       <TableCell sx={{ fontFamily: 'monospace' }}>{item.assetCode}</TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere', minWidth: 105 }}>{item.serialNumber || '—'}</TableCell>
                      <TableCell>{item.assetName}</TableCell>
                      <TableCell>{item.assetType || '—'}</TableCell>
                      <TableCell>{item.department || '—'}</TableCell>
                      <TableCell>{item.location || '—'}</TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere', minWidth: 100 }}>{item.detailedLocation || '—'}</TableCell>
                      <TableCell>{item.assetUser || '—'}</TableCell>
                      <TableCell><Chip size="small" label={latestInventoryStatusLabels[item.status]}
                        color={item.status === InventoryStatus.CHECKED ? 'success' : item.status === InventoryStatus.ABNORMAL ? 'error' : 'default'} /></TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.checkedAt?.split('.')[0] || '—'}</TableCell>
                      <TableCell>{item.checkedBy || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination component="div" count={total} page={page} rowsPerPage={pageSize} rowsPerPageOptions={[20, 50, 100]}
              onPageChange={(_, nextPage) => setPage(nextPage)}
              onRowsPerPageChange={(event) => { setPageSize(Number(event.target.value)); setPage(0); }}
              labelRowsPerPage="每页行数：" labelDisplayedRows={({ from, to, count }) => `${from}–${to} / 共 ${count} 台`} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
