import type { Request } from 'express';
import { AuditLogService } from '../services/audit-log.service.js';

export function auditRequest(audit: AuditLogService, req: Request, action: string, resource: string, detail: string) {
  audit.create({
    userId: req.user?.userId || '',
    username: req.user?.username || '',
    action,
    resource,
    detail,
    ip: req.clientIp || req.ip || req.socket.remoteAddress || 'unknown',
  });
}
