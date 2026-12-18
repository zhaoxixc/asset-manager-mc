import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import api from '../services/api';
import type { Asset } from '../types';

type Recipient = { id: string; username: string; displayName: string };
export type TransferFormAsset = Pick<Asset, 'id' | 'assetCode' | 'name' | 'serialNumber' | 'user' | 'linkedOwnerUsername' | 'transferPending'>;

export default function AssetTransferDialog({ asset, direct, onClose, onSubmitted }: {
  asset: TransferFormAsset; direct: boolean; onClose: () => void; onSubmitted: () => void;
}) {
  const fullScreen = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [users, setUsers] = useState<Recipient[]>([]);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/users/options').then((res) => {
      if (active) setUsers((res.data.data as Recipient[]).filter(({ username }) => username !== asset.linkedOwnerUsername));
    }).catch(() => {
      if (active) setError('无法加载接收人，请关闭后重试');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [asset.linkedOwnerUsername]);

  async function submit() {
    if (!recipient || saving) return;
    setSaving(true);
    setError('');
    try {
      await api.post('/asset-transfers', { assetId: asset.id, recipientId: recipient.id, direct, note });
      onSubmitted();
    } catch (err) {
      setError((err as { response?: { data?: { message?: string } } })?.response?.data?.message || '提交失败');
    } finally { setSaving(false); }
  }

  const title = direct ? '直接转交资产' : '申请转交资产';
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth fullScreen={fullScreen}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere' }}>{asset.name}（{asset.assetCode}）</Typography>
        {asset.serialNumber && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>SN号：{asset.serialNumber}</Typography>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, overflowWrap: 'anywhere' }}>当前使用人：{asset.user || asset.linkedOwnerUsername}</Typography>
        <Alert severity="info" sx={{ mb: 2 }}>
          {direct ? '确认后立即更新使用人，并通过站内消息和邮件通知双方。' : '提交后由超级管理员审批，批准前使用人保持不变。'}
        </Alert>
        {direct && !!asset.transferPending && <Alert severity="warning" sx={{ mb: 2 }}>直接转交将使该资产已有的待审批申请失效。</Alert>}
        <Autocomplete
          value={recipient}
          options={users}
          loading={loading}
          disabled={saving}
          getOptionLabel={(item) => `${item.displayName}（${item.username}）`}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          onChange={(_, item) => setRecipient(item)}
          renderInput={(params) => <TextField {...params} label="接收人" size="small" />}
        />
        <TextField fullWidth multiline minRows={2} size="small" label="备注（选填）" sx={{ mt: 2 }}
          value={note} onChange={(event) => setNote(event.target.value)} inputProps={{ maxLength: 500 }} disabled={saving} />
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>取消</Button>
        <Button variant="contained" onClick={submit} disabled={!recipient || saving}>{direct ? '确认转交' : '提交申请'}</Button>
      </DialogActions>
    </Dialog>
  );
}
