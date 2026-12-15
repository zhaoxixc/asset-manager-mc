import { useEffect, useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import api from '../services/api';

interface AssociationPreview {
  userName: string;
  username: string;
  revision: string;
  assets: { id: string; assetCode: string; name: string; department: string; location: string }[];
}

export default function UserAssetAssociationDialog({ userId, onClose, onAssociated }: {
  userId: string;
  onClose: () => void;
  onAssociated: (message: string) => void;
}) {
  const [preview, setPreview] = useState<AssociationPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const path = `/users/${userId}/asset-association`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPreview(null);
    api.get(path, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setPreview(data.data);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.response?.data?.message || '无法加载待关联资产');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [path, refresh]);

  const confirm = async () => {
    if (!preview?.assets.length || submitting || error) return;
    setSubmitting(true);
    try {
      const { data } = await api.post(path, { revision: preview.revision });
      onAssociated(data.message);
    } catch (err: unknown) {
      setError((err as { response?: { data?: { message?: string } } })?.response?.data?.message || '关联失败，请刷新预览后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={submitting ? undefined : onClose}>
      <DialogTitle>关联已有资产</DialogTitle>
      <DialogContent dividers>
        {loading && <LinearProgress />}
        {error && <Alert severity="error">{error}</Alert>}
        {preview && (
          <>
            <Typography variant="body2" sx={{ mb: 1 }}>
              登录账号：{preview.username}　·　资产使用人：{preview.userName}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              找到 {preview.assets.length} 台尚未关联账号的资产。请核对清单后确认。
            </Typography>
            {preview.assets.length > 0 && (
              <TableContainer sx={{ maxHeight: 340 }}>
                <Table size="small" stickyHeader aria-label="待关联资产">
                  <TableHead>
                    <TableRow>
                      {['资产编号', '资产名称', '部门', '位置'].map((label) => <TableCell key={label}>{label}</TableCell>)}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {preview.assets.map((asset) => (
                      <TableRow key={asset.id}>
                        <TableCell>{asset.assetCode}</TableCell>
                        <TableCell>{asset.name}</TableCell>
                        <TableCell>{asset.department || '—'}</TableCell>
                        <TableCell>{asset.location || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={submitting} onClick={onClose}>关闭</Button>
        {error && <Button onClick={() => setRefresh((count) => count + 1)}>刷新预览</Button>}
        <Button variant="contained" disabled={loading || submitting || !!error || !preview?.assets.length} onClick={confirm}>
          {submitting ? '关联中…' : '确认关联'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
