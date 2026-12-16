import { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, Typography } from '@mui/material';
import { ArrowBack, FactCheckOutlined, OpenInNew, PersonOutline, QrCode2, SwapHoriz, VisibilityOutlined } from '@mui/icons-material';
import api from '../services/api';
import useAuthStore from '../store/useAuthStore';
import { latestInventoryStatusLabels, type LatestInventoryResult } from '../types';
import { AssetDetailsContent, type AssetDetailsData } from './AssetDetail';
import AssetTransferDialog, { type TransferFormAsset } from './AssetTransferDialog';
import Login from './Login';
import ScanInventoryDialog from './ScanInventoryDialog';

type Action = 'transfer' | 'details' | 'inventory';
type TransferForm = { asset: TransferFormAsset; direct: boolean };

function errorMessage(err: unknown, fallback: string) {
  return isAxiosError(err) ? err.response?.data?.message || fallback : fallback;
}

export default function AssetScanPage({ token }: { token: string }) {
  const authenticated = useAuthStore((state) => state.isAuthenticated);
  const currentUser = useAuthStore((state) => state.currentUser);
  const logout = useAuthStore((state) => state.logout);
  const [asset, setAsset] = useState<{ assetCode: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [owner, setOwner] = useState<string | null>(null);
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [ownerError, setOwnerError] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [actionError, setActionError] = useState<{ message: string; canSwitch: boolean } | null>(null);
  const [details, setDetails] = useState<AssetDetailsData | null>(null);
  const [transferResult, setTransfer] = useState<{ userId: string; form: TransferForm } | null>(null);
  const [inventoryResult, setInventoryResult] = useState<{ userId: string; result: LatestInventoryResult & { detailedLocation?: string } } | null>(null);
  const [notice, setNotice] = useState('');
  const [switching, setSwitching] = useState(false);
  const path = `/asset-qr/${encodeURIComponent(token)}`;
  const userId = currentUser?.id;
  const transfer = authenticated && transferResult?.userId === userId ? transferResult?.form : null;
  const inventory = authenticated && inventoryResult?.userId === userId ? inventoryResult?.result : null;

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    api.get(path, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setAsset(data.data);
    }).catch((err) => {
      if (!controller.signal.aborted) setLoadError(errorMessage(err, '无法加载资产，请稍后重试'));
    });
    return () => controller.abort();
  }, [path, reload]);

  useEffect(() => {
    setDetails(null);
    setTransfer(null);
    setInventoryResult(null);
    setActionError(null);
    if (!action || (action !== 'details' && (!authenticated || !userId))) return;
    const controller = new AbortController();
    api.get(`${path}/${action}`, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (action === 'details') setDetails(data.data);
      else if (userId && action === 'transfer') setTransfer({ userId, form: data.data });
      else if (userId) setInventoryResult({ userId, result: data.data });
    }).catch((err) => {
      if (controller.signal.aborted) return;
      const forbidden = isAxiosError(err) && err.response?.status === 403;
      const message = errorMessage(err, '无法加载，请返回后重试');
      setActionError({
        message: action === 'transfer' && forbidden ? `请先登录资产使用人对应的账号。${message}` : message,
        canSwitch: action !== 'details' && forbidden,
      });
    });
    return () => controller.abort();
  }, [path, action, authenticated, userId]);

  function closeAction() {
    setAction(null);
    setDetails(null);
    setTransfer(null);
    setInventoryResult(null);
    setActionError(null);
  }

  function openAction(nextAction: Action) {
    setNotice('');
    setActionError(null);
    setAction(nextAction);
  }

  async function showOwner() {
    setOwnerError('');
    setOwnerLoading(true);
    try {
      const { data } = await api.get(`${path}/owner`);
      setOwner(data.data.user || '');
    } catch (err) {
      setOwner(null);
      setOwnerError(errorMessage(err, '无法获取使用人，请重试'));
    } finally {
      setOwnerLoading(false);
    }
  }

  if (action && action !== 'details' && !authenticated) {
    const purpose = action === 'transfer'
      ? '请先登录系统。普通用户只能申请转交自己名下的资产。'
      : '超级管理员登录后可扫码盘点';
    return <Login onCancel={closeAction} purpose={purpose} />;
  }

  return (
    <Box component="main" sx={{ mx: 'auto', maxWidth: 640, px: { xs: 2, sm: 3 }, py: { xs: 3, sm: 6 } }}>
      {details ? (
        <Stack spacing={2}>
          <Button startIcon={<ArrowBack />} onClick={closeAction} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>返回资产扫码页</Button>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
              <Typography component="h1" variant="h5" fontWeight={700} sx={{ mb: 2 }}>资产详情</Typography>
              <AssetDetailsContent asset={details} showRemark={false} loadStatusColors={false} />
            </CardContent>
          </Card>
        </Stack>
      ) : (
        <Card variant="outlined" sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
            <Stack spacing={2}>
              <Stack spacing={1} alignItems="center" textAlign="center" sx={{ py: 1 }}>
                <QrCode2 color="primary" sx={{ fontSize: 36 }} />
                <Typography color="text.secondary" variant="body2">资产编号</Typography>
                {asset && (
                  <Typography component="h1" variant="h5" sx={{ fontFamily: 'monospace', fontWeight: 700, overflowWrap: 'anywhere', maxWidth: '100%' }}>
                    {asset.assetCode}
                  </Typography>
                )}
              </Stack>
              {loadError ? (
                <Alert severity="error" action={<Button color="inherit" onClick={() => setReload((n) => n + 1)}>重试</Button>}>
                  {loadError}
                </Alert>
              ) : !asset ? (
                <CircularProgress size={28} aria-label="正在加载资产" sx={{ alignSelf: 'center' }} />
              ) : (
                <>
                  <Button variant="outlined" startIcon={<PersonOutline />} onClick={showOwner} disabled={ownerLoading || !!action} sx={{ minHeight: 48 }}>
                    {ownerLoading ? '正在查询…' : '查看使用人'}
                  </Button>
                  {owner !== null && (
                    <Alert severity="info" sx={{ overflowWrap: 'anywhere', '& .MuiAlert-message': { minWidth: 0 } }}>
                      当前使用人：{owner || '未设置使用人'}
                    </Alert>
                  )}
                  {ownerError && <Alert severity="error">{ownerError}</Alert>}
                  <Button variant="outlined" startIcon={<VisibilityOutlined />} onClick={() => openAction('details')} disabled={!!action || ownerLoading} sx={{ minHeight: 48 }}>
                    查看资产详情
                  </Button>
                  <Button variant="contained" startIcon={<SwapHoriz />} onClick={() => openAction('transfer')} disabled={!!action || ownerLoading} sx={{ minHeight: 48 }}>
                    资产转交
                  </Button>
                  <Button variant="outlined" startIcon={<FactCheckOutlined />} onClick={() => openAction('inventory')} disabled={!!action || ownerLoading} sx={{ minHeight: 48 }}>
                    盘点
                  </Button>
                  {action && !transfer && !inventory && (
                    actionError ? (
                      <Stack spacing={1}>
                        <Alert severity="warning">{actionError.message}</Alert>
                        <Stack direction="row" flexWrap="wrap" gap={1}>
                          <Button onClick={closeAction} disabled={switching}>返回</Button>
                          {actionError.canSwitch && (
                            <Button disabled={switching} onClick={async () => {
                              setSwitching(true);
                              await logout();
                              setActionError(null);
                              setSwitching(false);
                            }}>切换账号</Button>
                          )}
                        </Stack>
                      </Stack>
                    ) : <CircularProgress size={24} aria-label="正在加载操作" sx={{ alignSelf: 'center' }} />
                  )}
                  {notice && <Alert severity="success">{notice}</Alert>}
                  <Button href={`/asset/scan/${encodeURIComponent(token)}`} variant="text" startIcon={<OpenInNew />} sx={{ minHeight: 48 }}>
                    登录系统查看
                  </Button>
                </>
              )}
            </Stack>
          </CardContent>
        </Card>
      )}
      {transfer && authenticated && (
        <AssetTransferDialog asset={transfer.asset} direct={transfer.direct} onClose={closeAction} onSubmitted={() => {
          setNotice(transfer.direct ? '资产已转交' : '转交申请已提交，等待超级管理员审批');
          setOwner(null);
          closeAction();
        }} />
      )}
      {inventory && asset && (
        <ScanInventoryDialog path={`${path}/inventory`} assetCode={asset.assetCode} current={inventory} onClose={closeAction}
          onSaved={(result) => {
            setNotice(`已记录${latestInventoryStatusLabels[result.status]}，长期盘点清单已更新`);
            closeAction();
          }} />
      )}
    </Box>
  );
}
