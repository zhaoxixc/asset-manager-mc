import React, { useRef, useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  Tabs,
  Tab,
  Alert,
  Snackbar,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
} from '@mui/material';
import {
  FileDownload as ExportIcon,
  FileUpload as ImportIcon,
} from '@mui/icons-material';
import useAssetStore from '../store/useAssetStore';
import useAuthStore from '../store/useAuthStore';
import { Asset, AssetFormData, AssetTypeItem, AssetStatusItem, FilterCondition } from '../types';
import api from '../services/api';
import { assetFilterParams } from '../services/asset-query';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import dayjs from 'dayjs';
import { normalizeMacAddress } from '../../server/src/utils/asset-values';

/** Tab面板组件 */
interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

const TabPanel: React.FC<TabPanelProps> = ({ children, index, value }) => (
  <Box role="tabpanel" hidden={value !== index} sx={{ pt: 2 }}>
    {value === index && children}
  </Box>
);

/** 表头映射 */
const HEADER_MAP: Record<string, keyof AssetFormData> = {
  '资产编号': 'assetCode',
  '资产名称': 'name',
  '资产类型': 'type',
  '资产型号': 'model',
  'SN号': 'serialNumber',
  '使用部门': 'department',
  '使用人': 'user',
  '归属用户': 'ownerUsername',
  '购入日期': 'purchaseDate',
  '资产状态': 'status',
  '存放位置': 'location',
  '详细位置': 'detailedLocation',
  '有线MAC': 'wiredMacs',
  '无线MAC': 'wirelessMacs',
  'BMC MAC': 'bmcMacs',
  '主机名': 'hostnames',
  '备注': 'remark',
};

/** 多值字段（;或逗号/空格分隔 → 数组） */
const ARRAY_FIELDS: (keyof AssetFormData)[] = ['wiredMacs', 'wirelessMacs', 'bmcMacs', 'hostnames'];
const parseArrayField = (value: string): string[] =>
  String(value).split(/[;；,,\s]+/).map((s) => s.trim()).filter(Boolean);
const parseMacField = (value: string): string[] =>
  value.split(/[;；,，\r\n]+/).flatMap((part) => {
    const address = part.trim();
    return normalizeMacAddress(address) ? [address] : address.split(/\s+/).filter(Boolean);
  });

interface ImportExportProps {
  open: boolean;
  onClose: () => void;
  filter: FilterCondition;
}

/** 两种导出范围和文件格式使用同一列定义，不受列表列设置影响。 */
const EXPORT_COLUMNS = [
  { header: '资产编号', key: 'assetCode', width: 18 },
  { header: '资产名称', key: 'name', width: 20 },
  { header: '资产类型', key: 'type', width: 10 },
  { header: '资产型号', key: 'model', width: 18 },
  { header: 'SN号', key: 'serialNumber', width: 24 },
  { header: '使用部门', key: 'department', width: 12 },
  { header: '使用人', key: 'user', width: 10 },
  { header: '归属用户', key: 'ownerUsername', width: 14 },
  { header: '购入日期', key: 'purchaseDate', width: 12 },
  { header: '资产状态', key: 'status', width: 8 },
  { header: '存放位置', key: 'location', width: 16 },
  { header: '详细位置', key: 'detailedLocation', width: 24 },
  { header: '有线MAC', key: 'wiredMacs', width: 26 },
  { header: '无线MAC', key: 'wirelessMacs', width: 26 },
  { header: 'BMC MAC', key: 'bmcMacs', width: 26 },
  { header: '主机名', key: 'hostnames', width: 22 },
  { header: '备注', key: 'remark', width: 20 },
  { header: '创建时间', key: 'createdAt', width: 18 },
  { header: '更新时间', key: 'updatedAt', width: 18 },
] as const satisfies readonly { header: string; key: keyof Asset; width: number }[];

/** 表单默认值 */
const DEFAULT_FORM_DATA: AssetFormData = {
  assetCode: '', name: '', type: '', model: '', serialNumber: '', department: '', user: '', ownerUsername: '',
  purchaseDate: '', status: '在用', location: '', detailedLocation: '', remark: '',
  wiredMacs: [], wirelessMacs: [], bmcMacs: [], hostnames: [],
};

