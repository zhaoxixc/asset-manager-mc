import React, { useState, useEffect, useCallback, useRef } from 'react';
import { alpha } from '@mui/material/styles';
import {
  Box,
  Card,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  TableSortLabel,
  IconButton,
  Button,
  Chip,
  TextField,
  Autocomplete,
  MenuItem,
  InputAdornment,
  Toolbar,
  Typography,
  Checkbox,
  Tooltip,
  CircularProgress,
  LinearProgress,
  Popover,
  FormControlLabel,
  Divider,
  Snackbar,
  Alert,
} from '@mui/material';
import {
  Add as AddIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
  Visibility as ViewIcon,
  Search as SearchIcon,
  FilterList as FilterIcon,
  FileUpload as ImportIcon,
  Refresh as RefreshIcon,
  ViewColumn as ViewColumnIcon,
  UnfoldMore as SortIcon,
  QrCode2 as QrCodeIcon,
  AssignmentIndOutlined as TransferIcon,
  ChevronLeft as MoveLeftIcon,
  ChevronRight as MoveRightIcon,
} from '@mui/icons-material';
import useAssetStore from '../store/useAssetStore';
import useDeptStore from '../store/useDeptStore';
import useAuthStore from '../store/useAuthStore';
import { Asset, FilterCondition, defaultFilter, AssetStatusItem } from '../types';
import AssetForm from './AssetForm';
import AssetDetail from './AssetDetail';
import ImportExport from './ImportExport';
import AssetQrDialog from './AssetQrDialog';
import AssetTransferDialog from './AssetTransferDialog';
import api from '../services/api';

const PAGE_SIZE_OPTIONS = [20, 50, 100];
const MIN_COL_WIDTH = 50;
const CHECKBOX_COLUMN_WIDTH = 42;
const ACTION_COLUMN_WIDTH = 228;
const COLUMN_VIEW_KEY = 'asset-table-view-v3';
const LEGACY_COLUMN_VIEW_KEY = 'asset-table-view-v2';
const MAC_COLUMN_KEYS = new Set(['wiredMacs', 'wirelessMacs', 'bmcMac']);
const CELL_PADDING = 12;
const widthForCharacters = (count: number, characterWidth = 14) => count * characterWidth + CELL_PADDING * 2;
const ASSET_CODE_WIDTH = widthForCharacters('MC-BJMC2104001'.length, 8);
const MAC_WIDTH = widthForCharacters('D0:8E:79:1B:D2:0A'.length, 8);

interface ColumnDef {
  key: string;
  label: string;
  width: number;
  sortable?: boolean;
}

const ALL_COLUMNS: ColumnDef[] = [
  { key: 'assetCode', label: '资产编号', width: ASSET_CODE_WIDTH, sortable: true },
  { key: 'serialNumber', label: 'SN号', width: 150, sortable: true },
  { key: 'name', label: '资产名称', width: widthForCharacters(5), sortable: true },
  { key: 'type', label: '类型', width: widthForCharacters(6), sortable: true },
  { key: 'department', label: '部门', width: widthForCharacters(8), sortable: true },
  { key: 'user', label: '使用人', width: widthForCharacters(4), sortable: true },
  { key: 'status', label: '状态', width: 70, sortable: true },
  { key: 'location', label: '位置', width: widthForCharacters(6), sortable: true },
  { key: 'detailedLocation', label: '详细位置', width: widthForCharacters(10), sortable: true },
  { key: 'wiredMacs', label: '有线 MAC', width: MAC_WIDTH, sortable: true },
  { key: 'wirelessMacs', label: '无线 MAC', width: MAC_WIDTH, sortable: true },
  { key: 'bmcMac', label: 'BMC MAC', width: MAC_WIDTH, sortable: true },
  { key: 'hostnames', label: '主机名', width: 112 },
  { key: 'remark', label: '备注', width: 140 },
];

interface AssetTableProps {
  globalSearch: string;
  /** 从看板跳转时的预设筛选（使用人/部门/状态/全部） */
  jumpFilter?: { field: 'user' | 'department' | 'status' | 'all'; value: string; nonce: number } | null;
}

