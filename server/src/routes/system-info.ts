import { Router, Request, Response } from 'express';
import { Database } from '../database/index.js';
import { SystemInfoService } from '../services/system-info.service.js';
import { MailService } from '../services/mail.service.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { auditRequest } from '../utils/audit-request.js';
import { authMiddleware } from '../middleware/auth.js';
import { roleMiddleware } from '../middleware/role.js';
import { success, error } from '../utils/response.js';
import multer from 'multer';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const uploadDir = join(__dirname, '../../data/uploads');
      if (!existsSync(uploadDir)) mkdirSync(uploadDir, { recursive: true });
      cb(null, uploadDir);
    },
    filename: (_req, file, cb) => {
      const ext = file.originalname.split('.').pop() || 'png';
      cb(null, `company-logo.${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('只支持 PNG/JPEG/GIF/WebP 格式的图片'));
    }
  },
});

export function createSystemInfoRouter(db: Database): Router {
  const router = Router();
  const systemInfoService = new SystemInfoService(db);
  const audit = new AuditLogService(db);

  /** GET /api/system-info - 获取公司信息（公开，无需鉴权，仅企业名称与Logo） */
  router.get('/', (_req: Request, res: Response) => {
    res.json(success({
      company_name: systemInfoService.get('company_name') || '',
      company_logo: systemInfoService.get('company_logo') || '',
    }));
  });

  /** GET /api/system-info/config - 完整系统配置（仅超级管理员，SMTP密码不回显） */
  router.get('/config', authMiddleware, roleMiddleware(['super_admin']), (req: Request, res: Response) => {
    const info = systemInfoService.getAll() as Record<string, unknown>;
    delete info.smtp_pass;
    info.has_smtp_pass = !!systemInfoService.get('smtp_pass');
    res.json(success(info));
  });

  /** GET /api/system-info/logo-file - 获取企业Logo文件（公开，无需鉴权） */
  router.get('/logo-file', (_req: Request, res: Response) => {
    const ext = systemInfoService.get('company_logo_ext') || 'png';
    const uploadDir = join(__dirname, '../../data/uploads');
    const filePath = join(uploadDir, `company-logo.${ext}`);
    if (!existsSync(filePath)) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.sendFile(filePath);
  });

  // 以下路由需要认证
  router.use(authMiddleware);

  /** PUT /api/system-info - 更新系统信息（仅超级管理员） */
  router.put('/', roleMiddleware(['super_admin']), (req: Request, res: Response) => {
    const { companyName, auditLogCleanupEnabled, auditLogRetentionDays, smtpEnabled, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass, smtpFrom, smtpFromName } = req.body;
    const days = auditLogRetentionDays === undefined ? undefined : parseInt(String(auditLogRetentionDays), 10);
    if (days !== undefined && (!Number.isFinite(days) || days < 30 || days > 3650)) {
      res.status(400).json(error(40000, '保留天数必须在30-3650之间'));
      return;
    }
    const port = smtpPort === undefined ? undefined : parseInt(String(smtpPort), 10);
    if (port !== undefined && (!Number.isFinite(port) || port < 1 || port > 65535)) {
      res.status(400).json(error(40000, 'SMTP端口不合法'));
      return;
    }
    const smtpFields = [
      ['smtp_enabled', '启用状态', smtpEnabled === undefined ? undefined : String(String(smtpEnabled) === 'true')],
      ['smtp_host', '服务器', smtpHost === undefined ? undefined : String(smtpHost).trim()],
      ['smtp_port', '端口', port],
      ['smtp_secure', '加密设置', smtpSecure === undefined ? undefined : String(String(smtpSecure) === 'true')],
      ['smtp_user', '登录账号', smtpUser === undefined ? undefined : String(smtpUser).trim()],
      ['smtp_pass', '密码', smtpPass === undefined || String(smtpPass) === '' ? undefined : String(smtpPass)],
      ['smtp_from', '发件地址', smtpFrom === undefined ? undefined : String(smtpFrom).trim()],
      ['smtp_from_name', '发件人名称', smtpFromName === undefined ? undefined : String(smtpFromName).trim()],
    ] as const;
    const update = (key: string, value: unknown) => {
      if (value === undefined || String(value) === systemInfoService.get(key)) return false;
      systemInfoService.set(key, String(value));
      return true;
    };
    db.transaction(() => {
      const previousName = systemInfoService.get('company_name');
      if (update('company_name', companyName)) {
        auditRequest(audit, req, '修改企业名称', 'system-info', `${previousName || '未设置'} → ${String(companyName) || '未设置'}`);
      }
      const cleanupChanged = update('audit_log_cleanup_enabled', auditLogCleanupEnabled);
      const retentionChanged = update('audit_log_retention_days', days);
      if (cleanupChanged || retentionChanged) {
        auditRequest(audit, req, '修改审计保留设置', 'system-info',
          `自动清理：${systemInfoService.get('audit_log_cleanup_enabled') === 'true' ? '启用' : '禁用'}；保留 ${systemInfoService.get('audit_log_retention_days')} 天`);
      }
      const changed = smtpFields.filter(([key, , value]) => update(key, value)).map(([, label]) => label);
      if (changed.length) auditRequest(audit, req, '修改 SMTP 设置', 'system-info', `已更新：${changed.join('、')}`);
    });
    const info = systemInfoService.getAll() as Record<string, unknown>;
    delete info.smtp_pass;
    info.has_smtp_pass = !!systemInfoService.get('smtp_pass');
    res.json(success(info, '更新成功'));
  });

  /** POST /api/system-info/test-mail - 发送测试邮件（仅超级管理员） */
  router.post('/test-mail', roleMiddleware(['super_admin']), async (req: Request, res: Response) => {
    const to = String(req.body.to || '').trim();
    if (!to) {
      res.status(400).json(error(40000, '请填写测试收件邮箱'));
      return;
    }
    const mailService = new MailService(db);
    if (!mailService.isConfigured()) {
      auditRequest(audit, req, '测试邮件失败', 'system-info', 'SMTP 未配置或未启用');
      res.status(400).json(error(40000, 'SMTP未配置或未启用，请先填写并保存邮件服务器配置'));
      return;
    }
    try {
      await mailService.send(to, '【资产管理系统】测试邮件', '<p>这是一封测试邮件，收到即表示SMTP配置正确。</p>');
      auditRequest(audit, req, '发送测试邮件', 'system-info', 'SMTP 测试邮件已提交');
      res.json(success(null, '测试邮件发送成功'));
    } catch (err) {
      auditRequest(audit, req, '测试邮件失败', 'system-info', 'SMTP 发送失败');
      res.status(502).json(error(50200, `发送失败：${(err as Error).message}`));
    }
  });

  /** POST /api/system-info/logo - 上传企业Logo */
  router.post('/logo', roleMiddleware(['super_admin']), upload.single('logo'), (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json(error(40000, '请选择图片文件'));
      return;
    }
    const ext = req.file.originalname.split('.').pop() || 'png';
    const logoUrl = `/api/system-info/logo-file?v=${Date.now()}`;
    db.transaction(() => {
      systemInfoService.set('company_logo', logoUrl);
      systemInfoService.set('company_logo_ext', ext);
      auditRequest(audit, req, '更新企业 Logo', 'system-info', `已上传 Logo（${req.file!.size} 字节）`);
    });
    res.json(success({ url: logoUrl }, 'Logo上传成功'));
  });

  return router;
}