/** 导入导出组件 */
const ImportExport: React.FC<ImportExportProps> = ({ open, onClose, filter }) => {
  const importAssets = useAssetStore((s) => s.importAssets);
  const fetchAssets = useAssetStore((s) => s.fetchAssets);
  const canImport = useAuthStore((s) => s.hasPermission('import'));

  const [exportScope, setExportScope] = useState<'all' | 'filtered'>('all');
  const [exportResult, setExportResult] = useState<{ query: string; assets: Asset[]; failed?: boolean } | null>(null);
  const exportQuery = exportScope === 'all' ? '' : new URLSearchParams(assetFilterParams(filter)).toString();
  const currentExport = exportResult?.query === exportQuery ? exportResult : null;
  const exportAssets = currentExport?.assets ?? [];
  const loadingExport = !currentExport;

  // 资产类型列表（从API获取）
  const [assetTypes, setAssetTypes] = useState<AssetTypeItem[]>([]);
  // 资产状态列表（从API获取）
  const [assetStatuses, setAssetStatuses] = useState<AssetStatusItem[]>([]);

  const [tabValue, setTabValue] = useState<number>(0);
  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: 'success' | 'error' | 'info';
  }>({ open: false, message: '', severity: 'info' });
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || tabValue !== 0) return;
    const controller = new AbortController();
    setExportResult(null);
    api.get('/assets/export', { params: new URLSearchParams(exportQuery), signal: controller.signal }).then((res) => {
      if (!controller.signal.aborted) setExportResult({ query: exportQuery, assets: res.data.data || [] });
    }).catch(() => {
      if (!controller.signal.aborted) setExportResult({ query: exportQuery, assets: [], failed: true });
    });
    return () => controller.abort();
  }, [open, tabValue, exportQuery]);

  useEffect(() => {
    if (open) {
      api.get('/asset-types').then((res) => {
        setAssetTypes(res.data.data || []);
      }).catch(() => {
        setAssetTypes([]);
      });
      api.get('/asset-statuses').then((res) => {
        setAssetStatuses(res.data.data || []);
      }).catch(() => {
        setAssetStatuses([]);
      });
    }
  }, [open]);

  const handleExport = (format: 'excel' | 'csv') => {
    if (!exportAssets.length) return;
    const headers = EXPORT_COLUMNS.map(({ header }) => header);
    const rows = exportAssets.map((asset) => EXPORT_COLUMNS.map(({ key }) => {
      const value = asset[key];
      return Array.isArray(value) ? value.join(';') : (value ?? '');
    }));
    const fileName = `${exportScope === 'filtered' ? '资产筛选结果' : '资产数据'}_${dayjs().format('YYYYMMDDHHmmss')}`;
    if (format === 'excel') {
      const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      sheet['!cols'] = EXPORT_COLUMNS.map(({ width }) => ({ wch: width }));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, '资产数据');
      const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      saveAs(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${fileName}.xlsx`);
    } else {
      const escapeCsvField = (value: string) => `"${value.replace(/"/g, '""')}"`;
      const csv = '\uFEFF' + [headers.join(','), ...rows.map((row) => row.map(escapeCsvField).join(','))].join('\n');
      saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${fileName}.csv`);
    }
    api.post('/audit-logs/export', { format, count: exportAssets.length, scope: exportScope }).catch(() => { /* 审计失败不影响导出 */ });
    showSnackbar('导出成功', 'success');
  };

  const handleClose = () => {
    setExportScope('all');
    setExportResult(null);
    onClose();
  };

  /** 处理文件导入 */
  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const data = evt.target?.result;
        const workbook = XLSX.read(data, { type: 'binary', raw: file.name.toLowerCase().endsWith('.csv') });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const jsonData = XLSX.utils.sheet_to_json<Record<string, string>>(sheet);

        if (jsonData.length === 0) {
          showSnackbar('文件中没有数据', 'error');
          return;
        }

        const assetDataList: AssetFormData[] = jsonData.map((row) => {
          const formData: AssetFormData = {
            assetCode: '', name: '', type: '', model: '', serialNumber: '', department: '', user: '', ownerUsername: '',
            purchaseDate: dayjs().format('YYYY-MM-DD'), status: '在用', location: '', detailedLocation: '', remark: '',
            wiredMacs: [], wirelessMacs: [], bmcMacs: [], hostnames: [],
          };
          Object.entries(HEADER_MAP).forEach(([header, field]) => {
            const value = row[header];
            if (field === 'type') {
              // 检查值是否在有效类型列表中
              const typeNames = assetTypes.map((t) => t.name);
              formData.type = typeNames.includes(value) ? value : (typeNames.length > 0 ? typeNames[0] : '');
            } else if (field === 'status') {
              const statusNames = assetStatuses.map((s) => s.name);
              formData.status = statusNames.includes(value) ? value : (statusNames.length > 0 ? statusNames[0] : '在用');
            } else if (ARRAY_FIELDS.includes(field)) {
              (formData as unknown as Record<string, string[]>)[field] =
                (field === 'hostnames' ? parseArrayField : parseMacField)(String(value ?? ''));
            } else {
              (formData as unknown as Record<string, string>)[field] = String(value ?? '');
            }
          });
          return formData;
        });

        // 调用API导入
        const result = await importAssets(assetDataList);
        if (result.fail > 0) {
          showSnackbar(`导入完成：成功 ${result.success} 条，失败 ${result.fail} 条`, 'error');
        } else {
          showSnackbar(`成功导入 ${result.success} 条资产`, 'success');
        }
        await fetchAssets();
      } catch {
        showSnackbar('文件解析失败，请检查格式', 'error');
      }
    };
    reader.readAsBinaryString(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const showSnackbar = (message: string, severity: 'success' | 'error' | 'info') => {
    setSnackbar({ open: true, message, severity });
  };

  return (
    <>
      <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>数据导入/导出</DialogTitle>
        <DialogContent>
          <Tabs value={tabValue} onChange={(_, v) => setTabValue(v)} sx={{ borderBottom: '1px solid #e8eaed', mb: 1 }}>
            <Tab label="导出数据" icon={<ExportIcon />} iconPosition="start" sx={{ textTransform: 'none' }} />
            <Tab label="导入数据" icon={<ImportIcon />} iconPosition="start" sx={{ textTransform: 'none' }} />
          </Tabs>
          <TabPanel value={tabValue} index={0}>
            <FormControl sx={{ mb: 1 }}>
              <FormLabel id="asset-export-scope-label">导出范围</FormLabel>
              <RadioGroup
                row
                aria-labelledby="asset-export-scope-label"
                value={exportScope}
                onChange={(_, value) => {
                  setExportScope(value === 'filtered' ? 'filtered' : 'all');
                  setExportResult(null);
                }}
              >
                <FormControlLabel value="all" control={<Radio size="small" />} label="导出全部资产" />
                <FormControlLabel value="filtered" control={<Radio size="small" />} label="导出当前筛选结果" />
              </RadioGroup>
            </FormControl>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              导出范围不限于当前页，包含全部资产数据列，不受列设置影响。
            </Typography>
            {currentExport?.failed ? (
              <Alert severity="error" sx={{ mb: 2 }}>无法获取导出数据，请关闭后重试。</Alert>
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }} aria-live="polite">
                {loadingExport ? '正在获取导出数据…' : `当前范围共 ${exportAssets.length} 条记录。`}
              </Typography>
            )}
            <Box sx={{ display: 'flex', gap: 2 }}>
              <Button variant="contained" startIcon={<ExportIcon />} onClick={() => handleExport('excel')} disabled={!exportAssets.length} sx={{ textTransform: 'none' }}>导出为 Excel</Button>
              <Button variant="outlined" startIcon={<ExportIcon />} onClick={() => handleExport('csv')} disabled={!exportAssets.length} sx={{ textTransform: 'none' }}>导出为 CSV</Button>
            </Box>
          </TabPanel>
          <TabPanel value={tabValue} index={1}>
            {canImport ? (
              <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  从 Excel 或 CSV 文件导入资产数据。文件表头应包含：资产编号、资产名称、资产类型、资产型号、使用部门、归属用户、购入日期、资产状态、存放位置、有线MAC、无线MAC、主机名、备注。可添加「SN号」「详细位置」和「BMC MAC」列；Excel 中的 SN号请使用文本格式，以保留前导零。MAC 地址或主机名有多个值时，用分号分隔。「归属用户」留空时将按使用人姓名自动匹配登录账号。
                </Typography>
                <Alert severity="info" sx={{ mb: 2 }}>
                  资产类型可选值：{assetTypes.map((t) => t.name).join('、')}；资产状态可选值：{assetStatuses.map((s) => s.name).join('、')}
                </Alert>
                <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleImport} />
                <Button variant="contained" startIcon={<ImportIcon />} onClick={() => fileInputRef.current?.click()} sx={{ textTransform: 'none' }}>选择文件导入</Button>
              </>
            ) : (
              <Alert severity="warning">您没有导入数据的权限，请联系管理员</Alert>
            )}
          </TabPanel>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={handleClose} sx={{ textTransform: 'none' }}>关闭</Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={snackbar.open} autoHideDuration={3000} onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}>
        <Alert severity={snackbar.severity} onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}>{snackbar.message}</Alert>
      </Snackbar>
    </>
  );
};

export default ImportExport;
