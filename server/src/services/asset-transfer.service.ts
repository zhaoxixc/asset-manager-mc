import { v4 as uuidv4 } from 'uuid';
import { Database } from '../database/index.js';
import { toCamelCase } from '../utils/mapper.js';
import { AuditLogService } from './audit-log.service.js';
import { MailService } from './mail.service.js';
import { recordAssetChange } from '../utils/asset-change-log.js';
import { config } from '../config/index.js';
import { httpOrigin } from '../utils/http-origin.js';

type Row = Record<string, unknown>;
type Decision = 'approved' | 'rejected' | 'cancelled';
export type TransferActor = { id: string; username: string; role: string; ip: string; siteOrigin?: string };
type ListOptions = { page: number; pageSize: number; sortBy: string; sortOrder: 'ASC' | 'DESC' };

export class TransferError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const ACTIVE = "status = 'active' AND ldap_out_of_scope = 0";
const NOW = "datetime('now', 'localtime')";
const noticeSort = new Map([
  ['title', 'title COLLATE NOCASE'], ['message', 'message COLLATE NOCASE'],
  ['createdAt', 'created_at'], ['readAt', '(read_at IS NOT NULL)'],
]);

function pagination(total: number, options: ListOptions) {
  const page = Math.min(options.page, Math.max(1, Math.ceil(total / options.pageSize)));
  return { page, offset: (page - 1) * options.pageSize };
}
const escapeHtml = (text: string) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

function transferMail(job: Row) {
  const subjectSuffix = job.asset_code
    ? `｜${[job.asset_type, job.asset_name].filter(Boolean).join(' · ')}（${job.asset_code}）`
    : '';
  const subject = `【资产管理系统】${job.title}${subjectSuffix}`.replace(/\s+/g, ' ').trim();
  const approved = job.transfer_status === 'approved';
  const introduction = approved
    ? `资产「${job.asset_name}」已由「${job.from_name}」转交给「${job.to_name}」。`
    : job.asset_code
      ? `资产「${job.asset_name}」的转交未完成，使用人未因本次申请变更。`
      : String(job.message);
  const fields = [[approved ? '转交时间' : '处理时间', job.decided_at || job.created_at]];
  if (job.asset_code) {
    fields.push(
      ['资产类型', job.asset_type],
      ['资产名称', job.asset_name],
      ['资产编号', job.asset_code],
      ['原使用人', job.from_name],
      [approved ? '新使用人' : '拟接收人', job.to_name],
    );
    if (job.decision_note) fields.push([approved ? '审批备注' : '处理说明', job.decision_note]);
  }
  const tableRow = (label: string, valueHtml: string) => `
    <tr>
      <th scope="row" style="width:84px;padding:8px 10px;border:1px solid #dbe2ea;background:#f5f7fa;text-align:left;font-weight:600">${label}</th>
      <td style="padding:8px 10px;border:1px solid #dbe2ea;overflow-wrap:anywhere;word-break:break-word">${valueHtml}</td>
    </tr>`;
  const rows = fields.map(([label, value]) =>
    tableRow(String(label), escapeHtml(String(value || '未记录')).replace(/\r\n?|\n/g, '<br>')));
  const origin = httpOrigin(config.assetQrBaseUrl) || httpOrigin(String(job.site_origin || ''));
  const assetUrl = origin && job.asset_id ? `${origin}/asset/${encodeURIComponent(String(job.asset_id))}` : '';
  if (assetUrl) {
    rows.push(tableRow('系统查看', `<a href="${escapeHtml(assetUrl)}" style="color:#1a73e8">登录系统查看资产</a>`));
  }
  const html = `
    <div style="max-width:620px;margin:0 auto;padding:16px;font:14px/1.6 Arial,sans-serif;color:#1f2937">
      <h2 style="margin:0 0 10px;font-size:20px">${escapeHtml(String(job.title))}</h2>
      <p style="margin:0 0 14px">${escapeHtml(introduction)}</p>
      <table style="width:100%;border-collapse:collapse;table-layout:fixed">${rows.join('')}</table>
      <p style="margin:14px 0 0;color:#5f6b7a;font-size:12px">此邮件由资产管理系统自动发送。</p>
    </div>`;
  return { subject, html };
}

