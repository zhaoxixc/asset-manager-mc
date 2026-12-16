import { Router, Request, Response, NextFunction } from 'express';
import { Database } from '../database/index.js';
import { authMiddleware } from '../middleware/auth.js';
import { AssetTransferService, TransferActor, TransferError } from '../services/asset-transfer.service.js';
import { error, success } from '../utils/response.js';
import { httpOrigin } from '../utils/http-origin.js';

export function createAssetTransferRouter(db: Database) {
  const router = Router();
  const service = new AssetTransferService(db);
  router.use(authMiddleware);

  const handler = (action: (req: Request, actor: TransferActor) => unknown, status = 200) =>
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = service.actor(req.user!.userId, req.clientIp || req.ip || 'unknown',
          httpOrigin(`${req.protocol}://${req.get('host') || ''}`));
        res.status(status).json(success(action(req, actor)));
      } catch (err) {
        if (err instanceof TransferError) {
          res.status(err.status).json(error(err.status * 100, err.message));
        } else {
          next(err);
        }
      }
    };

  const listOptions = (req: Request) => ({
    page: Math.max(1, parseInt(String(req.query.page), 10) || 1),
    pageSize: Math.max(1, Math.min(100, parseInt(String(req.query.pageSize), 10) || 20)),
    sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : '',
    sortOrder: req.query.sortOrder === 'asc' ? 'ASC' as const : 'DESC' as const,
  });
  router.get('/', handler((req, actor) => {
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword.trim() : '';
    if (keyword.length > 200) throw new TransferError(400, '搜索关键词不能超过 200 字');
    const transferId = typeof req.query.transferId === 'string' ? req.query.transferId : '';
    return service.list(actor, listOptions(req), keyword, transferId);
  }));
  router.get('/notifications/count', handler((_req, actor) => ({ unread: service.unread(actor) })));
  router.get('/notifications', handler((req, actor) => service.notifications(actor, listOptions(req),
    typeof req.query.readState === 'string' ? req.query.readState : '')));
  router.post('/notifications/read', handler((_req, actor) => service.markRead(actor)));
  router.post('/notifications/:id/read', handler((req, actor) => service.openNotification(actor, String(req.params.id))));
  router.delete('/notifications/:id', handler((req, actor) => service.deleteNotification(actor, String(req.params.id))));

  router.post('/', handler((req, actor) => {
    const { assetId, recipientId, direct, note } = req.body || {};
    if (typeof assetId !== 'string' || !assetId || typeof recipientId !== 'string' || !recipientId ||
        (note !== undefined && (typeof note !== 'string' || note.trim().length > 500))) {
      throw new TransferError(400, '请选择资产和接收人，备注不能超过 500 字');
    }
    return service.submit(actor, assetId, recipientId, note?.trim() || '', direct === true);
  }, 201));

  router.post('/:id/decision', handler((req, actor) => {
    const { decision, note } = req.body || {};
    if ((decision !== 'approved' && decision !== 'rejected') ||
        (note !== undefined && (typeof note !== 'string' || note.trim().length > 500)) ||
        (decision === 'rejected' && !note?.trim())) {
      throw new TransferError(400, '请选择审批结果，拒绝时需填写原因（最多 500 字）');
    }
    return service.decide(actor, String(req.params.id), decision, note?.trim() || '');
  }));

  router.post('/:id/retry-mail', handler((req, actor) => service.retryMail(actor, String(req.params.id))));
  router.delete('/:id', handler((req, actor) => service.deleteTransfer(actor, String(req.params.id))));
  const dispatch = () => void service.sendPendingMail().catch((err) => console.error('[Transfer mail]', err));
  dispatch();
  setInterval(dispatch, 15_000).unref();
  return router;
}
