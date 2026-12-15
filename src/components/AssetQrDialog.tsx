import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField, Typography,
} from '@mui/material';
import { Download as DownloadIcon, Print as PrintIcon } from '@mui/icons-material';
import type { Asset } from '../types';
import api from '../services/api';

type AssetLabel = Pick<Asset, 'id' | 'assetCode'>;
type QrLabel = AssetLabel & { image: string };
type QrLabelSource = AssetLabel & { token: string };
type LabelsPerRow = 3 | 4;

async function generateLabels(assets: AssetLabel[], signal: AbortSignal): Promise<QrLabel[]> {
  const { data } = await api.post('/asset-qr/labels', { assetIds: assets.map(({ id }) => id) }, { signal });
  const { default: QRCode } = await import('qrcode');
  const { baseUrl, labels } = data.data as { baseUrl: string; labels: QrLabelSource[] };
  const origin = new URL(baseUrl || window.location.origin);
  if (!['https:', 'http:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('二维码站点地址无效');
  }
  return Promise.all(labels.map(async ({ id, assetCode, token }) => ({
    id,
    assetCode,
    image: await QRCode.toDataURL(new URL(`/scan/${token}`, origin).href, { width: 512, margin: 4, errorCorrectionLevel: 'M' }),
  })));
}

/** 整行换页以避免切断二维码。 */
async function printLabels(printWindow: Window, labels: QrLabel[], columns: 1 | LabelsPerRow) {
  const doc = printWindow.document;
  doc.documentElement.lang = 'zh-CN';
  doc.title = '资产二维码标签';
  const style = doc.createElement('style');
  style.textContent = `
    @page { size: A4 portrait; margin: 12mm; }
    body { margin: 0; color: #111; font-family: sans-serif; }
    table { width: ${columns === 1 ? '48mm' : '100%'}; table-layout: fixed; border-spacing: ${columns === 3 ? 3 : 2}mm; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    td { padding: 0; text-align: center; vertical-align: top; }
    .label { border: 1px dashed #aaa; padding: 2mm; break-inside: avoid; }
    .label img { display: block; width: ${columns === 3 ? 31 : 27}mm; max-width: 100%; height: auto; margin: auto; }
    .code { font: bold ${columns === 3 ? 10 : 9}pt/1.25 monospace; white-space: normal; overflow-wrap: anywhere; }
  `;
  doc.head.append(style);

  const table = doc.createElement('table');
  const body = table.createTBody();
  const images: HTMLImageElement[] = [];
  for (let start = 0; start < labels.length; start += columns) {
    const row = body.insertRow();
    for (let column = 0; column < columns; column++) {
      const cell = row.insertCell();
      const label = labels[start + column];
      if (!label) continue;
      cell.className = 'label';
      const image = doc.createElement('img');
      image.src = label.image;
      image.alt = `资产 ${label.assetCode} 的二维码`;
      const code = doc.createElement('div');
      code.className = 'code';
      code.textContent = label.assetCode;
      cell.append(image, code);
      images.push(image);
    }
  }
  doc.body.append(table);
  await Promise.all(images.map((image) => image.decode()));
  if (!printWindow.closed) {
    printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true });
    printWindow.focus();
    printWindow.print();
  }
}

export default function AssetQrDialog({ assets, onClose }: { assets: AssetLabel[]; onClose: () => void }) {
  const [labels, setLabels] = useState<QrLabel[]>([]);
  const [generationError, setGenerationError] = useState('');
  const [printError, setPrintError] = useState('');
  const [printing, setPrinting] = useState(false);
  const [columns, setColumns] = useState<LabelsPerRow>(4);
  const isBatch = assets.length > 1;

  useEffect(() => {
    const controller = new AbortController();
    setLabels([]);
    setGenerationError('');
    generateLabels(assets, controller.signal).then((generated) => {
      if (!controller.signal.aborted) setLabels(generated);
    }).catch(() => {
      if (!controller.signal.aborted) setGenerationError('无法生成扫码链接，请检查站点地址或刷新资产列表后重试。');
    });
    return () => controller.abort();
  }, [assets]);

  const handlePrint = async () => {
    if (!labels.length) return;
    setPrintError('');
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setPrintError('浏览器阻止了打印窗口，请允许本站打开弹窗后重试。');
      return;
    }
    printWindow.opener = null;
    setPrinting(true);
    try {
      await api.post('/audit-logs/asset-labels', { kind: 'print', assetIds: labels.map(({ id }) => id) });
      await printLabels(printWindow, labels, isBatch ? columns : 1);
    } catch {
      printWindow.close();
      setPrintError('打印预览加载失败，请重试。');
    } finally {
      setPrinting(false);
    }
  };

  const singleLabel = isBatch ? undefined : labels[0];
  return (
    <Dialog open onClose={onClose} maxWidth={isBatch ? 'md' : 'xs'} fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{isBatch ? `批量打印二维码（${assets.length} 张）` : '资产二维码'}</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', mb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            A4 纵向打印，长编号自动换行。{isBatch && '小件设备可选每行 4 张。'}
          </Typography>
          {isBatch && (
            <TextField select size="small" label="打印布局" value={columns} disabled={printing}
              onChange={(event) => setColumns(String(event.target.value) === '3' ? 3 : 4)}>
              <MenuItem value={4}>每行 4 张</MenuItem>
              <MenuItem value={3}>每行 3 张</MenuItem>
            </TextField>
          )}
        </Box>
        {generationError && <Alert severity="error">{generationError}</Alert>}
        {printError && <Alert severity="error" sx={{ mb: 2 }}>{printError}</Alert>}
        {!labels.length && !generationError && (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}><CircularProgress aria-label="正在生成二维码" /></Box>
        )}
        <Box sx={{ display: 'grid', gridTemplateColumns: isBatch ? { xs: 'repeat(2, minmax(0, 1fr))', sm: `repeat(${columns}, minmax(0, 1fr))` } : '1fr', gap: 1.5 }}>
          {labels.map((label) => (
            <Box key={label.id} sx={{ minWidth: 0, textAlign: 'center', bgcolor: 'common.white', color: 'common.black', border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
              <Box component="img" src={label.image} alt={`资产 ${label.assetCode} 的二维码`} sx={{ display: 'block', width: isBatch ? columns === 4 ? 100 : 112 : 180, maxWidth: '100%', mx: 'auto' }} />
              <Typography variant="body2" sx={{ fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{label.assetCode}</Typography>
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>关闭</Button>
        {singleLabel && (
          <Button
            component="a"
            href={singleLabel.image}
            download={`资产二维码-${singleLabel.assetCode.replace(/[\\/:*?"<>|]/g, '_')}.png`}
            onClick={() => { void api.post('/audit-logs/asset-labels', { kind: 'download', assetIds: [singleLabel.id] }).catch(() => {}); }}
            startIcon={<DownloadIcon />}
          >
            下载 PNG
          </Button>
        )}
        <Button variant="contained" startIcon={<PrintIcon />} disabled={!labels.length || printing} onClick={handlePrint}>
          {isBatch ? '批量打印' : '打印'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