export class AssetTransferService {
  private audit: AuditLogService;
  private mail: MailService;
  private sending = false;

  constructor(private db: Database) {
    this.audit = new AuditLogService(db);
    this.mail = new MailService(db);
  }

  actor(id: string, ip: string, siteOrigin?: string): TransferActor {
    const row = this.db.get(`SELECT username, role FROM users WHERE id = ? AND ${ACTIVE}`, [id]);
    if (!row) throw new TransferError(403, '账号未启用');
    return { id, username: String(row.username), role: String(row.role), ip, siteOrigin };
  }

  list(actor: TransferActor, options: ListOptions, keyword: string, transferId: string) {
    const requesterUsername = `COALESCE(NULLIF(t.requester_username, ''),
      CASE WHEN t.requester_id = t.from_user_id THEN t.from_username END, u.username, '')`;
    const requesterName = `COALESCE(NULLIF(t.requester_name, ''),
      CASE WHEN t.requester_id = t.from_user_id THEN NULLIF(t.from_name, '') END,
      NULLIF(u.cn_name, ''), NULLIF(u.real_name, ''), '')`;
    const conditions = ['t.deleted_at IS NULL'];
    const args: unknown[] = [];
    if (actor.role !== 'super_admin') {
      conditions.push("(t.from_user_id = ? OR (t.to_user_id = ? AND t.status = 'approved'))");
      args.push(actor.id, actor.id);
    }
    if (transferId) {
      conditions.push('t.id = ?');
      args.push(transferId);
    }
    if (keyword) {
      const fields = ['t.asset_code', requesterUsername, requesterName, 't.from_name', 't.from_username', 't.to_name', 't.to_username'];
      conditions.push(`(${fields.map((field) => `INSTR(LOWER(${field}), LOWER(?)) > 0`).join(' OR ')})`);
      args.push(...fields.map(() => keyword));
    }
    const from = `FROM asset_transfers t LEFT JOIN users u ON u.id = t.requester_id
      WHERE ${conditions.join(' AND ')}`;
    const total = Number(this.db.get(`SELECT COUNT(*) AS count ${from}`, args)?.count ?? 0);
    const { page, offset } = pagination(total, options);
    const sort = new Map([
      ['asset', 't.asset_name COLLATE NOCASE'],
      ['requester', `COALESCE(NULLIF(${requesterName}, ''), ${requesterUsername}) COLLATE NOCASE`],
      ['from', 't.from_name COLLATE NOCASE'], ['to', 't.to_name COLLATE NOCASE'],
      ['status', "CASE t.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END"],
      ['createdAt', 't.created_at'], ['decidedAt', 't.decided_at'], ['note', 't.note COLLATE NOCASE'],
    ]).get(options.sortBy);
    const orderBy = sort ? `${sort} ${options.sortOrder}` : "(t.status = 'pending') DESC, t.created_at DESC";
    const items = this.db.all(`SELECT t.*,
       ${requesterUsername} AS display_requester_username, ${requesterName} AS display_requester_name
       ${from}
       ORDER BY ${orderBy}, t.rowid DESC LIMIT ? OFFSET ?`, [...args, options.pageSize, offset]);
    if (!items.length) return { items: [], total, page };

    const mailByTransfer = new Map<unknown, Row[]>();
    const mail = this.db.all(`SELECT id, transfer_id, user_id, email_status, email_error FROM transfer_notifications
      WHERE transfer_id IN (${items.map(() => '?').join(',')}) AND email_status IN ('pending', 'sent', 'failed')
      ORDER BY rowid`, items.map(({ id }) => id));
    for (const row of mail) {
      const jobs = mailByTransfer.get(row.transfer_id) ?? [];
      jobs.push(row);
      mailByTransfer.set(row.transfer_id, jobs);
    }

    return {
      items: items.map((item) => {
        const jobs = mailByTransfer.get(item.id) ?? [];
        const result = {
          ...toCamelCase(item),
          mailPending: Number(jobs.some((job) => job.email_status === 'pending')),
          mailFailed: Number(jobs.some((job) => job.email_status === 'failed')),
        };
        if (actor.role !== 'super_admin') return result;
        return {
          ...result,
          mailRecipients: jobs.map((job) => {
            const originalOwner = job.user_id === item.from_user_id;
            return {
              id: job.id,
              name: originalOwner ? item.from_name : item.to_name,
              username: originalOwner ? item.from_username : item.to_username,
              status: job.email_status,
              error: job.email_error,
            };
          }),
        };
      }),
      total, page,
    };
  }

