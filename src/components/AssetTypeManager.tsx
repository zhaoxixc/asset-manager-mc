import React, { useState, useEffect } from 'react';
import {
  Box, Card, CardContent, Typography, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, IconButton, Button, Dialog,
  DialogTitle, DialogContent, DialogActions, TextField, Chip, Tooltip, Snackbar, Alert, CircularProgress, Tabs, Tab,
} from '@mui/material';
import { Add as AddIcon, Edit as EditIcon, Delete as DeleteIcon } from '@mui/icons-material';
import useAuthStore from '../store/useAuthStore';
import api from '../services/api';
import { AssetTypeItem } from '../types';
import CatalogPositionInput, { useCatalogOrder } from './CatalogPositionInput';

interface AssetTypeManagerProps {
  globalSearch: string;
}

/** 资产类型和位置预设共用同一套管理交互 */
const catalogs = {
  type: { label: '类型', endpoint: '/asset-types' },
  location: { label: '位置', endpoint: '/asset-locations' },
  detailedLocation: { label: '详细位置', endpoint: '/asset-detailed-locations' },
} as const;

const AssetCatalogManager: React.FC<{ kind: keyof typeof catalogs }> = ({ kind }) => {
  const isLocation = kind !== 'type';
  const { label, endpoint } = catalogs[kind];
  const [types, setTypes] = useState<AssetTypeItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const { hasPermission } = useAuthStore();
  const canCreate = hasPermission('create');
  const canEdit = hasPermission('edit');
  const canDelete = hasPermission('delete');

  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [editingTypeId, setEditingTypeId] = useState<string>('');
  const [typeName, setTypeName] = useState<string>('');
  const [typeError, setTypeError] = useState<string>('');
  const [snackbar, setSnackbar] = useState<{ open: boolean; message: string; severity: 'success' | 'error' }>({ open: false, message: '', severity: 'success' });
  const { savingOrder, move } = useCatalogOrder<AssetTypeItem>(endpoint, setTypes,
    (message) => setSnackbar({ open: true, message, severity: 'error' }));

  const fetchTypes = async () => {
    setLoading(true);
    try {
      const res = await api.get(endpoint);
      setTypes(res.data.data || []);
    } catch {
      setTypes([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTypes();
  }, [endpoint]);

  const handleAdd = () => {
    setEditingTypeId('');
    setTypeName('');
    setTypeError('');
    setDialogOpen(true);
  };

  const handleEdit = (id: string, name: string) => {
    setEditingTypeId(id);
    setTypeName(name);
    setTypeError('');
    setDialogOpen(true);
  };

  const handleDelete = async (id: string, name: string, assetCount: number) => {
    let msg = `确定要删除资产${label}「${name}」吗？`;
    if (assetCount > 0) {
      msg += isLocation
        ? `该${label}仍有 ${assetCount} 条资产；删除预设会保留这些资产的原${label}。`
        : `该类型下有 ${assetCount} 条资产，删除后资产将失去类型归属。`;
    }
    if (window.confirm(msg)) {
      try {
        await api.delete(`${endpoint}/${id}`);
        setSnackbar({ open: true, message: '删除成功', severity: 'success' });
        fetchTypes();
      } catch {
        setSnackbar({ open: true, message: '删除失败', severity: 'error' });
      }
    }
  };

  const handleSubmit = async () => {
    if (!typeName.trim()) {
      setTypeError(`资产${label}名称不能为空`);
      return;
    }
    const duplicate = types.some((t) => t.name === typeName.trim() && t.id !== editingTypeId);
    if (duplicate) {
      setTypeError(`资产${label}名称已存在`);
      return;
    }
    try {
      if (editingTypeId) {
        await api.put(`${endpoint}/${editingTypeId}`, { name: typeName.trim() });
      } else {
        await api.post(endpoint, { name: typeName.trim() });
      }
      setDialogOpen(false);
      setSnackbar({ open: true, message: '操作成功', severity: 'success' });
      fetchTypes();
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || '操作失败';
      setTypeError(message);
    }
  };

  const getAssetCount = (type: AssetTypeItem): number => type.assetCount ?? 0;

  return (
    <Box>
      <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2, mb: 2 }}>
        <CardContent sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', py: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>资产{label}列表（共 {types.length} 个{label}）</Typography>
            <Typography variant="caption" color="text.secondary">修改序号后按回车或移出输入框，即可调整顺序。</Typography>
            {kind === 'detailedLocation' && (
              <Typography display="block" variant="caption" color="text.secondary">
                可预设房间、工位或机柜等位置，新增或编辑资产时可直接选择。
              </Typography>
            )}
          </Box>
          <Tooltip title={!canCreate ? '您没有操作权限' : ''}>
            <span><Button variant="contained" size="small" startIcon={<AddIcon />} onClick={handleAdd} disabled={!canCreate} sx={{ textTransform: 'none' }}>新增{label}</Button></span>
          </Tooltip>
        </CardContent>
      </Card>
      <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2 }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600, width: 104 }} align="center">序号</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{label}名称</TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="center">资产数量</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>创建时间</TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="center">操作</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {types.length > 0 ? (
                  types.map((type, index) => (
                    <TableRow key={type.id} hover>
                      <TableCell align="center">
                        <CatalogPositionInput name={type.name} position={index + 1} count={types.length}
                          disabled={!canEdit || savingOrder} onChange={(position) => move(type.id, position)} />
                      </TableCell>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>{type.name}</Typography>
                          {getAssetCount(type) > 0 && <Chip label={`${getAssetCount(type)} 件`} size="small" sx={{ bgcolor: '#e8f0fe', color: '#1a73e8', fontSize: '0.7rem', height: 22 }} />}
                        </Box>
                      </TableCell>
                      <TableCell align="center">{getAssetCount(type)}</TableCell>
                      <TableCell>{type.createdAt}</TableCell>
                      <TableCell align="center">
                        <Box sx={{ display: 'flex', justifyContent: 'center', gap: 0.5 }}>
                          <Tooltip title={!canEdit ? '您没有操作权限' : '编辑'}><span><IconButton size="small" color="primary" onClick={() => handleEdit(type.id, type.name)} disabled={!canEdit}><EditIcon fontSize="small" /></IconButton></span></Tooltip>
                          <Tooltip title={!canDelete ? '您没有操作权限' : '删除'}><span><IconButton size="small" color="error" onClick={() => handleDelete(type.id, type.name, getAssetCount(type))} disabled={!canDelete}><DeleteIcon fontSize="small" /></IconButton></span></Tooltip>
                        </Box>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow><TableCell colSpan={5} align="center" sx={{ py: 6 }}><Typography color="text.secondary">暂无资产{label}数据</Typography></TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Card>
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>{editingTypeId ? '编辑' : '新增'}资产{label}</DialogTitle>
        <DialogContent>
          <TextField fullWidth label={`${label}名称`} value={typeName} onChange={(e) => { setTypeName(e.target.value); setTypeError(''); }} error={!!typeError} helperText={typeError || (isLocation && editingTypeId ? `修改名称会同步更新使用此${label}的资产。` : '')} size="small" sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setDialogOpen(false)} sx={{ textTransform: 'none' }}>取消</Button>
          <Button variant="contained" onClick={handleSubmit} sx={{ textTransform: 'none' }}>{editingTypeId ? '保存' : '确认新增'}</Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={snackbar.open} autoHideDuration={3000} onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}>
        <Alert severity={snackbar.severity} onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}>{snackbar.message}</Alert>
      </Snackbar>
    </Box>
  );
};

const AssetTypeManager: React.FC<AssetTypeManagerProps> = () => <AssetCatalogManager kind="type" />;
export const AssetLocationManager: React.FC<AssetTypeManagerProps> = () => {
  const [kind, setKind] = useState<'location' | 'detailedLocation'>('location');
  return (
    <Box>
      <Tabs value={kind} onChange={(_, value) => setKind(value)} aria-label="资产位置预设" sx={{ mb: 2 }}>
        <Tab value="location" label="存放位置" />
        <Tab value="detailedLocation" label="详细位置" />
      </Tabs>
      <AssetCatalogManager key={kind} kind={kind} />
    </Box>
  );
};
export default AssetTypeManager;
