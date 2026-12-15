import ldap from 'ldapjs';
import { config } from '../config/index.js';

export interface LdapDirectoryUser {
  uid: string;
  displayName: string;
  email: string;
  isBindAccount: boolean;
}

export class LdapService {
  private url: string;
  private bindDN: string;
  private bindPassword: string;
  /** 搜索基址列表：LDAP_SEARCH_BASE 支持 | 或 ; 分隔多个DN（DN本身含逗号，不能用逗号分隔） */
  private searchBases: string[];
  private searchFilter: string;
  private usernameAttribute: string;

  constructor() {
    this.url = config.ldap.url;
    this.bindDN = config.ldap.bindDN;
    this.bindPassword = config.ldap.bindPassword;
    this.searchBases = config.ldap.searchBase.split(/[|;]/).map((s) => s.trim()).filter(Boolean);
    this.searchFilter = config.ldap.searchFilter;
    this.usernameAttribute = /\(([\w.-]+)=\{username\}\)/.exec(this.searchFilter)?.[1] || 'uid';
  }

  private createClient(): ldap.Client {
    const client = ldap.createClient({ url: this.url, timeout: 5000, connectTimeout: 5000 });
    client.on('error', (err) => console.error('[LDAP] Client error:', err.message));
    return client;
  }

  private bindAdmin(client: ldap.Client): Promise<void> {
    return new Promise((resolve, reject) => {
      client.bind(this.bindDN, this.bindPassword, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** 在单个基址下搜索（sub范围，分页规避服务端条数限制） */
  private searchEntries(client: ldap.Client, base: string, filter: string): Promise<ldap.SearchEntry[]> {
    return new Promise((resolve, reject) => {
      const opts: ldap.SearchOptions = {
        filter,
        scope: 'sub',
        paged: { pageSize: 200 },
        attributes: [...new Set(['dn', 'displayName', 'cn', 'sn', 'uid', 'sAMAccountName', 'mail', 'email', this.usernameAttribute])],
      };
      client.search(base, opts, (err, res) => {
        if (err) { reject(err); return; }
        const entries: ldap.SearchEntry[] = [];
        res.on('searchEntry', (e) => entries.push(e));
        res.on('error', (e) => reject(e));
        res.on('searchReference', () => reject(new Error('LDAP search returned a referral')));
        res.on('end', (result) => {
          if (result?.status !== 0) {
            reject(new Error(`LDAP search ended with status ${result?.status}`));
            return;
          }
          resolve(entries);
        });
      });
    });
  }

  private getAttr(entry: ldap.SearchEntry, name: string): string {
    const attr = entry.attributes.find((a) => a.type.toLowerCase() === name.toLowerCase());
    return attr && attr.vals && attr.vals.length > 0 ? attr.vals[0] : '';
  }

  /**
   * 拉取所有配置基址下的完整名单；查询失败返回 null，和成功返回空名单区分。
   */
  async listUsers(): Promise<LdapDirectoryUser[] | null> {
    let client: ldap.Client | null = null;
    try {
      if (this.searchBases.length === 0) return null;
      client = this.createClient();
      await this.bindAdmin(client);
      const filter = this.searchFilter.replace('{username}', '*');
      const bindUid = /(?:^|,)uid=([^,]+)/i.exec(this.bindDN)?.[1]?.toLowerCase() || '';
      const seen = new Set<string>();
      const users: LdapDirectoryUser[] = [];
      for (const base of this.searchBases) {
        const entries = await this.searchEntries(client, base, filter);
        for (const entry of entries) {
          if (seen.has(entry.dn)) continue;
          seen.add(entry.dn);
          const uid = this.getAttr(entry, this.usernameAttribute) || this.getAttr(entry, 'uid') || this.getAttr(entry, 'sAMAccountName');
          if (!uid) continue;
          users.push({
            uid,
            displayName: this.getAttr(entry, 'displayName') || this.getAttr(entry, 'cn') || uid,
            email: this.getAttr(entry, 'mail') || this.getAttr(entry, 'email') || '',
            isBindAccount: uid.toLowerCase() === bindUid || String(entry.dn).toLowerCase() === this.bindDN.toLowerCase(),
          });
        }
      }
      return users;
    } catch (err) {
      console.error('[LDAP] listUsers failed:', (err as Error).message);
      return null;
    } finally {
      client?.destroy();
    }
  }

  /**
   * 验证LDAP用户登录
   * 依次在所有基址中搜索用户，找到后用用户DN+密码验证
   * @param username 用户名（uid或sAMAccountName）
   * @param password 密码
   * @returns 验证成功返回用户信息，失败返回null
   */
  async authenticate(username: string, password: string): Promise<{ dn: string; displayName: string; email: string } | null> {
    let client: ldap.Client | null = null;
    try {
      client = this.createClient();
      await this.bindAdmin(client);

      // 在所有基址中查找用户（找到即停）
      const filter = this.searchFilter.replace('{username}', username);
      let entry: ldap.SearchEntry | null = null;
      for (const base of this.searchBases) {
        const found = await this.searchEntries(client, base, filter);
        if (found.length > 0) { entry = found[0]; break; }
      }
      if (!entry) return null;

      const displayName = this.getAttr(entry, 'displayName') || this.getAttr(entry, 'cn') || username;
      const email = this.getAttr(entry, 'mail') || this.getAttr(entry, 'email') || '';

      // 用用户DN+密码验证
      const userBindOk = await new Promise<boolean>((resolve) => {
        client!.bind(entry!.dn, password, (err) => resolve(!err));
      });
      if (!userBindOk) {
        console.error('[LDAP] User bind failed (wrong password?)');
        return null;
      }
      return { dn: entry.dn, displayName, email };
    } catch (err) {
      console.error('[LDAP] Authentication error:', (err as Error).message);
      return null;
    } finally {
      client?.destroy();
    }
  }
}