  private notify(transferId: unknown, userId: unknown, title: string, message: string, email = false) {
    this.db.run(`INSERT INTO transfer_notifications (id, transfer_id, user_id, title, message, email_status)
      VALUES (?, ?, ?, ?, ?, ?)`, [uuidv4(), transferId, userId, title, message, email ? 'pending' : 'none']);
  }

  private record(actor: TransferActor, transfer: Row, action: string, detail: string) {
    this.audit.create({ userId: actor.id, username: actor.username, action, resource: 'asset-transfers', detail: `${transfer.asset_code}：${detail}`, ip: actor.ip });
  }

  private transferSource(actor: TransferActor, assetId: string, direct: boolean) {
    if (direct && actor.role !== 'super_admin') throw new TransferError(403, '只有超级管理员可以直接转交');
    const asset = this.db.get('SELECT * FROM assets WHERE id = ?', [assetId]);
    if (!asset) throw new TransferError(404, '资产不存在');
    if (!direct && asset.owner_username !== actor.username) throw new TransferError(403, '只能申请转交自己名下已关联账号的资产');
    const from = this.db.get('SELECT id, username FROM users WHERE username = ?', [asset.owner_username]);
    if (!from) throw new TransferError(409, '请先将当前使用人关联到有效的系统账号');
    return { asset, from };
  }

  private pendingTransfer(assetId: string, direct: boolean) {
    const pending = this.db.get("SELECT * FROM asset_transfers WHERE asset_id = ? AND status = 'pending'", [assetId]);
    if (pending && !direct) throw new TransferError(409, '该资产已有一条待审批的转交申请');
    return pending;
  }

  /** 由修改资产归属的事务调用，随归属变更一起提交。 */
  cancelPendingForOwnershipChange(actor: TransferActor, assetId: string) {
    const pending = this.pendingTransfer(assetId, true);
    if (pending) this.finish(actor, pending, 'cancelled', '超级管理员更正了资产归属账号');
  }

  transferForm(actor: TransferActor, assetId: string) {
    const direct = actor.role === 'super_admin';
    const { asset, from } = this.transferSource(actor, assetId, direct);
    return {
      direct,
      asset: {
        id: asset.id, assetCode: asset.asset_code, name: asset.name, serialNumber: asset.serial_number,
        user: asset.user, linkedOwnerUsername: from.username,
        transferPending: !!this.pendingTransfer(assetId, direct),
      },
    };
  }

