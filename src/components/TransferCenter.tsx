import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  InputAdornment, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import {
  Refresh as RefreshIcon, Search as SearchIcon, SwapHoriz as TransferIcon,
} from '@mui/icons-material';
import api from '../services/api';
import useAuthStore from '../store/useAuthStore';
import PaginationFooter from './PaginationFooter';

type TransferStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
type Review = 'approved' | 'rejected';
type MailRecipient = {
  id: string; name: string; username: string; status: 'pending' | 'sent' | 'failed'; error: string;
};
type Transfer = {
  id: string; assetCode: string; assetName: string; fromName: string; fromUsername: string;
  toName: string; toUsername: string; note: string; decisionNote: string; createdAt: string; decidedAt?: string;
  displayRequesterName: string; displayRequesterUsername: string;
  status: TransferStatus; kind: 'request' | 'direct'; mailFailed: number; mailRecipients?: MailRecipient[];
};
type Notice = { id: string; title: string; message: string; createdAt: string; readAt?: string };
type NoticeDetail = Notice & {
  assetName?: string; assetCode?: string; transferId?: string; transferStatus?: TransferStatus; transferDeletedAt?: string;
};
type ReadState = 'all' | 'read' | 'unread';
type DeleteTarget = { id: string; label: string; pending?: boolean };

const noticeColumns = [
  { key: 'title', label: '标题' }, { key: 'message', label: '消息内容' },
  { key: 'createdAt', label: '发送时间' }, { key: 'readAt', label: '阅读状态' },
];
const transferColumns = [
  { key: 'asset', label: '资产' }, { key: 'requester', label: '申请人' },
  { key: 'from', label: '原使用人' }, { key: 'to', label: '接收人' }, { key: 'status', label: '状态' },
  { key: 'createdAt', label: '申请时间' }, { key: 'decidedAt', label: '处理时间' }, { key: 'note', label: '备注' },
];

const statuses: Record<TransferStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }> = {
  pending: { label: '待审批', color: 'warning' },
  approved: { label: '已完成', color: 'success' },
  rejected: { label: '已拒绝', color: 'error' },
  cancelled: { label: '已失效', color: 'default' },
};

const mailStatuses = {
  pending: { label: '邮件待发送', color: 'text.secondary' },
  sent: { label: '邮件发送成功', color: 'success.main' },
  failed: { label: '邮件发送失败', color: 'error.main' },
} as const;

