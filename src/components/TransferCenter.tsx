import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  InputAdornment, List, ListItem, ListItemButton, ListItemText, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow,
  TextField, Typography,
} from '@mui/material';
import {
  Refresh as RefreshIcon, Search as SearchIcon, SwapHoriz as TransferIcon,
} from '@mui/icons-material';
import api from '../services/api';
import useAuthStore from '../store/useAuthStore';

type TransferStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
type Review = 'approved' | 'rejected';
type Transfer = {
  id: string; assetCode: string; assetName: string; fromName: string; fromUsername: string;
  toName: string; toUsername: string; note: string; decisionNote: string; createdAt: string; decidedAt?: string;
  displayRequesterName: string; displayRequesterUsername: string;
  status: TransferStatus; kind: 'request' | 'direct'; mailPending: number; mailFailed: number;
};
type Notice = { id: string; title: string; message: string; createdAt: string; readAt?: string };
type NoticeDetail = Notice & { assetName?: string; assetCode?: string; transferStatus?: TransferStatus };

const statuses: Record<TransferStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }> = {
  pending: { label: '待审批', color: 'warning' },
  approved: { label: '已完成', color: 'success' },
  rejected: { label: '已拒绝', color: 'error' },
  cancelled: { label: '已失效', color: 'default' },
};