  submit(actor: TransferActor, assetId: string, recipientId: string, note: string, direct: boolean) {
    const { asset, from } = this.transferSource(actor, assetId, direct);
    const to = this.db.get(`SELECT id, username, real_name, cn_name FROM users WHERE id = ? AND ${ACTIVE}`, [recipientId]);
    if (!to) throw new TransferError(400, '请选择已启用的接收人');
    if (from.id === to.id) throw new TransferError(400, '接收人不能是当前使用人');
    const pending = this.pendingTransfer(assetId, direct);
    const id = uuidv4();
    const requester = this.db.get('SELECT cn_name, real_name FROM users WHERE id = ?', [actor.id]);
    this.db.transaction(() => {
      if (pending) this.finish(actor, pending, 'cancelled', '超级管理员已直接转交该资产');
      this.db.run(`INSERT INTO asset_transfers (id, asset_id, asset_code, asset_name, asset_type, from_user_id, from_username, from_name,
        to_user_id, to_username, to_name, requester_id, requester_username, requester_name, kind, status, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [id, asset.id, asset.asset_code, asset.name, asset.type || '', from.id, from.username, asset.user || from.username,
        to.id, to.username, to.cn_name || to.real_name || to.username, actor.id, actor.username,
        requester?.cn_name || requester?.real_name || actor.username, direct ? 'direct' : 'request', note]);
      const transfer = this.db.get('SELECT * FROM asset_transfers WHERE id = ?', [id])!;
      if (direct) {
        this.finish(actor, transfer, 'approved', '');
      } else {
        const detail = `${transfer.from_name} 申请将 ${transfer.asset_name}（${transfer.asset_code}）转交给 ${transfer.to_name}。`;
        for (const manager of this.db.all(`SELECT id FROM users WHERE role = 'super_admin' AND ${ACTIVE}`)) {
          this.notify(id, manager.id, '资产转交待审批', detail);
        }
        this.record(actor, transfer, '申请转交资产', detail);
      }
    });
    return toCamelCase(this.db.get('SELECT * FROM asset_transfers WHERE id = ?', [id]));
  }

  decide(actor: TransferActor, id: string, decision: 'approved' | 'rejected', note: string) {
    if (actor.role !== 'super_admin') throw new TransferError(403, '只有超级管理员可以审批');
    const transfer = this.db.get('SELECT * FROM asset_transfers WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!transfer) throw new TransferError(404, '转交申请不存在');
    if (transfer.status !== 'pending') throw new TransferError(409, '该申请已处理');
    const asset = this.db.get('SELECT u.id AS owner_id FROM assets a LEFT JOIN users u ON u.username = a.owner_username WHERE a.id = ?', [transfer.asset_id]);
    const stale = decision === 'approved' && asset?.owner_id !== transfer.from_user_id;
    this.db.transaction(() => this.finish(actor, transfer, stale ? 'cancelled' : decision, stale ? '资产已删除或当前使用人已变更' : note));
    return toCamelCase(this.db.get('SELECT * FROM asset_transfers WHERE id = ?', [id]));
  }

  private finish(actor: TransferActor, transfer: Row, decision: Decision, note: string) {
    const title = decision === 'approved' ? '资产转交已完成' : decision === 'rejected' ? '资产转交未获批准' : '资产转交申请已失效';
    if (decision === 'approved') {
      const recipient = this.db.get(`SELECT username, cn_name, real_name FROM users WHERE id = ? AND ${ACTIVE}`, [transfer.to_user_id]);
      if (!recipient) throw new TransferError(409, '接收人已停用或不存在，请拒绝该申请后重新提交');
      const name = recipient.cn_name || recipient.real_name || recipient.username;
      this.db.run(`UPDATE assets SET "user" = ?, owner_username = ?, updated_at = ${NOW} WHERE id = ?`,
        [name, recipient.username, transfer.asset_id]);
      this.db.run('UPDATE asset_transfers SET to_name = ? WHERE id = ?', [name, transfer.id]);
      recordAssetChange(this.db, transfer.asset_code, transfer.asset_name, '使用人转交', `${transfer.from_name} → ${name}`, actor.username);
      transfer.to_name = name;
    }
    const message = `${transfer.asset_name}（${transfer.asset_code}）：${transfer.from_name} → ${transfer.to_name}${note ? `。${note}` : ''}`;
    this.db.run(`UPDATE asset_transfers SET status = ?, reviewer_id = ?, decision_note = ?, decided_at = ${NOW},
      site_origin = ? WHERE id = ?`, [decision, actor.id, note, actor.siteOrigin || '', transfer.id]);
    this.notify(transfer.id, transfer.from_user_id, title, message, true);
    if (decision === 'approved') this.notify(transfer.id, transfer.to_user_id, title, message, true);
    this.record(actor, transfer, decision === 'approved' && transfer.kind === 'direct' ? '直接转交资产' : title, message);
  }

  notifications(actor: TransferActor, options: ListOptions, readState: string) {
    const filter = readState === 'read' ? ' AND read_at IS NOT NULL' : readState === 'unread' ? ' AND read_at IS NULL' : '';
    const from = `FROM transfer_notifications WHERE user_id = ? AND deleted_at IS NULL${filter}`;
    const total = Number(this.db.get(`SELECT COUNT(*) AS count ${from}`, [actor.id])?.count ?? 0);
    const { page, offset } = pagination(total, options);
    const orderBy = noticeSort.get(options.sortBy) ?? 'created_at';
    return {
      unread: this.unread(actor),
      total, page,
      items: this.db.all(`SELECT id, transfer_id, title, message, created_at, read_at ${from}
        ORDER BY ${orderBy} ${options.sortOrder}, rowid DESC LIMIT ? OFFSET ?`, [actor.id, options.pageSize, offset]).map(toCamelCase),
    };
  }

  unread(actor: TransferActor) {
    return this.db.get('SELECT COUNT(*) AS count FROM transfer_notifications WHERE user_id = ? AND read_at IS NULL AND deleted_at IS NULL', [actor.id])?.count || 0;
  }

  markRead(actor: TransferActor) {
    this.db.run(`UPDATE transfer_notifications SET read_at = ${NOW} WHERE user_id = ? AND read_at IS NULL AND deleted_at IS NULL`, [actor.id]);
    this.db.scheduleSave();
    return { unread: this.unread(actor) };
  }

  openNotification(actor: TransferActor, id: string) {
    const notice = this.db.get(`SELECT n.id, n.transfer_id, n.title, n.message, n.created_at, n.read_at,
      t.asset_code, t.asset_name, t.status AS transfer_status, t.deleted_at AS transfer_deleted_at
      FROM transfer_notifications n LEFT JOIN asset_transfers t ON t.id = n.transfer_id
      WHERE n.id = ? AND n.user_id = ? AND n.deleted_at IS NULL`, [id, actor.id]);
    if (!notice) throw new TransferError(404, '通知不存在');
    if (!notice.read_at) {
      this.db.run(`UPDATE transfer_notifications SET read_at = ${NOW} WHERE id = ? AND user_id = ? AND read_at IS NULL`, [id, actor.id]);
      this.db.scheduleSave();
      notice.read_at = this.db.get('SELECT read_at FROM transfer_notifications WHERE id = ? AND user_id = ?', [id, actor.id])?.read_at;
    }
    return { notice: toCamelCase(notice), unread: this.unread(actor) };
  }

  deleteNotification(actor: TransferActor, id: string) {
    if (actor.role !== 'super_admin') throw new TransferError(403, '只有超级管理员可以删除通知');
    const notice = this.db.get('SELECT title, transfer_id FROM transfer_notifications WHERE id = ? AND user_id = ? AND deleted_at IS NULL', [id, actor.id]);
    if (!notice) throw new TransferError(404, '通知不存在');
    this.db.transaction(() => {
      this.db.run(`UPDATE transfer_notifications SET deleted_at = ${NOW} WHERE id = ?`, [id]);
      this.audit.create({ userId: actor.id, username: actor.username, action: '删除站内消息', resource: 'asset-transfers',
        detail: `${notice.title}（消息 ${id}，转交 ${notice.transfer_id}）`, ip: actor.ip });
    });
    return { unread: this.unread(actor) };
  }

  deleteTransfer(actor: TransferActor, id: string) {
    if (actor.role !== 'super_admin') throw new TransferError(403, '只有超级管理员可以删除转交记录');
    const transfer = this.db.get('SELECT * FROM asset_transfers WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!transfer) throw new TransferError(404, '转交记录不存在');
    this.db.transaction(() => {
      if (transfer.status === 'pending') this.finish(actor, transfer, 'cancelled', '超级管理员删除了待审批的转交申请');
      this.db.run(`UPDATE asset_transfers SET deleted_at = ${NOW} WHERE id = ?`, [id]);
      this.record(actor, transfer, '删除转交记录', `${transfer.asset_name}（转交 ${id}，删除前状态：${transfer.status}）`);
    });
    return { deleted: true };
  }

  retryMail(actor: TransferActor, transferId: string) {
    if (actor.role !== 'super_admin') throw new TransferError(403, '只有超级管理员可以重试邮件');
    const transfer = this.db.get('SELECT * FROM asset_transfers WHERE id = ? AND deleted_at IS NULL', [transferId]);
    const count = this.db.get("SELECT COUNT(*) AS count FROM transfer_notifications WHERE transfer_id = ? AND email_status = 'failed'", [transferId]);
    if (!transfer || !count?.count) return;
    this.db.transaction(() => {
      if (actor.siteOrigin) this.db.run('UPDATE asset_transfers SET site_origin = ? WHERE id = ?', [actor.siteOrigin, transferId]);
      this.db.run(`UPDATE transfer_notifications SET email_status = 'pending', email_attempts = 0, email_next_at = ${NOW}, email_error = ''
        WHERE transfer_id = ? AND email_status = 'failed'`, [transferId]);
      this.record(actor, transfer, '重试转交邮件', `将 ${count.count} 封失败邮件重新排队`);
    });
  }

  async sendPendingMail() {
    if (this.sending) return;
    this.sending = true;
    try {
      const jobs = this.db.all(`SELECT n.id, n.title, n.message, n.created_at, n.email_attempts, n.transfer_id, u.email, u.username,
        t.asset_code, t.asset_name, t.site_origin, a.id AS asset_id, COALESCE(NULLIF(t.asset_type, ''), a.type) AS asset_type,
        t.from_name, t.to_name, t.decided_at, t.decision_note, t.status AS transfer_status
        FROM transfer_notifications n LEFT JOIN users u ON u.id = n.user_id LEFT JOIN asset_transfers t ON t.id = n.transfer_id
        LEFT JOIN assets a ON a.id = t.asset_id
        WHERE n.email_status = 'pending' AND n.email_next_at <= ${NOW} ORDER BY n.email_next_at LIMIT 10`);
      if (jobs.length) this.db.saveToFile();
      for (const job of jobs) {
        const address = String(job.email || '').trim();
        const validAddress = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(address);
        const attempts = Number(job.email_attempts) + 1;
        let sent = false;
        try {
          if (!validAddress) throw new Error('用户未配置有效邮箱');
          const { subject, html } = transferMail(job);
          await this.mail.send(address, subject, html);
          sent = true;
        } catch { /* 发送失败后在数据库中安排重试 */ }
        const failure = validAddress ? 'SMTP 发送失败' : '用户未配置有效邮箱';
        this.db.transaction(() => {
          if (sent) {
            this.db.run("UPDATE transfer_notifications SET email_status = 'sent', email_error = '' WHERE id = ?", [job.id]);
          } else {
            this.db.run(`UPDATE transfer_notifications SET email_attempts = ?, email_status = ?, email_error = ?,
              email_next_at = datetime('now', 'localtime', ?) WHERE id = ?`,
            [attempts, attempts >= 6 ? 'failed' : 'pending', failure, `+${2 ** attempts} minutes`, job.id]);
          }
          this.audit.create({ userId: '', username: '系统', ip: '', resource: 'asset-transfers',
            action: sent ? '转交邮件已发送' : '转交邮件发送失败',
            detail: `${job.asset_code || job.transfer_id} / ${job.title} / 收件账号：${job.username || '已删除'} / 第 ${attempts} 次${sent ? '' : `：${failure}${attempts >= 6 ? '，需手动重试' : '，已安排重试'}`}` });
        });
      }
    } finally {
      this.sending = false;
    }
  }
}
