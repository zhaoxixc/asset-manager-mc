import { Database } from '../database/index.js';
import { AuditLogService } from './audit-log.service.js';
import { readFileSync, unlinkSync } from 'fs';

export class BackupService {
  private db: Database;
  private auditLogService: AuditLogService;
  constructor(db: Database, auditLogService: AuditLogService) { this.db = db; this.auditLogService = auditLogService; }

  /** 导出数据库备份 */
  exportBackup(userId: string, username: string, ip: string): Buffer {
    this.auditLogService.create({ userId, username, action: '导出备份', resource: 'backup', detail: '导出数据库备份', ip });
    this.db.saveToFile();
    return Buffer.from(this.db.getDb().export());
  }

  /** 从备份文件恢复数据库 */
  async restoreBackup(tempFilePath: string, userId: string, username: string, ip: string): Promise<{ success: boolean; message: string }> {
    const fail = (message: string) => {
      this.auditLogService.create({ userId, username, action: '恢复备份失败', resource: 'backup', detail: message, ip });
      return { success: false, message };
    };
    try {
      // 1. 读取备份文件
      const backupBuffer = readFileSync(tempFilePath);

      // 2. 验证备份文件是否为有效的SQLite数据库
      const SQL = await (await import('sql.js')).default();
      let testDb: InstanceType<typeof SQL.Database> | null = null;
      try {
        testDb = new SQL.Database(backupBuffer);
        const tables = testDb.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='users'");
        if (!tables.length) {
          testDb.close();
          return fail('备份文件无效：缺少必要的数据表');
        }
        testDb.close();
      } catch {
        if (testDb) testDb.close();
        return fail('备份文件不是有效的数据库文件');
      }

      // 恢复业务数据时按日志 ID 合并历史，避免回滚到旧备份时丢失日志。
      const oldAudit = this.db.all('SELECT id, user_id, username, action, resource, detail, ip, created_at FROM audit_logs ORDER BY rowid');
      const oldChanges = this.db.all('SELECT id, asset_code, asset_name, action, detail, operator_username, created_at FROM change_logs ORDER BY rowid');
      this.db.saveToFile();
      await this.db.reinitializeFromBuffer(backupBuffer, () => {
        this.db.transaction(() => {
          for (const row of oldAudit) {
            this.db.run(`INSERT OR IGNORE INTO audit_logs (id, user_id, username, action, resource, detail, ip, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [row.id, row.user_id, row.username, row.action, row.resource, row.detail, row.ip, row.created_at]);
          }
          for (const row of oldChanges) {
            this.db.run(`INSERT OR IGNORE INTO change_logs (id, asset_code, asset_name, action, detail, operator_username, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`, [row.id, row.asset_code, row.asset_name, row.action, row.detail, row.operator_username, row.created_at]);
          }
          this.auditLogService.create({ userId, username, action: '恢复备份', resource: 'backup', detail: '从备份恢复数据库，已合并原有审计和资产变动记录', ip });
        });
      });
      return { success: true, message: '数据恢复成功' };
    } catch (err) {
      return fail(`恢复失败：${(err as Error).message}`);
    } finally {
      try { unlinkSync(tempFilePath); } catch { /* 忽略 */ }
    }
  }
}