const AssetTable: React.FC<AssetTableProps> = ({ globalSearch, jumpFilter }) => {
  const assets = useAssetStore((s) => s.assets);
  const total = useAssetStore((s) => s.total);
  const departments = useDeptStore((s) => s.departments);
  const fetchAssets = useAssetStore((s) => s.fetchAssets);
  const deleteAsset = useAssetStore((s) => s.deleteAsset);
  const batchDeleteAssets = useAssetStore((s) => s.batchDeleteAssets);
  const loading = useAssetStore((s) => s.loading);
  const currentUser = useAuthStore((s) => s.currentUser);
  const { hasPermission, isSuperAdmin } = useAuthStore();
  const canViewRemark = currentUser?.role === 'super_admin' || currentUser?.role === 'admin';
  const canCreate = hasPermission('create');
  const canEdit = hasPermission('edit');
  const canDelete = hasPermission('delete');
  const canImport = hasPermission('import');
  const canDirectTransfer = isSuperAdmin();

  const [assetStatuses, setAssetStatuses] = useState<AssetStatusItem[]>([]);
  const [assetTypes, setAssetTypes] = useState<{ id: string; name: string }[]>([]);
  const [allLocations, setAllLocations] = useState<string[]>([]);
  const [allDetailedLocations, setAllDetailedLocations] = useState<string[]>([]);

  const [page, setPage] = useState<number>(0);
  const [rowsPerPage, setRowsPerPage] = useState<number>(20);
  const [pageJump, setPageJump] = useState<string>('');

  const [filter, setFilter] = useState<FilterCondition>({
    ...defaultFilter,
    keyword: globalSearch,
  });
  const [showFilter, setShowFilter] = useState<boolean>(false);

  const [selected, setSelected] = useState<string[]>([]);
  const selectedAssets = assets.filter((asset) => selected.includes(asset.id));

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [detailOpen, setDetailOpen] = useState<boolean>(false);
  const [viewingAsset, setViewingAsset] = useState<Asset | null>(null);
  const [importExportOpen, setImportExportOpen] = useState<boolean>(false);
  const [qrAssets, setQrAssets] = useState<Asset[] | null>(null);
  const [transferAsset, setTransferAsset] = useState<Asset | null>(null);
  const [transferMessage, setTransferMessage] = useState('');
  const [macPreview, setMacPreview] = useState<{ anchor: HTMLElement; label: string; addresses: string[] } | null>(null);

  useEffect(() => {
    setMacPreview((preview) => preview?.anchor.isConnected ? preview : null);
  }, [assets]);

  const [searchKeyword, setSearchKeyword] = useState<string>(filter.keyword || '');

  useEffect(() => {
    setSearchKeyword(filter.keyword || '');
  }, [filter.keyword]);

  const debouncedFetch = useCallback(
    (f: FilterCondition, p: number, ps: number) => {
      const timer = setTimeout(() => {
        fetchAssets(f, p + 1, ps);
      }, 300);
      return () => clearTimeout(timer);
    },
    [fetchAssets],
  );

  const fetchLocationOptions = useCallback(() => {
    api.get('/asset-locations/options')
      .then((res) => setAllLocations(res.data.data || []))
      .catch(() => {});
    api.get('/asset-detailed-locations/options')
      .then((res) => setAllDetailedLocations(res.data.data || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setSelected([]);
    setPageJump('');
    const cleanup = debouncedFetch(filter, page, rowsPerPage);
    return cleanup;
  }, [filter, page, rowsPerPage, debouncedFetch]);

  useEffect(() => {
    fetchLocationOptions();
  }, [fetchLocationOptions]);

  useEffect(() => {
    api.get('/asset-types').then((res) => {
      setAssetTypes(res.data.data || []);
    }).catch(() => { setAssetTypes([]); });
  }, []);

  useEffect(() => {
    api.get('/asset-statuses').then((res) => {
      setAssetStatuses(res.data.data || []);
    }).catch(() => { setAssetStatuses([]); });
  }, []);

  useEffect(() => {
    if (globalSearch !== filter.keyword) {
      setFilter((prev) => ({ ...prev, keyword: globalSearch }));
      setPage(0);
    }
  }, [globalSearch]);

  // 应用从看板跳转带来的筛选（使用人/部门/状态精确匹配，all=查看全部并清空筛选）
  useEffect(() => {
    if (jumpFilter) {
      if (jumpFilter.field === 'user') {
        setFilter((prev) => ({ ...prev, keyword: '', user: jumpFilter.value }));
        setSearchKeyword('');
      } else if (jumpFilter.field === 'department') {
        setFilter((prev) => ({ ...prev, keyword: '', user: '', department: jumpFilter.value }));
      } else if (jumpFilter.field === 'status') {
        setFilter((prev) => ({ ...prev, keyword: '', user: '', status: jumpFilter.value }));
      } else {
        setFilter((prev) => ({ ...defaultFilter, sortBy: prev.sortBy, sortOrder: prev.sortOrder }));
        setSearchKeyword('');
      }
      setPage(0);
    }
  }, [jumpFilter?.nonce]);

  const getStatusColor = (status: string): { bg: string; color: string } => {
    const found = assetStatuses.find((s) => s.name === status);
    if (found) return { bg: `${found.color}20`, color: found.color };
    const fallback: Record<string, { bg: string; color: string }> = {
      '在用': { bg: '#e6f4ea', color: '#34a853' },
      '闲置': { bg: '#fef3e2', color: '#ff6d00' },
      '维修': { bg: '#f3e8fd', color: '#9334e6' },
      '损坏': { bg: '#fce8e6', color: '#ea4335' },
      '报废': { bg: '#f5f5f5', color: '#9e9e9e' },
    };
    return fallback[status] || { bg: '#f5f5f5', color: '#757575' };
  };

  const handleSort = (columnId: string) => {
    setFilter((prev) => ({
      ...prev,
      sortBy: columnId,
      sortOrder: prev.sortBy === columnId && prev.sortOrder === 'asc' ? 'desc' : 'asc',
    }));
    setPage(0);
  };

  const handleSelectAll = () => {
    if (selectedAssets.length === assets.length) {
      setSelected([]);
    } else {
      setSelected(assets.map((a) => a.id));
    }
  };

  const handleSelectRow = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    );
  };

  const handleBatchDelete = async () => {
    if (selectedAssets.length === 0) return;
    if (window.confirm(`确定要删除选中的 ${selectedAssets.length} 条资产吗？`)) {
      await batchDeleteAssets(selectedAssets.map(({ id }) => id));
      setSelected([]);
    }
  };

  const handleAdd = () => {
    setEditingAsset(null);
    setFormOpen(true);
  };

  const handleEdit = (asset: Asset) => {
    setEditingAsset(asset);
    setFormOpen(true);
  };

  const handleView = (asset: Asset) => {
    setViewingAsset(asset);
    setDetailOpen(true);
  };

  const handleDelete = async (asset: Asset) => {
    if (window.confirm(`确定要删除资产"${asset.name}"吗？`)) {
      await deleteAsset(asset.id);
    }
  };

  const getTransferBlockReason = (asset: Asset) => {
    if (!asset.linkedOwnerUsername) {
      return asset.user?.trim() ? '当前使用人尚未关联登录账号' : '资产尚未设置使用人';
    }
    if (canDirectTransfer) return '';
    if (asset.linkedOwnerUsername !== currentUser?.username) return '只能申请转交自己名下的资产';
    return asset.transferPending ? '已有转交申请正在等待审批' : '';
  };

  const handleRefresh = () => {
    fetchAssets(filter, page + 1, rowsPerPage);
    fetchLocationOptions();
  };

  const setDetailedLocationFilter = (value: string, exact = false) => {
    setFilter((prev) => ({ ...prev, detailedLocation: value, detailedLocationExact: exact }));
    setPage(0);
  };

  // 列视图配置状态：顺序 / 隐藏 / 宽度（按浏览器 localStorage 持久化）
  const [columnOrder, setColumnOrder] = useState<string[]>(ALL_COLUMNS.map((c) => c.key));
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [colSettingsAnchor, setColSettingsAnchor] = useState<null | HTMLElement>(null);
  const dragColRef = useRef<string | null>(null);
  const resizeRef = useRef<{ key: string; startX: number; startW: number; neighborKey?: string; startSum?: number; minW?: number; nMin?: number } | null>(null);
  const [viewLoaded, setViewLoaded] = useState(false);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const showTable = !loading || assets.length > 0;
  // 各列表头标题的实际渲染宽度（含内边距），作为列宽下限，避免标题换行
  const [headerMins, setHeaderMins] = useState<Record<string, number>>({});
  const getEffectiveWidth = (column: ColumnDef) =>
    Math.max(columnWidths[column.key] || column.width, headerMins[column.key] || 0);

  // 从 localStorage 恢复视图配置
  useEffect(() => {
    try {
      const raw = localStorage.getItem(COLUMN_VIEW_KEY);
      const savedView = raw ?? localStorage.getItem(LEGACY_COLUMN_VIEW_KEY);
      if (savedView) {
        const saved = JSON.parse(savedView);
        if (Array.isArray(saved.order) && saved.order.length > 0) {
          const keys = ALL_COLUMNS.map((column) => column.key);
          const order = [...new Set<string>([...saved.order.filter((key: string) => keys.includes(key)), ...keys])];
          if (!raw) {
            const detailedIndex = order.indexOf('detailedLocation');
            order.splice(detailedIndex, 1);
            order.splice(order.indexOf('location') + 1, 0, 'detailedLocation');
          }
          if (!saved.order.includes('bmcMac')) {
            order.splice(order.indexOf('bmcMac'), 1);
            order.splice(order.indexOf('wirelessMacs') + 1, 0, 'bmcMac');
          }
          if (!saved.order.includes('serialNumber')) {
            order.splice(order.indexOf('serialNumber'), 1);
            order.splice(order.indexOf('assetCode') + 1, 0, 'serialNumber');
          }
          setColumnOrder(order);
        }
        if (Array.isArray(saved.hidden)) setHiddenColumns(saved.hidden.filter((k: string) => ALL_COLUMNS.some((c) => c.key === k)));
        if (saved.widths && typeof saved.widths === 'object') {
          const widths = Object.fromEntries(ALL_COLUMNS
            .filter((column) => Number.isFinite(saved.widths[column.key]) && saved.widths[column.key] > 0)
            .map((column) => [column.key, saved.widths[column.key]]));
          setColumnWidths(widths);
        }
      }
    } catch { /* 忽略损坏的本地数据 */ }
    setViewLoaded(true);
  }, []);

  // 视图变化时持久化（非超管强制隐藏备注列）
  useEffect(() => {
    if (!viewLoaded) return;
    const effHidden = isSuperAdmin() ? hiddenColumns : Array.from(new Set([...hiddenColumns, 'remark']));
    localStorage.setItem(COLUMN_VIEW_KEY, JSON.stringify({ order: columnOrder, hidden: effHidden, widths: columnWidths }));
  }, [columnOrder, hiddenColumns, columnWidths, isSuperAdmin, viewLoaded]);

  // 最终渲染的可见列（顺序 + 隐藏 + 权限过滤）
  const configurableColumns = columnOrder
    .map((key) => ALL_COLUMNS.find((c) => c.key === key))
    .filter((c): c is ColumnDef => !!c)
    .filter((c) => c.key !== 'remark' || canDirectTransfer);
  const visibleColumns = configurableColumns.filter((c) => !hiddenColumns.includes(c.key));
  const columnLayout = Object.fromEntries(visibleColumns.map((column) => [column.key, getEffectiveWidth(column)]));
  const tableWidth = Object.values(columnLayout).reduce((width, value) => width + value, CHECKBOX_COLUMN_WIDTH + ACTION_COLUMN_WIDTH);

  // 测量各列表头标题宽度（表头已设 nowrap，取内容自然宽度即为列宽下限）
  useEffect(() => {
    let alive = true;
    const measure = () => {
      if (!alive) return;
      const ths = tableRef.current?.querySelectorAll<HTMLElement>('thead th[data-col]');
      if (!ths || ths.length === 0) return;
      const mins: Record<string, number> = {};
      ths.forEach((th) => {
        const key = th.dataset.col;
        if (!key) return;
        const label = th.firstElementChild as HTMLElement | null;
        const cs = getComputedStyle(th);
        const extra =
          parseFloat(cs.paddingLeft || '0') + parseFloat(cs.paddingRight || '0') +
          parseFloat(cs.borderLeftWidth || '0') + parseFloat(cs.borderRightWidth || '0');
        mins[key] = Math.max(MIN_COL_WIDTH, Math.ceil((label?.offsetWidth || 0) + extra));
      });
      setHeaderMins(mins);
    };
    const timer = window.setTimeout(measure, 300);
    document.fonts?.ready.then(() => window.setTimeout(measure, 0));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [columnOrder, hiddenColumns, loading]);

  // 拖拽表头：调整列顺序
  const handleColumnReorder = (fromKey: string, toKey: string) => {
    if (fromKey === toKey) return;
    setColumnOrder((prev) => {
      const fi = prev.indexOf(fromKey);
      const ti = prev.indexOf(toKey);
      if (fi === -1 || ti === -1) return prev;
      const arr = [...prev];
      arr.splice(fi, 1);
      arr.splice(ti, 0, fromKey);
      return arr;
    });
  };

  // 表头边缘拖拽：调整列宽（总宽守恒；列宽下限为该列标题宽度，避免标题换行）
  const startResize = (e: React.MouseEvent, column: ColumnDef) => {
    e.preventDefault();
    e.stopPropagation();
    const key = column.key;
    const idx = visibleColumns.indexOf(column);
    const neighbor = visibleColumns[idx + 1] || visibleColumns[idx - 1];
    const width = columnLayout[key];
    const minW = headerMins[key] || MIN_COL_WIDTH;
    if (neighbor) {
      resizeRef.current = {
        key,
        startX: e.clientX,
        startW: width,
        neighborKey: neighbor.key,
        startSum: width + columnLayout[neighbor.key],
        minW,
        nMin: headerMins[neighbor.key] || MIN_COL_WIDTH,
      };
    } else {
      resizeRef.current = { key, startX: e.clientX, startW: width, minW };
    }
  };
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const st = resizeRef.current;
      if (!st) return;
      const wMin = st.minW ?? MIN_COL_WIDTH;
      let w = Math.max(wMin, st.startW + e.clientX - st.startX);
      if (st.neighborKey !== undefined && st.startSum !== undefined) {
        const nk: string = st.neighborKey;
        const nMin = st.nMin ?? MIN_COL_WIDTH;
        const cap = st.startSum - nMin;
        if (cap >= wMin) w = Math.min(w, cap);
        const nw = Math.max(nMin, st.startSum - w);
        setColumnWidths((prev) => ({ ...prev, [st.key]: w, [nk]: nw }));
      } else {
        setColumnWidths((prev) => ({ ...prev, [st.key]: w }));
      }
    };
    const onUp = () => { resizeRef.current = null; };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, []);

  const toggleColumnVisible = (key: string) => {
    setHiddenColumns((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const resetColumnView = () => {
    setColumnOrder(ALL_COLUMNS.map((c) => c.key));
    setHiddenColumns(isSuperAdmin() ? [] : ["remark"]);
    setColumnWidths({});
  };

  const renderMacAddresses = (addresses: string[] | undefined, label: string) => {
    if (!addresses?.length) return '—';
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <Typography variant="caption" noWrap title={addresses[0]} sx={{ minWidth: 0, fontFamily: 'monospace' }}>
          {addresses[0]}
        </Typography>
        {addresses.length > 1 && (
          <Button
            size="small"
            aria-label={`查看全部 ${addresses.length} 个${label}地址`}
            aria-haspopup="dialog"
            onClick={(event) => setMacPreview({ anchor: event.currentTarget, label, addresses })}
            sx={{ minWidth: 0, flexShrink: 0, px: 0.5, py: 0, bgcolor: 'action.hover', fontSize: '0.7rem' }}
          >
            +{addresses.length - 1}
          </Button>
        )}
      </Box>
    );
  };

  /** 按列 key 渲染单元格内容 */
  const renderCellContent = (key: string, asset: Asset) => {
    switch (key) {
      case 'assetCode':
        return (
          <Typography component="button" type="button" variant="body2" noWrap title={asset.assetCode}
            aria-label={`查看资产 ${asset.assetCode} 的详情`} onClick={() => handleView(asset)}
            sx={{
              display: 'block', maxWidth: '100%', p: 0, border: 0, bgcolor: 'transparent', textAlign: 'left',
              fontFamily: 'monospace', fontSize: '0.8rem', fontWeight: 600, color: 'primary.main', cursor: 'pointer',
              '&:hover, &:focus-visible': { textDecoration: 'underline' },
            }}>
            {asset.assetCode}
          </Typography>
        );
      case 'name':
        return <Typography variant="body2" noWrap title={asset.name} sx={{ fontWeight: 600 }}>{asset.name}</Typography>;
      case 'serialNumber':
        return <Typography variant="body2" noWrap title={asset.serialNumber}>{asset.serialNumber || '—'}</Typography>;
      case 'type':
        return <Typography variant="body2" noWrap title={asset.type}>{asset.type || '—'}</Typography>;
      case 'department':
        return <Typography variant="body2" noWrap title={asset.department}>{asset.department || '—'}</Typography>;
      case 'user':
        return <Typography variant="body2" noWrap title={asset.user}>{asset.user || '—'}</Typography>;
      case 'status': {
        const sc = getStatusColor(asset.status);
        return <Chip label={asset.status} size="small" sx={{ bgcolor: sc.bg, color: sc.color, fontWeight: 600, fontSize: '0.75rem' }} />;
      }
      case 'location':
        return <Typography variant="body2" noWrap title={asset.location}>{asset.location || '—'}</Typography>;
      case 'detailedLocation':
        return <Typography variant="body2" noWrap title={asset.detailedLocation}>{asset.detailedLocation || '—'}</Typography>;
      case 'remark':
        return asset.remark ? (
          <Tooltip title={asset.remark}>
            <Typography variant="body2" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{asset.remark}</Typography>
          </Tooltip>
        ) : '-';
      case 'wiredMacs':
        return renderMacAddresses(asset.wiredMacs, '有线 MAC');
      case 'wirelessMacs':
        return renderMacAddresses(asset.wirelessMacs, '无线 MAC');
      case 'bmcMac':
        return renderMacAddresses(asset.bmcMacs, 'BMC MAC');
      case 'hostnames':
        return Array.isArray(asset.hostnames) && asset.hostnames.length > 0
          ? asset.hostnames.map((h: string, i: number) => (
              <Typography key={i} variant="caption" sx={{ display: 'block', fontSize: '0.75rem', lineHeight: 1.4 }}>{h}</Typography>
            ))
          : '-';
      default:
        return '-';
    }
  };

  return (
    <Box sx={{ height: '100%', minHeight: 320, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2, mb: 2, flexShrink: 0 }}>
        <Toolbar sx={{ px: 2, gap: 1.5, flexWrap: 'wrap' }}>
          <TextField
            size="small"
            placeholder="搜索名称、编号、SN号、使用人、MAC、主机名..."
            value={searchKeyword}
            onChange={(e) => {
              const kw = e.target.value;
              setSearchKeyword(kw);
              setFilter((prev) => ({ ...prev, keyword: kw }));
              setPage(0);
            }}
            sx={{ width: 280 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                </InputAdornment>
              ),
            }}
          />
          {filter.user && (
            <Chip
              label={`使用人: ${filter.user}`}
              size="small"
              onDelete={() => { setFilter((prev) => ({ ...prev, user: '' })); setPage(0); }}
              sx={{ bgcolor: '#e8f0fe', color: '#1a73e8', fontWeight: 600 }}
            />
          )}
          {filter.department && (
            <Chip
              label={`部门: ${filter.department}`}
              size="small"
              onDelete={() => { setFilter((prev) => ({ ...prev, department: '' })); setPage(0); }}
              sx={{ bgcolor: '#e6f4ea', color: '#34a853', fontWeight: 600 }}
            />
          )}
          {filter.status && (
            <Chip
              label={`状态: ${filter.status}`}
              size="small"
              onDelete={() => { setFilter((prev) => ({ ...prev, status: '' })); setPage(0); }}
              sx={{ bgcolor: '#fef3e2', color: '#ff6d00', fontWeight: 600 }}
            />
          )}
          {!showFilter && filter.location && (
            <Chip
              label={`位置: ${filter.location}`}
              size="small"
              onDelete={() => { setFilter((prev) => ({ ...prev, location: '' })); setPage(0); }}
            />
          )}
          {!showFilter && filter.detailedLocation.trim() && (
            <Chip
              label={`${filter.detailedLocationExact ? '详细位置' : '详细位置包含'}: ${filter.detailedLocation.trim()}`}
              size="small"
              onDelete={() => setDetailedLocationFilter('')}
            />
          )}
          <Button
            size="small"
            startIcon={<FilterIcon />}
            onClick={() => setShowFilter(!showFilter)}
            variant={showFilter ? 'contained' : 'outlined'}
            sx={{ textTransform: 'none' }}
          >
            筛选
          </Button>
          <Button
            size="small"
            startIcon={<ViewColumnIcon />}
            onClick={(e) => setColSettingsAnchor(e.currentTarget)}
            sx={{ textTransform: 'none' }}
          >
            列设置
          </Button>
          <IconButton size="small" onClick={handleRefresh} title="刷新">
            <RefreshIcon fontSize="small" />
          </IconButton>

          <Box sx={{ flex: 1 }} />

          {selectedAssets.length > 0 && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
              <Typography variant="body2" color="text.secondary">
                已选 {selectedAssets.length} 项
              </Typography>
              <Button size="small" startIcon={<QrCodeIcon />} onClick={() => setQrAssets(selectedAssets)}>
                批量打印二维码
              </Button>
              {canDelete && (
                <Button size="small" color="error" startIcon={<DeleteIcon />} onClick={handleBatchDelete}>
                  批量删除
                </Button>
              )}
            </Box>
          )}

          <Tooltip title={!canImport ? '您没有操作权限' : ''}>
            <span>
              <Button
                size="small"
                startIcon={<ImportIcon />}
                onClick={() => setImportExportOpen(true)}
                disabled={!canImport}
                sx={{ textTransform: 'none' }}
              >
                导入/导出
              </Button>
            </span>
          </Tooltip>
          <Tooltip title={!canCreate ? '您没有操作权限' : ''}>
            <span>
              <Button
                variant="contained"
                size="small"
                startIcon={<AddIcon />}
                onClick={handleAdd}
                disabled={!canCreate}
                sx={{ textTransform: 'none' }}
              >
                新增资产
              </Button>
            </span>
          </Tooltip>
        </Toolbar>

        {showFilter && (
          <Box sx={{ px: 2, pb: 2, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <TextField
              select
              size="small"
              label="资产类型"
              value={filter.type}
              onChange={(e) => { setFilter((prev) => ({ ...prev, type: e.target.value })); setPage(0); }}
              sx={{ minWidth: 130 }}
            >
              <MenuItem value="">全部</MenuItem>
              {assetTypes.map((t) => (
                <MenuItem key={t.id} value={t.name}>{t.name}</MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="部门"
              value={filter.department}
              onChange={(e) => { setFilter((prev) => ({ ...prev, department: e.target.value })); setPage(0); }}
              sx={{ minWidth: 130 }}
            >
              <MenuItem value="">全部</MenuItem>
              {departments.map((d) => (
                <MenuItem key={d.id} value={d.name}>{d.name}</MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="状态"
              value={filter.status}
              onChange={(e) => { setFilter((prev) => ({ ...prev, status: e.target.value })); setPage(0); }}
              sx={{ minWidth: 130 }}
            >
              <MenuItem value="">全部</MenuItem>
              {assetStatuses.map((s) => (
                <MenuItem key={s.id} value={s.name}>{s.name}</MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="位置"
              value={filter.location}
              onChange={(e) => { setFilter((prev) => ({ ...prev, location: e.target.value })); setPage(0); }}
              sx={{ minWidth: 130 }}
            >
              <MenuItem value="">全部</MenuItem>
              {allLocations.map((loc) => (
                <MenuItem key={loc} value={loc}>{loc}</MenuItem>
              ))}
            </TextField>
            <Autocomplete
              freeSolo
              forcePopupIcon
              openOnFocus
              openText="打开详细位置选项"
              closeText="关闭详细位置选项"
              clearText="清除详细位置"
              size="small"
              options={allDetailedLocations}
              value={filter.detailedLocationExact ? filter.detailedLocation : null}
              inputValue={filter.detailedLocation}
              onChange={(_, value, reason) => setDetailedLocationFilter(value ?? '', reason === 'selectOption')}
              onInputChange={(_, value, reason) => {
                if (reason === 'input' || reason === 'clear') setDetailedLocationFilter(value);
              }}
              renderInput={(params) => <TextField {...params} label="详细位置" placeholder="选择或输入关键词" />}
              sx={{ width: 220, maxWidth: '100%' }}
            />
            <Button
              size="small"
              onClick={() => {
                setFilter(({ sortBy, sortOrder }) => ({ ...defaultFilter, sortBy, sortOrder }));
                setPage(0);
              }}
              sx={{ textTransform: 'none' }}
            >
              重置
            </Button>
          </Box>
        )}
      </Card>

      <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2, position: 'relative', flex: 1, minHeight: 180, display: 'flex', flexDirection: 'column' }} aria-busy={loading}>
        {loading && assets.length > 0 && <LinearProgress sx={{ position: 'absolute', inset: '0 0 auto', height: 2, zIndex: 3 }} />}
        {!showTable ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress />
          </Box>
        ) : (
          <>
            <TableContainer sx={{ flex: 1, minHeight: 0, overflow: 'auto', scrollPaddingRight: `${ACTION_COLUMN_WIDTH}px` }}>
              <Table
                ref={tableRef}
                stickyHeader
                size="small"
                aria-label="资产列表"
                sx={{
                  tableLayout: 'fixed',
                  width: '100%',
                  minWidth: tableWidth,
                   '& thead th': { bgcolor: 'grey.100', borderBottom: '2px solid', borderColor: 'divider', py: 1.25, fontWeight: 700, fontSize: '0.8125rem' },
                   '& tbody td': { py: 0.75, borderColor: 'divider' },
                  '& .asset-actions': {
                    position: 'sticky', right: 0, bgcolor: 'background.paper',
                    boxShadow: (theme) => `inset 1px 0 ${theme.palette.divider}`,
                  },
                  '& thead th.asset-actions': { zIndex: 4, bgcolor: 'grey.100' },
                  '& tbody td.asset-actions': { zIndex: 1 },
                  '& tbody tr:nth-of-type(even):not(.Mui-selected):not(:hover) .asset-actions': { bgcolor: 'grey.50' },
                  '& tbody tr:hover .asset-actions': { backgroundImage: (theme) => `linear-gradient(${theme.palette.action.hover}, ${theme.palette.action.hover})` },
                  '& tbody tr.Mui-selected .asset-actions': {
                    backgroundImage: (theme) => {
                      const tint = alpha(theme.palette.primary.main, theme.palette.action.selectedOpacity);
                      return `linear-gradient(${tint}, ${tint})`;
                    },
                  },
                }}
              >
                <colgroup>
                  <col style={{ width: CHECKBOX_COLUMN_WIDTH }} />
                   {visibleColumns.map((column) => (
                      <col key={column.key} style={{ width: columnLayout[column.key] }} />
                   ))}
                   {/* 空余空间由无宽度约束的一列吸收，避免拉宽用户设置的数据列。 */}
                   <col />
                   <col style={{ width: ACTION_COLUMN_WIDTH }} />
                </colgroup>
                <TableHead>
                  <TableRow>
                    <TableCell padding="none" align="center">
                      <Checkbox
                        size="small"
                        sx={{ p: 0.5 }}
                        inputProps={{ 'aria-label': '选择当前页全部资产' }}
                        indeterminate={selectedAssets.length > 0 && selectedAssets.length < assets.length}
                        checked={assets.length > 0 && selectedAssets.length === assets.length}
                        onChange={handleSelectAll}
                      />
                    </TableCell>
                    {visibleColumns.map((col) => {
                      const sorted = filter.sortBy === col.key;
                      return (
                        <TableCell
                          key={col.key}
                          data-col={col.key}
                          scope="col"
                          sortDirection={sorted ? filter.sortOrder : false}
                          draggable
                          onDragStart={(event) => {
                            dragColRef.current = col.key;
                            event.dataTransfer.effectAllowed = 'move';
                            event.dataTransfer.setData('text/plain', col.label);
                          }}
                          onDragEnd={() => { dragColRef.current = null; }}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (dragColRef.current) handleColumnReorder(dragColRef.current, col.key);
                            dragColRef.current = null;
                          }}
                          sx={{
                            px: `${CELL_PADDING}px`,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            ...(sorted && { boxShadow: (theme) => `inset 0 -2px ${theme.palette.primary.main}` }),
                          }}
                        >
                          {col.sortable ? (
                            <TableSortLabel
                              active={sorted}
                              direction={sorted ? filter.sortOrder : 'asc'}
                              IconComponent={sorted ? undefined : SortIcon}
                              onClick={() => handleSort(col.key)}
                              sx={{
                                '& .MuiTableSortLabel-icon': { fontSize: 12, mx: 0.25, opacity: 0.5, transform: sorted ? undefined : 'none' },
                                '&.Mui-active, &.Mui-active .MuiTableSortLabel-icon': { color: 'primary.main', opacity: 1 },
                              }}
                            >
                              {col.label}
                            </TableSortLabel>
                          ) : (
                            <span style={{ userSelect: 'none' }}>{col.label}</span>
                          )}
                          <Box
                            component="span"
                            onMouseDown={(e) => startResize(e, col)}
                            onClick={(e) => e.stopPropagation()}
                            title="拖动调整列宽"
                            sx={{
                              position: 'absolute', right: 0, top: 0, height: '100%', width: 8,
                              cursor: 'col-resize', userSelect: 'none',
                              '&::after': { content: '""', position: 'absolute', right: 3, top: '25%', height: '50%', borderRight: '1px solid', borderColor: 'divider' },
                              '&:hover::after': { borderColor: 'primary.main' },
                            }}
                          />
                        </TableCell>
                      );
                    })}
                     <TableCell aria-hidden="true" padding="none" />
                     <TableCell className="asset-actions" scope="col" align="center">操作</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {assets.length > 0 ? (
                    assets.map((asset) => {
                      const isSelected = selected.includes(asset.id);
                      const transferBlocked = getTransferBlockReason(asset);
                      const pending = !!asset.transferPending && !canDirectTransfer &&
                        !!asset.linkedOwnerUsername && asset.linkedOwnerUsername === currentUser?.username;
                      return (
                        <TableRow
                          key={asset.id}
                          hover
                          selected={isSelected}
                          sx={{ '&:nth-of-type(even):not(.Mui-selected):not(:hover)': { bgcolor: 'grey.50' }, '&:last-child td': { border: 0 } }}
                        >
                          <TableCell padding="none" align="center">
                            <Checkbox
                              size="small"
                              sx={{ p: 0.5 }}
                              inputProps={{ 'aria-label': `选择资产 ${asset.assetCode}` }}
                              checked={isSelected}
                              onChange={() => handleSelectRow(asset.id)}
                            />
                          </TableCell>
                          {visibleColumns.map((col) => (
                            <TableCell key={col.key} sx={{ px: MAC_COLUMN_KEYS.has(col.key) ? 0.75 : `${CELL_PADDING}px` }}>
                              {renderCellContent(col.key, asset)}
                            </TableCell>
                          ))}
                           <TableCell aria-hidden="true" padding="none" />
                           <TableCell className="asset-actions" align="center" sx={{ px: 1 }}>
                            <Box sx={{ display: 'inline-flex', gap: 0.25, alignItems: 'center' }}>
                              <Tooltip title={transferBlocked || (canDirectTransfer ? '直接转交' : '申请转交')}>
                                <Box component="span" sx={{ display: 'inline-flex' }}>
                                  <Button
                                    size="small"
                                    startIcon={<TransferIcon />}
                                    disabled={!!transferBlocked}
                                    aria-label={`转交资产 ${asset.assetCode}${transferBlocked ? `：${transferBlocked}` : ''}`}
                                    onClick={() => setTransferAsset(asset)}
                                    sx={{ minWidth: 78, whiteSpace: 'nowrap', '& .MuiButton-startIcon': { mr: 0.5 } }}
                                  >
                                    {pending ? '待审批' : '转交'}
                                  </Button>
                                </Box>
                              </Tooltip>
                              <Tooltip title="查看详情">
                                <IconButton size="small" color="primary" aria-label={`详情：${asset.assetCode}`} onClick={() => handleView(asset)}>
                                  <ViewIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title="资产二维码">
                                <IconButton size="small" color="primary" aria-label={`查看资产 ${asset.assetCode} 的二维码`} onClick={() => setQrAssets([asset])}>
                                  <QrCodeIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title={canEdit ? '编辑资产' : '无权编辑资产'}>
                                <Box component="span" sx={{ display: 'inline-flex' }}>
                                  <IconButton size="small" color="primary" disabled={!canEdit} aria-label={`编辑资产 ${asset.assetCode}`} onClick={() => handleEdit(asset)}>
                                    <EditIcon fontSize="small" />
                                  </IconButton>
                                </Box>
                              </Tooltip>
                              <Tooltip title={canDelete ? '删除资产' : '无权删除资产'}>
                                <Box component="span" sx={{ display: 'inline-flex' }}>
                                  <IconButton size="small" color="error" disabled={!canDelete} aria-label={`删除资产 ${asset.assetCode}`} onClick={() => handleDelete(asset)}>
                                    <DeleteIcon fontSize="small" />
                                  </IconButton>
                                </Box>
                              </Tooltip>
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow>
                       <TableCell colSpan={visibleColumns.length + 2} align="center" sx={{ py: 6 }}>
                         <Typography color="text.secondary">暂无资产数据</Typography>
                       </TableCell>
                       <TableCell className="asset-actions" />
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, flexWrap: 'wrap', flexShrink: 0 }}>
              <TablePagination
                component="div"
                count={total}
                page={page}
                rowsPerPage={rowsPerPage}
                onPageChange={(_, newPage) => { setPage(newPage); setSelected([]); setPageJump(''); }}
                onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); setSelected([]); setPageJump(''); }}
                rowsPerPageOptions={PAGE_SIZE_OPTIONS}
                labelRowsPerPage="每页行数："
                labelDisplayedRows={({ from, to, count }) =>
                  `${from}-${to} / 共 ${count} 条`
                }
                sx={{ borderBottom: 'none' }}
              />
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
                <Typography variant="body2" color="text.secondary">跳至</Typography>
                <TextField
                  size="small"
                  value={pageJump}
                  onChange={(e) => setPageJump(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const targetPage = parseInt(pageJump, 10) - 1;
                      const maxPage = Math.max(0, Math.ceil(total / rowsPerPage) - 1);
                      if (!isNaN(targetPage) && targetPage >= 0 && targetPage <= maxPage) {
                        setPage(targetPage);
                        setSelected([]);
                      } else if (pageJump) {
                        window.dispatchEvent(new CustomEvent('api-error', { detail: `请输入 1 - ${maxPage + 1} 之间的页码` }));
                      }
                      setPageJump('');
                    }
                  }}
                  sx={{ width: 60 }}
                  inputProps={{ style: { textAlign: 'center', padding: '4px 8px' } }}
                />
                <Typography variant="body2" color="text.secondary">页</Typography>
              </Box>
            </Box>
          </>
        )}
      </Card>

      {qrAssets && <AssetQrDialog assets={qrAssets} onClose={() => setQrAssets(null)} />}
      {transferAsset && (
        <AssetTransferDialog asset={transferAsset} direct={canDirectTransfer} onClose={() => setTransferAsset(null)}
          onSubmitted={() => {
            setTransferAsset(null);
            setTransferMessage(canDirectTransfer ? '资产已转交，双方将收到通知' : '申请已提交，等待超级管理员审批');
            void fetchAssets(filter, page + 1, rowsPerPage);
          }}
        />
      )}
      <Snackbar open={!!transferMessage} autoHideDuration={3500} onClose={() => setTransferMessage('')}>
        <Alert severity="success" onClose={() => setTransferMessage('')}>{transferMessage}</Alert>
      </Snackbar>

      <Popover
        open={!!macPreview}
        anchorEl={macPreview?.anchor}
        onClose={() => setMacPreview(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        PaperProps={{ role: 'dialog', 'aria-labelledby': 'asset-mac-preview-title', sx: { maxHeight: 320, overflowY: 'auto' } }}
      >
        {macPreview && (
          <Box sx={{ px: 2, py: 1.5 }}>
            <Typography id="asset-mac-preview-title" variant="subtitle2" sx={{ fontWeight: 700 }}>
              {macPreview.label} · {macPreview.addresses.length} 个
            </Typography>
            <Box component="ol" sx={{ m: 0, pl: 3, mt: 1, '& li + li': { mt: 0.75 } }}>
              {macPreview.addresses.map((address, index) => (
                <Typography key={`${index}-${address}`} component="li" variant="body2" sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                  {address}
                </Typography>
              ))}
            </Box>
          </Box>
        )}
      </Popover>

      <AssetForm
        open={formOpen}
        editingAsset={editingAsset}
        onClose={() => {
          setFormOpen(false);
          setEditingAsset(null);
          fetchLocationOptions();
        }}
      />

      <AssetDetail
        open={detailOpen}
        asset={viewingAsset}
        showRemark={canViewRemark}
        onClose={() => {
          setDetailOpen(false);
          setViewingAsset(null);
        }}
      />

      <ImportExport
        open={importExportOpen}
        filter={filter}
        onClose={() => {
          setImportExportOpen(false);
          fetchLocationOptions();
        }}
      />

      <Popover
        open={!!colSettingsAnchor}
        anchorEl={colSettingsAnchor}
        onClose={() => setColSettingsAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        PaperProps={{ role: 'dialog', 'aria-labelledby': 'asset-column-settings-title' }}
      >
        <Box sx={{ p: 1.5, width: 320, maxWidth: 'calc(100vw - 32px)' }}>
          <Typography id="asset-column-settings-title" variant="subtitle2" sx={{ fontWeight: 700 }}>
            列设置
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, mb: 1.5 }}>
            按从左到右排列。拖动表头可移动列，拖动表头右边缘可调列宽。
          </Typography>
          {configurableColumns.map((column) => {
            const index = visibleColumns.indexOf(column);
            const left = visibleColumns[index - 1];
            const right = index < 0 ? undefined : visibleColumns[index + 1];
            return (
              <Box key={column.key} sx={{ display: 'flex', alignItems: 'center', minHeight: 34, gap: 0.5 }}>
                <FormControlLabel
                  sx={{ flex: 1, m: 0, minWidth: 0 }}
                  control={
                    <Checkbox size="small" checked={index >= 0} onChange={() => toggleColumnVisible(column.key)} />
                  }
                  label={<Typography variant="body2" component="span">{column.label}</Typography>}
                />
                <IconButton size="small" aria-label={`左移${column.label}`} disabled={!left}
                  onClick={() => left && handleColumnReorder(column.key, left.key)}>
                  <MoveLeftIcon fontSize="small" />
                </IconButton>
                <IconButton size="small" aria-label={`右移${column.label}`} disabled={!right}
                  onClick={() => right && handleColumnReorder(column.key, right.key)}>
                  <MoveRightIcon fontSize="small" />
                </IconButton>
              </Box>
            );
          })}
          <Divider sx={{ my: 1 }} />
          <Box sx={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Button size="small" onClick={() => setColumnWidths({})}>恢复默认列宽</Button>
            <Button size="small" onClick={resetColumnView}>恢复全部设置</Button>
          </Box>
        </Box>
      </Popover>
    </Box>
  );
};

export default AssetTable;
