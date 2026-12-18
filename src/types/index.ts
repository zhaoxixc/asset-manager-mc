/** 资产类型枚举 - 保留以兼容现有数据，但前端下拉选项改为从API获取 */
export enum AssetType {
  IT_DEVICE = 'IT设备',
  OFFICE_DEVICE = '办公设备',
  NETWORK_DEVICE = '网络设备',
  OTHER = '其他',
}

/** 资产状态枚举 - 保留默认值，前端下拉选项从API动态获取 */
export enum AssetStatus {
  IN_USE = '在用',
  IDLE = '闲置',
  REPAIR = '维修',
  DAMAGED = '损坏',
  SCRAPPED = '报废',
}

/** 资产实体 */
export interface Asset {
  id: string;
  assetCode: string;
  name: string;
  type: string;
  model: string;
  serialNumber: string;
  department: string;
  user: string;
  /** 归属登录用户名（使用人下拉选中用户时写入，精确关联用） */
  ownerUsername?: string;
  linkedOwnerUsername?: string;
  transferPending?: 0 | 1;
  purchaseDate: string;
  status: string;
  location: string;
  detailedLocation?: string;
  remark: string;
  wiredMacs?: string[];
  wirelessMacs?: string[];
  bmcMacs?: string[];
  hostnames?: string[];
  createdAt: string;
  updatedAt: string;
}

/** 资产类型项（从API获取） */
export interface AssetTypeItem {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  assetCount?: number;
}

/** 资产状态项（从API获取） */
export interface AssetStatusItem {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  assetCount?: number;
}

/** 编号前缀配置项 */
export interface CodePrefixItem {
  id: string;
  department: string;
  prefix: string;
  suffix: string;
  numberWidth: number;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

/** 部门实体 */
export interface Department {
  id: string;
  name: string;
  createdAt: string;
  assetCount?: number;
}

/** 盘点状态枚举 */
export enum InventoryStatus {
  CHECKED = '已盘点',
  UNCHECKED = '未盘点',
  ABNORMAL = '异常',
}

export interface LatestInventoryResult {
  status: InventoryStatus;
  checkedAt: string | null;
  checkedBy: string | null;
}

export type ScanInventoryDetails = LatestInventoryResult & { detailedLocation: string; serialNumber: string };

export const latestInventoryStatusLabels: Record<InventoryStatus, string> = {
  [InventoryStatus.CHECKED]: '盘点完成',
  [InventoryStatus.UNCHECKED]: '未盘点',
  [InventoryStatus.ABNORMAL]: '盘点异常',
};

/** 盘点记录 */
export interface InventoryRecord {
  id: string;
  taskId: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  serialNumber: string;
  department: string;
  assetType: string;
  location: string;
  detailedLocation: string;
  assetUser: string;
  status: InventoryStatus;
  remark: string;
  checkedAt: string;
  createdAt: string;
  updatedAt: string;
}

/** 盘点任务 */
export type InventoryScope = Record<'department' | 'assetType' | 'location' | 'detailedLocation', string[]>;

export interface InventoryTask {
  id: string;
  name: string;
  department: string;
  assetType: string;
  location: string;
  scope?: InventoryScope;
  createdAt: string;
  updatedAt: string;
  records: InventoryRecord[];
}

/** 变动记录 */
export interface ChangeLog {
  id: string;
  assetCode: string;
  assetName: string;
  action: string;
  detail: string;
  operatorUsername?: string;
  createdAt: string;
}

/** 资产表单数据（新增/编辑） */
export interface AssetFormData {
  assetCode: string;
  name: string;
  type: string;
  model: string;
  serialNumber: string;
  department: string;
  user: string;
  /** 归属登录用户名（从下拉列表选中时提交） */
  ownerUsername: string;
  /** 手填使用人时，由服务端仅在唯一匹配的情况下绑定账号 */
  matchOwnerByName?: boolean;
  purchaseDate: string;
  status: string;
  location: string;
  detailedLocation: string;
  remark: string;
  wiredMacs?: string[];
  wirelessMacs?: string[];
  bmcMacs: string[];
  hostnames?: string[];
}

/** 筛选条件 */
export interface FilterCondition {
  keyword: string;
  user: string;
  type: string;
  department: string;
  status: string;
  location: string;
  detailedLocation: string;
  detailedLocationExact?: boolean;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
}

/** 角色枚举 */
export enum Role {
  SUPER_ADMIN = 'super_admin',
  ADMIN = 'admin',
  USER = 'user',
}

/** 角色显示名称映射 */
export const roleLabels: Record<Role, string> = {
  [Role.SUPER_ADMIN]: '超级管理员',
  [Role.ADMIN]: '管理员',
  [Role.USER]: '普通用户',
};

/** 用户状态枚举 */
export enum UserStatus {
  ACTIVE = 'active',
  DISABLED = 'disabled',
}

/** 用户实体 */
export interface User {
  id: string;
  username: string;
  realName: string;
  /** 中文姓名（使用人名，本地维护，LDAP同步不覆盖） */
  cnName: string;
  email: string;
  authSource: 'local' | 'ldap';
  role: Role;
  status: UserStatus;
  /** 管理员设置的状态；LDAP 范围限制不覆盖此设置 */
  configuredStatus?: UserStatus;
  ldapOutOfScope?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 默认筛选条件 */
export const defaultFilter: FilterCondition = {
  keyword: '',
  user: '',
  type: '',
  department: '',
  status: '',
  location: '',
  detailedLocation: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
};

/** API统一响应格式 */
export interface ApiResponse<T = unknown> {
  code: number;
  message: string;
  data: T;
}

/** 分页数据 */
export interface PaginatedData<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** 登录响应 */
export interface LoginResponse {
  token: string;
  refreshToken: string;
  user: User;
}

/** 看板统计 */
export interface DashboardStats {
  totalAssets: number;
  inUseCount: number;
  idleCount: number;
  repairCount: number;
  scrappedCount: number;
  damagedCount: number;
  typeDistribution: { name: string; value: number }[];
  departmentDistribution: { name: string; count: number }[];
  recentChangeLogs: ChangeLog[];
  statusCounts: { name: string; count: number; color: string }[];
}

/** 审计日志 */
export interface AuditLog {
  id: string;
  userId: string;
  username: string;
  action: string;
  resource: string;
  detail: string;
  ip: string;
  createdAt: string;
}