export default function TransferCenter({ messages = false, onRead }: { messages?: boolean; onRead?: (unread: number) => void }) {
  const reviewer = useAuthStore((state) => state.currentUser?.role === 'super_admin');
  const [items, setItems] = useState<Transfer[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [review, setReview] = useState<{ transfer: Transfer; decision: Review } | null>(null);
  const [note, setNote] = useState('');
  const [openedNotice, setOpenedNotice] = useState<NoticeDetail | null>(null);
  const [noticeError, setNoticeError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const { data } = await api.get(messages ? '/asset-transfers/notifications' : '/asset-transfers', {
        params: { page: page + 1, ...(keyword && !messages ? { keyword } : {}) }, signal,
      });
      if (signal?.aborted) return;
      setTotal(data.data.total);
      if (messages) {
        setNotices(data.data.items);
        setUnread(data.data.unread);
      } else {
        setItems(data.data.items);
      }
    } catch {
      if (!signal?.aborted) setError('加载失败，请重试');
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [messages, page, keyword]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submit(path: string, data?: object) {
    setSaving(true);
    setError('');
    setInfo('');
    try {
      const res = await api.post(path, data);
      if (review) {
        setInfo(res.data.data?.status === 'cancelled' ? '原归属已变更，申请已失效。' : '审批已保存。');
        setReview(null);
      }
      if (messages) onRead?.(res.data.data.unread);
      await load();
    } catch (err) {
      setError((err as { response?: { data?: { message?: string } } })?.response?.data?.message || '操作失败，请重试');
    } finally { setSaving(false); }
  }

  async function openNotice(notice: Notice) {
    setOpenedNotice(notice);
    setNoticeError('');
    setSaving(true);
    try {
      const { data } = await api.post(`/asset-transfers/notifications/${notice.id}/read`);
      const detail = data.data.notice as NoticeDetail;
      const unreadCount: number = data.data.unread;
      setOpenedNotice(detail);
      setNotices((previous) => previous.map((item) => item.id === detail.id ? { ...item, readAt: detail.readAt } : item));
      setUnread(unreadCount);
      onRead?.(unreadCount);
    } catch {
      setNoticeError('未能加载通知详情，请重试。');
    } finally {
      setSaving(false);
    }
  }

  function openReview(transfer: Transfer, decision: Review) {
    setError('');
    setInfo('');
    setNote('');
    setReview({ transfer, decision });
  }

  return (
    <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          {!messages && <TransferIcon color="primary" />}
          <Typography variant="h6" component="h2" sx={{ fontWeight: 600 }}>
            {messages ? `转交通知（${unread} 条未读）` : reviewer ? '转交审批与记录' : '我的资产转交'}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button size="small" startIcon={<RefreshIcon />} onClick={() => { setError(''); void load(); }} disabled={loading || saving}>刷新</Button>
          {messages && <Button onClick={() => submit('/asset-transfers/notifications/read')} disabled={!unread || loading || saving}>全部标为已读</Button>}
        </Box>
      </Box>
      {!messages && (
        <Box component="form"
          aria-label="转交记录搜索"
          onSubmit={(event) => {
            event.preventDefault();
            const search = searchInput.trim();
            setError('');
            if (page === 0 && search === keyword) void load();
            setPage(0);
            setKeyword(search);
          }}
          sx={{
            mb: 2, p: 1.5, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap',
            bgcolor: 'grey.50', border: 1, borderColor: 'divider', borderRadius: 2,
          }}
        >
          <TextField size="small" placeholder="资产编号、申请人、原使用人、接收人"
            value={searchInput} onChange={(event) => setSearchInput(event.target.value)}
            inputProps={{ maxLength: 200, 'aria-label': '搜索转交记录' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ width: { xs: '100%', sm: 360 }, bgcolor: 'background.paper' }} />
          <Button type="submit" variant="contained" disableElevation disabled={loading || saving} sx={{ height: 40 }}>搜索</Button>
          <Button disabled={saving || (!keyword && !searchInput)} onClick={() => {
            setError(''); setSearchInput(''); setKeyword(''); setPage(0);
          }}>清空</Button>
          {!loading && !error && (
            <Typography variant="body2" color="text.secondary" aria-live="polite" sx={{ ml: 'auto' }}>
              {keyword ? `找到 ${total} 条记录` : `共 ${total} 条记录`}
            </Typography>
          )}
        </Box>
      )}
      {error && !review && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {info && <Alert severity="info" sx={{ mb: 2 }}>{info}</Alert>}
      {loading ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box> : messages ? (
        notices.length ? <List disablePadding>{notices.map((notice) => (
           <ListItem key={notice.id} disablePadding divider sx={{ bgcolor: notice.readAt ? undefined : 'action.hover' }}>
             <ListItemButton disabled={saving} onClick={() => void openNotice(notice)}>
               <ListItemText primary={notice.title} secondary={`${notice.message} · ${notice.createdAt}`}
                 primaryTypographyProps={{ fontWeight: notice.readAt ? 400 : 600 }} secondaryTypographyProps={{ noWrap: true }} />
               {!notice.readAt && <Chip size="small" color="primary" label="未读" sx={{ ml: 1 }} />}
             </ListItemButton>
          </ListItem>
        ))}</List> : <Typography color="text.secondary">暂无转交通知</Typography>
      ) : items.length ? (
         <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 2 }}>
           <Table size="small" aria-label="资产转交记录" sx={{
             minWidth: reviewer ? 940 : 790,
             '& thead th': { bgcolor: 'grey.100', fontWeight: 600, whiteSpace: 'nowrap', py: 1.25 },
             '& tbody tr:last-child td': { borderBottom: 0 },
           }}>
            <TableHead><TableRow>
               <TableCell>资产</TableCell><TableCell>申请人</TableCell><TableCell>原使用人</TableCell><TableCell>接收人</TableCell>
              <TableCell>状态</TableCell><TableCell>申请／处理时间</TableCell><TableCell>备注</TableCell>
              {reviewer && <TableCell>操作</TableCell>}
            </TableRow></TableHead>
            <TableBody>{items.map((item) => (
               <TableRow key={item.id} hover>
                 <TableCell>{item.assetName}<Typography display="block" variant="caption">{item.assetCode}</Typography></TableCell>
                 <TableCell>
                   {item.displayRequesterName && item.displayRequesterUsername && item.displayRequesterName !== item.displayRequesterUsername
                     ? `${item.displayRequesterName}（${item.displayRequesterUsername}）`
                     : item.displayRequesterName || item.displayRequesterUsername || '—'}
                 </TableCell>
                <TableCell>{item.fromName}（{item.fromUsername}）</TableCell>
                <TableCell>{item.toName}（{item.toUsername}）</TableCell>
                <TableCell><Chip size="small" {...statuses[item.status]} />{item.kind === 'direct' && <Typography display="block" variant="caption">直接转交</Typography>}</TableCell>
                <TableCell>{item.createdAt}{item.decidedAt && <Typography display="block" variant="caption">{item.decidedAt}</Typography>}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere', maxWidth: 240 }}>{item.note || '—'}{item.decisionNote && <Typography display="block" variant="caption">{item.decisionNote}</Typography>}</TableCell>
                {reviewer && <TableCell>
                  {item.status === 'pending' && <>
                    <Button size="small" onClick={() => openReview(item, 'approved')}>同意</Button>
                    <Button size="small" color="error" onClick={() => openReview(item, 'rejected')}>拒绝</Button>
                  </>}
                  {item.mailFailed ? <Button size="small" color="warning" disabled={saving} onClick={() => submit(`/asset-transfers/${item.id}/retry-mail`)}>重试失败邮件</Button>
                    : !!item.mailPending && <Typography variant="caption" color="text.secondary">邮件待发送</Typography>}
                </TableCell>}
              </TableRow>
            ))}</TableBody>
          </Table>
        </TableContainer>
        ) : (
          <Box sx={{ py: { xs: 4, md: 5 }, px: 2, textAlign: 'center', color: 'text.secondary' }}>
            {keyword ? <SearchIcon color="disabled" sx={{ fontSize: 36 }} /> : <TransferIcon color="disabled" sx={{ fontSize: 36 }} />}
            <Typography sx={{ mt: 1, fontWeight: 600 }} color="text.primary">
              {keyword ? '没有符合搜索条件的转交记录' : '暂无转交记录'}
            </Typography>
            <Typography variant="body2" sx={{ mt: .5 }}>
              {keyword ? '试试缩短关键词，或清空搜索查看全部记录。' : '有资产转交申请或处理结果后，会显示在这里。'}
            </Typography>
          </Box>
        )}
       {!loading && total > 20 && <TablePagination component="div" count={total} page={page} rowsPerPage={20} rowsPerPageOptions={[]} onPageChange={(_, value) => setPage(value)} labelDisplayedRows={({ from, to, count }) => `${from}–${to} / 共 ${count} 条`} />}
       <Dialog open={!!openedNotice} onClose={() => !saving && setOpenedNotice(null)} maxWidth="sm" fullWidth>
         <DialogTitle>{openedNotice?.title}</DialogTitle>
         <DialogContent dividers>
           <Typography variant="caption" color="text.secondary">{openedNotice?.createdAt}</Typography>
           {openedNotice?.assetCode && (
             <Typography variant="body2" sx={{ mt: 1 }}>资产：{openedNotice.assetName}（{openedNotice.assetCode}）</Typography>
           )}
           <Typography sx={{ mt: 1, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{openedNotice?.message}</Typography>
           {openedNotice?.transferStatus && (
             <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 2 }}>
               <Typography variant="body2">当前转交状态：</Typography>
               <Chip size="small" {...statuses[openedNotice.transferStatus]} />
             </Box>
           )}
           {noticeError && <Alert sx={{ mt: 2 }} severity="error">{noticeError}</Alert>}
         </DialogContent>
         <DialogActions>
           {noticeError && openedNotice && <Button onClick={() => void openNotice(openedNotice)}>重试</Button>}
           <Button disabled={saving} onClick={() => setOpenedNotice(null)}>关闭</Button>
         </DialogActions>
       </Dialog>
      <Dialog open={!!review} onClose={() => !saving && setReview(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{review?.decision === 'approved' ? '同意转交' : '拒绝转交'}</DialogTitle>
        <DialogContent dividers>
          <Typography sx={{ mb: 2 }}>{review?.transfer.assetName}：{review?.transfer.fromName} → {review?.transfer.toName}</Typography>
          <TextField fullWidth multiline minRows={2} inputProps={{ maxLength: 500 }} disabled={saving}
            label={review?.decision === 'approved' ? '审批备注（选填）' : '拒绝原因（必填）'}
            value={note} onChange={(event) => setNote(event.target.value)} />
          {error && <Alert sx={{ mt: 2 }} severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={() => setReview(null)}>取消</Button>
          <Button variant="contained" disabled={!review || saving || (review.decision === 'rejected' && !note.trim())}
            onClick={() => review && submit(`/asset-transfers/${review.transfer.id}/decision`, { decision: review.decision, note })}>确认</Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