export default function TransferCenter({ messages = false, approvalId = '', onRead, onOpenApproval, onClearApproval }: {
  messages?: boolean;
  approvalId?: string;
  onRead?: (unread: number) => void;
  onOpenApproval?: (id: string) => void;
  onClearApproval?: () => void;
}) {
  const reviewer = useAuthStore((state) => state.currentUser?.role === 'super_admin');
  const [items, setItems] = useState<Transfer[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [sort, setSort] = useState<{ by: string; order: 'asc' | 'desc' }>({
    by: messages ? 'createdAt' : '', order: 'desc',
  });
  const [readState, setReadState] = useState<ReadState>('all');
  const [revision, setRevision] = useState(0);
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
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    api.get(messages ? '/asset-transfers/notifications' : '/asset-transfers', {
      params: {
        page: page + 1, pageSize, sortBy: sort.by, sortOrder: sort.order,
        ...(messages ? { readState } : { keyword, transferId: approvalId }),
      },
      signal,
    }).then(({ data }) => {
      if (signal.aborted) return;
      setTotal(data.data.total);
      setPage(data.data.page - 1);
      if (messages) {
        setNotices(data.data.items);
        setUnread(data.data.unread);
        onRead?.(data.data.unread);
      } else {
        setItems(data.data.items);
      }
    }).catch(() => {
      if (signal.aborted) return;
      setItems([]);
      setNotices([]);
      setTotal(0);
      setError('加载失败，请重试');
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [approvalId, messages, page, pageSize, keyword, sort, readState, revision, onRead]);

  const refresh = () => setRevision((value) => value + 1);

  async function submit(path: string, data?: object, remove = false) {
    setSaving(true);
    setError('');
    setInfo('');
    try {
      const res = remove ? await api.delete(path) : await api.post(path, data);
      if (remove) {
        setDeleteTarget(null);
        setInfo(messages ? '消息已删除。' : '转交记录已删除。');
      }
      if (review) {
        setInfo(res.data.data?.status === 'cancelled' ? '原归属已变更，申请已失效。' : '审批已保存。');
        setReview(null);
      }
      if (messages) {
        const unreadCount = res.data.data.unread;
        setUnread(unreadCount);
        onRead?.(unreadCount);
      }
      refresh();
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
      if (!notice.readAt) refresh();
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

  function confirmDelete(target: DeleteTarget) {
    setError('');
    setInfo('');
    setDeleteTarget(target);
  }

  const noticeApprovalId = reviewer && openedNotice?.transferStatus === 'pending' && !openedNotice.transferDeletedAt
    ? openedNotice.transferId : undefined;

  const tableHeader = (
    <TableHead><TableRow>
      {(messages ? noticeColumns : transferColumns).map(({ key, label }) => (
        <TableCell key={key} sortDirection={sort.by === key ? sort.order : false}>
          <TableSortLabel active={sort.by === key} direction={sort.by === key ? sort.order : 'asc'}
            onClick={() => {
              setError('');
              setSort({ by: key, order: sort.by === key && sort.order === 'asc' ? 'desc' : 'asc' });
              setPage(0);
            }}>{label}</TableSortLabel>
        </TableCell>
      ))}
      {reviewer && <TableCell>操作</TableCell>}
    </TableRow></TableHead>
  );

  return (
    <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          {!messages && <TransferIcon color="primary" />}
          <Typography variant="h6" component="h2" sx={{ fontWeight: 600 }}>
            {messages ? `站内消息（${unread} 条未读）` : reviewer ? '转交审批与记录' : '我的资产转交'}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button size="small" startIcon={<RefreshIcon />} onClick={() => { setError(''); refresh(); }} disabled={loading || saving}>刷新</Button>
          {messages && <Button onClick={() => submit('/asset-transfers/notifications/read')} disabled={!unread || loading || saving}>全部标为已读</Button>}
        </Box>
      </Box>
      {messages && (
        <ToggleButtonGroup exclusive size="small" value={readState} aria-label="阅读状态筛选" sx={{ mb: 2 }}
          onChange={(_, value: ReadState | null) => {
            if (!value) return;
            setError('');
            setReadState(value);
            setPage(0);
          }}>
          <ToggleButton value="all">全部</ToggleButton>
          <ToggleButton value="read">已读</ToggleButton>
          <ToggleButton value="unread">未读</ToggleButton>
        </ToggleButtonGroup>
      )}
      {approvalId && (
        <Alert severity="info" sx={{ mb: 2 }}
          action={<Button color="inherit" size="small" onClick={onClearApproval}>查看全部记录</Button>}>
          已定位到消息对应的转交申请。
        </Alert>
      )}
      {!messages && !approvalId && (
        <Box component="form"
          aria-label="转交记录搜索"
          onSubmit={(event) => {
            event.preventDefault();
            const search = searchInput.trim();
            setError('');
             if (page === 0 && search === keyword) refresh();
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
      {error && !review && !deleteTarget && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {info && <Alert severity="info" sx={{ mb: 2 }}>{info}</Alert>}
      {loading ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box> : messages ? (
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 2 }}>
          <Table size="small" aria-label="站内消息" sx={{ minWidth: 620, '& thead th': { bgcolor: 'grey.100', whiteSpace: 'nowrap' } }}>
            {tableHeader}
            <TableBody>{notices.map((notice) => (
              <TableRow key={notice.id} hover sx={{ bgcolor: notice.readAt ? undefined : 'action.hover' }}>
                <TableCell><Button size="small" disabled={saving} onClick={() => void openNotice(notice)}
                  sx={{ textAlign: 'left', fontWeight: notice.readAt ? 400 : 600 }}>{notice.title}</Button></TableCell>
                <TableCell sx={{ maxWidth: 360 }}><Typography variant="body2" noWrap title={notice.message}>{notice.message}</Typography></TableCell>
                <TableCell>{notice.createdAt}</TableCell>
                <TableCell><Chip size="small" color={notice.readAt ? 'default' : 'primary'} label={notice.readAt ? '已读' : '未读'} /></TableCell>
                {reviewer && <TableCell><Button size="small" color="error" disabled={saving}
                  onClick={() => confirmDelete({ id: notice.id, label: notice.title })}>删除</Button></TableCell>}
              </TableRow>
            ))}
            {!notices.length && <TableRow><TableCell colSpan={noticeColumns.length + Number(reviewer)} align="center">暂无消息</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      ) : items.length ? (
         <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 2 }}>
           <Table size="small" aria-label="资产转交记录" sx={{
             minWidth: reviewer ? 940 : 790,
             '& thead th': { bgcolor: 'grey.100', fontWeight: 600, whiteSpace: 'nowrap', py: 1.25 },
             '& tbody tr:last-child td': { borderBottom: 0 },
           }}>
             {tableHeader}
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
                 <TableCell>{item.createdAt}</TableCell>
                 <TableCell>{item.decidedAt || '—'}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere', maxWidth: 240 }}>{item.note || '—'}{item.decisionNote && <Typography display="block" variant="caption">{item.decisionNote}</Typography>}</TableCell>
                 {reviewer && <TableCell sx={{ minWidth: 180 }}>
                   {item.mailRecipients?.map((recipient) => {
                     const status = mailStatuses[recipient.status];
                     const retrying = recipient.status === 'pending' && recipient.error;
                     const name = recipient.name && recipient.username && recipient.name !== recipient.username
                       ? `${recipient.name}（${recipient.username}）` : recipient.name || recipient.username || '未知收件人';
                     return (
                       <Typography key={recipient.id} variant="caption" display="block"
                         color={retrying ? 'warning.main' : status.color} sx={{ overflowWrap: 'anywhere' }}>
                         {name}：{retrying ? '邮件发送失败，等待重试' : status.label}
                         {recipient.error && `（${recipient.error}）`}
                       </Typography>
                     );
                   })}
                   {item.status === 'pending' && <>
                    <Button size="small" onClick={() => openReview(item, 'approved')}>同意</Button>
                    <Button size="small" color="error" onClick={() => openReview(item, 'rejected')}>拒绝</Button>
                  </>}
                   {!!item.mailFailed && <Button size="small" color="warning" disabled={saving}
                     onClick={() => submit(`/asset-transfers/${item.id}/retry-mail`)}>重试失败邮件</Button>}
                   <Button size="small" color="error" disabled={saving} onClick={() => confirmDelete({
                     id: item.id, label: `${item.assetName}（${item.assetCode}）`, pending: item.status === 'pending',
                   })}>删除</Button>
                </TableCell>}
              </TableRow>
            ))}</TableBody>
          </Table>
        </TableContainer>
        ) : (
          <Box sx={{ py: { xs: 4, md: 5 }, px: 2, textAlign: 'center', color: 'text.secondary' }}>
            {keyword ? <SearchIcon color="disabled" sx={{ fontSize: 36 }} /> : <TransferIcon color="disabled" sx={{ fontSize: 36 }} />}
            <Typography sx={{ mt: 1, fontWeight: 600 }} color="text.primary">
               {approvalId ? '对应的转交记录已删除或不可查看' : keyword ? '没有符合搜索条件的转交记录' : '暂无转交记录'}
            </Typography>
            <Typography variant="body2" sx={{ mt: .5 }}>
               {approvalId ? '可返回查看全部记录。' : keyword ? '试试缩短关键词，或清空搜索查看全部记录。' : '有资产转交申请或处理结果后，会显示在这里。'}
            </Typography>
          </Box>
        )}
        {!loading && !approvalId && (
          <PaginationFooter count={total} page={page} rowsPerPage={pageSize}
            onPageChange={(value) => { setError(''); setPage(value); }}
            onRowsPerPageChange={(value) => { setError(''); setPageSize(value); setPage(0); }}
            onJumpError={setError} />
        )}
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
            {openedNotice?.transferDeletedAt && <Typography variant="body2" sx={{ mt: 1 }}>对应的转交记录已删除。</Typography>}
           {noticeError && <Alert sx={{ mt: 2 }} severity="error">{noticeError}</Alert>}
         </DialogContent>
         <DialogActions>
            {noticeError && openedNotice && <Button onClick={() => void openNotice(openedNotice)}>重试</Button>}
            {noticeApprovalId && (
              <Button variant="contained" disabled={saving} onClick={() => onOpenApproval?.(noticeApprovalId)}>前往审批</Button>
            )}
           <Button disabled={saving} onClick={() => setOpenedNotice(null)}>关闭</Button>
         </DialogActions>
        </Dialog>
       <Dialog open={!!deleteTarget} onClose={() => !saving && setDeleteTarget(null)} maxWidth="xs" fullWidth>
         <DialogTitle>{messages ? '删除站内消息' : '删除转交记录'}</DialogTitle>
         <DialogContent dividers>
           <Typography>确定删除「{deleteTarget?.label}」？</Typography>
           {deleteTarget?.pending && <Typography sx={{ mt: 1 }}>待审批申请将取消，申请人会收到通知。</Typography>}
           {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
         </DialogContent>
         <DialogActions>
           <Button disabled={saving} onClick={() => setDeleteTarget(null)}>取消</Button>
           <Button color="error" variant="contained" disabled={!deleteTarget || saving} onClick={() => deleteTarget && submit(
             `/asset-transfers/${messages ? 'notifications/' : ''}${deleteTarget.id}`, undefined, true,
           )}>确认删除</Button>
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
