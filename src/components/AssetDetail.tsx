import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Grid,
  Typography,
  Chip,
  Box,
  Divider,
} from '@mui/material';
import { Asset, AssetStatusItem } from '../types';
import api from '../services/api';

interface AssetDetailProps {
  open: boolean;
  asset: Asset | null;
  showRemark: boolean;
  onClose: () => void;
}

const DetailItem: React.FC<{ label: string; value: string; span?: boolean }> = ({
  label,
  value,
  span = false,
}) => (
  <Grid item xs={12} sm={span ? 12 : 6}>
    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
      {label}
    </Typography>
    <Typography variant="body2" sx={{ fontWeight: 500, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
      {value || '-'}
    </Typography>
  </Grid>
);

const formatList = (values?: string[]): string => {
  if (!Array.isArray(values) || values.length === 0) return '';
  return values.join('、');
};

const MacAddresses: React.FC<{ label: string; addresses?: string[] }> = ({ label, addresses }) => (
  <Grid item xs={12}>
    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
      {label}{addresses?.length ? ` · ${addresses.length} 个` : ''}
    </Typography>
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {addresses?.length ? addresses.map((address, index) => (
        <Typography
          key={`${index}-${address}`}
          component="code"
          variant="body2"
          sx={{ px: 1, py: 0.5, bgcolor: 'action.hover', borderRadius: 1, fontFamily: 'monospace', overflowWrap: 'anywhere', maxWidth: '100%' }}
        >
          {address}
        </Typography>
      )) : <Typography variant="body2" color="text.secondary">—</Typography>}
    </Box>
  </Grid>
);

export type AssetDetailsData = Omit<Asset, 'id' | 'remark'> & { remark?: string };

export function AssetDetailsContent({ asset, showRemark = true, loadStatusColors = true }: {
  asset: AssetDetailsData; showRemark?: boolean; loadStatusColors?: boolean;
}) {
  const [assetStatuses, setAssetStatuses] = useState<AssetStatusItem[]>([]);

  useEffect(() => {
    if (!loadStatusColors) return;
    api.get('/asset-statuses').then((res) => {
      setAssetStatuses(res.data.data || []);
    }).catch(() => { setAssetStatuses([]); });
  }, [loadStatusColors]);

  const found = assetStatuses.find((s) => s.name === asset.status);
  const sc = found
    ? { bg: `${found.color}20`, color: found.color }
    : { bg: '#f5f5f5', color: '#757575' };

  return (
    <>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5, overflowWrap: 'anywhere' }}>
          {asset.name}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="body2" sx={{ fontFamily: 'monospace', color: 'text.secondary', overflowWrap: 'anywhere' }}>
            {asset.assetCode}
          </Typography>
          <Chip label={asset.status} size="small" sx={{ bgcolor: sc.bg, color: sc.color, fontWeight: 600 }} />
        </Box>
      </Box>
      <Divider sx={{ mb: 2 }} />

      <Grid container spacing={2}>
        <DetailItem label="资产类型" value={asset.type} />
        <DetailItem label="资产型号" value={asset.model} />
        <DetailItem label="SN号" value={asset.serialNumber} />
        <DetailItem label="使用部门" value={asset.department} />
        <DetailItem label="使用人" value={asset.user} />
        <DetailItem label="购入日期" value={asset.purchaseDate} />
        <DetailItem label="存放位置" value={asset.location} />
        {asset.detailedLocation !== undefined && <DetailItem label="详细位置" value={asset.detailedLocation} />}
        <MacAddresses label="有线 MAC" addresses={asset.wiredMacs} />
        <MacAddresses label="无线 MAC" addresses={asset.wirelessMacs} />
        <MacAddresses label="BMC MAC" addresses={asset.bmcMacs} />
        <DetailItem label="主机名" value={formatList(asset.hostnames)} span />
        {showRemark && <DetailItem label="备注" value={asset.remark || ''} span />}
        <DetailItem label="创建时间" value={asset.createdAt} />
        <DetailItem label="更新时间" value={asset.updatedAt} />
      </Grid>
    </>
  );
}

const AssetDetail: React.FC<AssetDetailProps> = ({ open, asset, onClose, showRemark }) => {
  if (!asset) return null;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>资产详情</DialogTitle>
      <DialogContent dividers>
        <AssetDetailsContent asset={asset} showRemark={showRemark} />
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>
          关闭
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AssetDetail;
