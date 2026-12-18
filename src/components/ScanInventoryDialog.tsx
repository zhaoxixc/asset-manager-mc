import { useState } from 'react';
import { isAxiosError } from 'axios';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Radio, RadioGroup, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { InventoryStatus, latestInventoryStatusLabels, type LatestInventoryResult, type ScanInventoryDetails } from '../types';
import api from '../services/api';

type Result = InventoryStatus.CHECKED | InventoryStatus.ABNORMAL;

export default function ScanInventoryDialog({ path, assetCode, current, onClose, onSaved }: {
  path: string;
  assetCode: string;
  current: ScanInventoryDetails;
  onClose: () => void;
  onSaved: (result: LatestInventoryResult) => void;
}) {
  const fullScreen = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [choice, setChoice] = useState<Result | ''>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!choice || saving) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api.post(path, { status: choice });
      onSaved(data.data);
    } catch (err) {
      setError(isAxiosError(err) ? err.response?.data?.message || '盘点保存失败，请重试' : '盘点保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open maxWidth="xs" fullWidth fullScreen={fullScreen} onClose={saving ? undefined : onClose}>
      <DialogTitle>扫码盘点</DialogTitle>
      <DialogContent dividers>
        <Typography sx={{ mb: 1, overflowWrap: 'anywhere' }}>资产编号：{assetCode}</Typography>
        <Typography variant="body2" sx={{ mb: 1, overflowWrap: 'anywhere' }}>SN号：{current.serialNumber || '—'}</Typography>
        <Typography variant="body2" sx={{ mb: 1, overflowWrap: 'anywhere' }}>详细位置：{current.detailedLocation || '—'}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          当前状态：{latestInventoryStatusLabels[current.status]}{current.checkedAt ? ` · ${current.checkedAt.split('.')[0]}` : ''}
        </Typography>
        <RadioGroup aria-label="本次盘点结果" value={choice} onChange={(_, value) => setChoice(value as Result)}>
          {[InventoryStatus.CHECKED, InventoryStatus.ABNORMAL].map((status) => (
            <FormControlLabel key={status} value={status} control={<Radio />} disabled={saving}
              label={latestInventoryStatusLabels[status]} />
          ))}
        </RadioGroup>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>取消</Button>
        <Button variant="contained" disabled={!choice || saving} onClick={save}>保存盘点结果</Button>
      </DialogActions>
    </Dialog>
  );
}
