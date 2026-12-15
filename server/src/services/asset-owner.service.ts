import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import { Database } from '../database/index.js';
import { recordAssetChange } from '../utils/asset-change-log.js';
import { AuditLogService } from './audit-log.service.js';

export class AssetOwnerService {
  constructor(private db: Database, private audit: AuditLogService) {}

  preview(userName: string, username: string) {
    const assets = this.db.all(`SELECT id, asset_code AS assetCode, name, department, location FROM assets
      WHERE TRIM("user") = ? AND COALESCE(owner_username, '') = '' ORDER BY asset_code, id`, [userName]);
    const revision = createHash('sha256').update(JSON.stringify([username, userName, assets])).digest('hex');
    return { userName, username, assets, revision };
  }

  associate(preview: ReturnType<AssetOwnerService['preview']>, actor: { userId: string; username: string; ip: string }, setCnName = false) {
    const { userName, username, assets } = preview;
    const updatedAssets = assets.length;
    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
    this.db.transaction(() => {
      if (updatedAssets) {
        this.db.run(`UPDATE assets SET owner_username = ?, updated_at = ?
          WHERE TRIM("user") = ? AND COALESCE(owner_username, '') = ''`, [username, now, userName]);
        for (const asset of assets) {
          recordAssetChange(this.db, asset.assetCode, asset.name, '使用人关联', `使用人「${userName}」关联账号 ${username}`, actor.username);
        }
      }
      if (setCnName) {
        this.db.run('UPDATE users SET cn_name = ?, updated_at = ? WHERE username = ?', [userName, now, username]);
      }
      this.audit.create({
        ...actor, action: '使用人关联', resource: 'dashboard',
        detail: `使用人「${userName}」关联到用户 ${username}，更新资产 ${updatedAssets} 台${setCnName ? `，并写入中文姓名「${userName}」` : ''}`,
      });
    });
    return { updatedAssets, cnNameSet: setCnName };
  }
}
