import { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, Typography } from '@mui/material';
import ArrowBack from '@mui/icons-material/ArrowBack';
import api from '../services/api';
import useAuthStore from '../store/useAuthStore';
import type { Asset } from '../types';
import { AssetDetailsContent } from './AssetDetail';

export default function LinkedAssetPage({ path, onBack }: { path: string; onBack: () => void }) {
  const [asset, setAsset] = useState<Asset | null>(null);
  const [error, setError] = useState('');
  const showRemark = useAuthStore((state) => state.currentUser?.role === 'super_admin');
  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setAsset(data.data);
    }).catch((err) => {
      if (!controller.signal.aborted) {
        setError(isAxiosError(err) ? err.response?.data?.message || '无法加载资产详情' : '无法加载资产详情');
      }
    });
    return () => controller.abort();
  }, [path]);
  return (
    <Stack spacing={2} sx={{ maxWidth: 820, mx: 'auto', minWidth: 0 }}>
      <Button startIcon={<ArrowBack />} onClick={onBack} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>返回资产列表</Button>
      <Card variant="outlined">
        <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
          <Typography component="h1" variant="h5" sx={{ mb: 2, fontWeight: 700 }}>资产详情</Typography>
          {error ? <Alert severity="error">{error}</Alert> : asset
            ? <AssetDetailsContent asset={asset} showRemark={showRemark} />
            : <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress size={26} aria-label="正在加载资产详情" /></Box>}
        </CardContent>
      </Card>
    </Stack>
  );
}
