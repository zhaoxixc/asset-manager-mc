-- 企业设备资产管理系统 数据库Schema
-- 使用 better-sqlite3 + WAL模式

-- 用户表
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  real_name TEXT NOT NULL,
  cn_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  auth_source TEXT NOT NULL DEFAULT 'local',
  ldap_out_of_scope INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 资产表
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  asset_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  serial_number TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  "user" TEXT NOT NULL DEFAULT '',
  owner_username TEXT NOT NULL DEFAULT '',
  purchase_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '在用',
  location TEXT NOT NULL DEFAULT '',
  detailed_location TEXT NOT NULL DEFAULT '',
  remark TEXT NOT NULL DEFAULT '',
  wired_macs TEXT NOT NULL DEFAULT '[]',
  wireless_macs TEXT NOT NULL DEFAULT '[]',
  -- 保留首个地址供旧版读取；bmc_macs 为 NULL 时表示尚未转换的单地址记录。
  bmc_mac TEXT NOT NULL DEFAULT '',
  bmc_macs TEXT,
  hostnames TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 部门表
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 资产类型表
CREATE TABLE IF NOT EXISTS asset_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_asset_types_name ON asset_types(name);

CREATE TABLE IF NOT EXISTS asset_locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS asset_detailed_locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 盘点任务表
CREATE TABLE IF NOT EXISTS inventory_tasks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  asset_type TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  scope_filters TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 盘点记录表
CREATE TABLE IF NOT EXISTS inventory_records (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  asset_code TEXT NOT NULL DEFAULT '',
  asset_name TEXT NOT NULL DEFAULT '',
  serial_number TEXT,
  department TEXT NOT NULL DEFAULT '',
  asset_type TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  detailed_location TEXT NOT NULL DEFAULT '',
  asset_user TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '未盘点',
  remark TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (task_id) REFERENCES inventory_tasks(id)
);

-- 变动记录表
CREATE TABLE IF NOT EXISTS change_logs (
  id TEXT PRIMARY KEY,
  asset_code TEXT NOT NULL,
  asset_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  operator_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 资产扫码链接
CREATE TABLE IF NOT EXISTS asset_qr_labels (
  asset_id TEXT PRIMARY KEY NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE
);
CREATE TRIGGER IF NOT EXISTS delete_asset_qr_label
AFTER DELETE ON assets FOR EACH ROW
BEGIN
  DELETE FROM asset_qr_labels WHERE asset_id = OLD.id;
END;

-- 长期盘点仅保存每台现存资产的最新结果
CREATE TABLE IF NOT EXISTS asset_inventory_latest (
  asset_id TEXT PRIMARY KEY NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('已盘点', '异常')),
  checked_at TEXT NOT NULL,
  checked_by TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS delete_asset_inventory_latest
AFTER DELETE ON assets FOR EACH ROW
BEGIN
  DELETE FROM asset_inventory_latest WHERE asset_id = OLD.id;
END;

-- 资产转交流程及通知
CREATE TABLE IF NOT EXISTS asset_transfers (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  asset_name TEXT NOT NULL,
  asset_type TEXT NOT NULL DEFAULT '',
  from_user_id TEXT NOT NULL,
  from_username TEXT NOT NULL,
  from_name TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  to_username TEXT NOT NULL,
  to_name TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  requester_username TEXT NOT NULL DEFAULT '',
  requester_name TEXT NOT NULL DEFAULT '',
  site_origin TEXT NOT NULL DEFAULT '',
  reviewer_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('request', 'direct')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  note TEXT NOT NULL DEFAULT '',
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  decided_at TEXT,
  deleted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_transfers_pending
  ON asset_transfers(asset_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS transfer_notifications (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  read_at TEXT,
  email_status TEXT NOT NULL DEFAULT 'none',
  email_attempts INTEGER NOT NULL DEFAULT 0,
  email_next_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  email_error TEXT NOT NULL DEFAULT '',
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_transfer_notifications_user ON transfer_notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_transfer_notifications_transfer ON transfer_notifications(transfer_id);
CREATE INDEX IF NOT EXISTS idx_transfer_notifications_mail ON transfer_notifications(email_status, email_next_at);

-- 审计日志表
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  resource TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 登录锁定表
CREATE TABLE IF NOT EXISTS login_locks (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  fail_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 资产状态表（自定义状态）
CREATE TABLE IF NOT EXISTS asset_statuses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#757575',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_asset_statuses_name ON asset_statuses(name);

-- 资产编号前缀配置表
CREATE TABLE IF NOT EXISTS code_prefixes (
  id TEXT PRIMARY KEY,
  department TEXT NOT NULL DEFAULT '',
  prefix TEXT NOT NULL,
  suffix TEXT NOT NULL DEFAULT '',
  number_width INTEGER NOT NULL DEFAULT 4,
  last_seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_code_prefixes_prefix ON code_prefixes(prefix);

-- 邮件发送记录表
CREATE TABLE IF NOT EXISTS mail_logs (
  id TEXT PRIMARY KEY,
  to_email TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  asset_count INTEGER NOT NULL DEFAULT 0,
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'sent',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- AI 模型配置表
CREATE TABLE IF NOT EXISTS ai_models (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  api_format TEXT NOT NULL DEFAULT 'openai',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- AI 对话记录表
CREATE TABLE IF NOT EXISTS ai_chat_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 系统信息表（存储企业名称、Logo等全局配置）
CREATE TABLE IF NOT EXISTS system_info (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 系统信息默认数据
INSERT OR IGNORE INTO system_info (key, value) VALUES ('company_name', '');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('company_logo', '');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('audit_log_cleanup_enabled', 'false');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('audit_log_retention_days', '365');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_enabled', 'false');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_host', '');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_port', '465');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_secure', 'true');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_user', '');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_pass', '');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_from', '');
INSERT OR IGNORE INTO system_info (key, value) VALUES ('smtp_from_name', '');

-- 索引
CREATE INDEX IF NOT EXISTS idx_assets_code ON assets(asset_code);
CREATE INDEX IF NOT EXISTS idx_assets_name ON assets(name);
CREATE INDEX IF NOT EXISTS idx_assets_department ON assets(department);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(type);
CREATE INDEX IF NOT EXISTS idx_inventory_records_task ON inventory_records(task_id);
CREATE INDEX IF NOT EXISTS idx_inventory_records_asset ON inventory_records(asset_id);
CREATE INDEX IF NOT EXISTS idx_change_logs_asset_code ON change_logs(asset_code);
CREATE INDEX IF NOT EXISTS idx_change_logs_created ON change_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_login_locks_username ON login_locks(username);
