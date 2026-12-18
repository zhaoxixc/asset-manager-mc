import React, { lazy, Suspense, useState, useEffect } from 'react';
import {
  Box,
  Drawer,
  AppBar,
  Toolbar,
  Typography,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  IconButton,
  TextField,
  InputAdornment,
  Divider,
  Avatar,
  Tooltip,
  Menu,
  MenuItem,
  Chip,
  Badge,
  CircularProgress,
} from '@mui/material';
import {
  Dashboard as DashboardIcon,
  SmartToy as AiIcon,
  Inventory2 as AssetIcon,
  Business as DeptIcon,
  Category as CategoryIcon,
  PlaceOutlined as LocationIcon,
  FactCheck as InventoryIcon,
  People as UsersIcon,
  Search as SearchIcon,
  Menu as MenuIcon,
  Logout as LogoutIcon,
  Person as PersonIcon,
  History as AuditIcon,
  Settings as SettingsIcon,
  Lock as LockIcon,
  NotificationsNone as NotificationIcon,
  AssignmentIndOutlined as TransferIcon,
} from '@mui/icons-material';
import Dashboard from './Dashboard';
import AssetTable from './AssetTable';
import LinkedAssetPage from './LinkedAssetPage';
import DeptManager from './DeptManager';
import AssetTypeManager, { AssetLocationManager } from './AssetTypeManager';
import AssetStatusManager from './AssetStatusManager';
import InventoryCheck from './InventoryCheck';
import UserManagement from './UserManagement';
import AuditLogPage from './AuditLogPage';
import SystemSettings from './SystemSettings';
import ChangePasswordDialog from './ChangePasswordDialog';
import TransferCenter from './TransferCenter';
import useAssetStore from '../store/useAssetStore';
import useDeptStore from '../store/useDeptStore';
import useAuthStore from '../store/useAuthStore';
import useBrandingStore from '../store/useBrandingStore';
import { APP_VERSION } from '../config/app';
import api from '../services/api';
import { roleLabels, Role } from '../types';

const AIAssistant = lazy(() => import('./AIAssistant'));

/** 侧边栏宽度 */
const DRAWER_WIDTH = 240;

/** 导航项定义 */
interface NavItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  /** 需要的最低权限（null表示所有角色可见） */
  requiredRole?: string[] | null;
}

const navItems: NavItem[] = [
  { key: 'dashboard', label: '统计看板', icon: <DashboardIcon /> },
  { key: 'ai', label: 'AI 助手', icon: <AiIcon />, requiredRole: [Role.SUPER_ADMIN, Role.ADMIN] },
  { key: 'assets', label: '资产列表', icon: <AssetIcon /> },
  { key: 'transfers', label: '资产转交', icon: <TransferIcon /> },
  { key: 'departments', label: '部门管理', icon: <DeptIcon />, requiredRole: [Role.SUPER_ADMIN, Role.ADMIN] },
  { key: 'asset-types', label: '资产类型', icon: <CategoryIcon />, requiredRole: [Role.SUPER_ADMIN, Role.ADMIN] },
  { key: 'asset-locations', label: '资产位置', icon: <LocationIcon />, requiredRole: [Role.SUPER_ADMIN, Role.ADMIN] },
  { key: 'asset-statuses', label: '资产状态', icon: <InventoryIcon />, requiredRole: [Role.SUPER_ADMIN, Role.ADMIN] },
  { key: 'inventory', label: '资产盘点', icon: <InventoryIcon />, requiredRole: [Role.SUPER_ADMIN, Role.ADMIN] },
  { key: 'users', label: '用户管理', icon: <UsersIcon />, requiredRole: [Role.SUPER_ADMIN] },
  { key: 'audit-logs', label: '审计日志', icon: <AuditIcon />, requiredRole: [Role.SUPER_ADMIN] },
  { key: 'settings', label: '系统设置', icon: <SettingsIcon />, requiredRole: [Role.SUPER_ADMIN] },
];

/** 页面映射 */
const pageComponents: Record<string, React.FC<{ globalSearch: string }>> = {
  dashboard: Dashboard,
  assets: AssetTable,
  departments: DeptManager,
  'asset-types': AssetTypeManager,
  'asset-locations': AssetLocationManager,
  'asset-statuses': AssetStatusManager,
  inventory: InventoryCheck,
  users: UserManagement,
  'audit-logs': AuditLogPage,
  settings: SystemSettings,
};

interface LayoutProps {
  currentPage: string;
  onPageChange: (page: string) => void;
  linkedAssetPath?: string | null;
}

/** 主布局组件 */
const Layout: React.FC<LayoutProps> = ({ currentPage, onPageChange, linkedAssetPath }) => {
  const [globalSearch, setGlobalSearch] = useState<string>('');
  const [assetJump, setAssetJump] = useState<{ field: 'user' | 'department' | 'status' | 'all'; value: string; nonce: number } | null>(null);
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const [userMenuAnchor, setUserMenuAnchor] = useState<null | HTMLElement>(null);
  const [changePasswordOpen, setChangePasswordOpen] = useState<boolean>(false);
  const [unreadTransfers, setUnreadTransfers] = useState(0);
  const [approvalId, setApprovalId] = useState('');
  const companyName = useBrandingStore((s) => s.companyName);
  const companyLogo = useBrandingStore((s) => s.companyLogo);

  // 初始化数据
  const fetchAssets = useAssetStore((s) => s.fetchAssets);
  const fetchDepartments = useDeptStore((s) => s.fetchDepartments);

  // 认证相关
  const currentUser = useAuthStore((s) => s.currentUser);
  const logout = useAuthStore((s) => s.logout);

  useEffect(() => {
    fetchAssets();
    fetchDepartments();
  }, [fetchAssets, fetchDepartments]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const { data } = await api.get('/asset-transfers/notifications/count', { signal: controller.signal });
        if (!controller.signal.aborted) setUnreadTransfers(data.data.unread);
      } catch { /* 下次刷新时重试 */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [currentUser?.id]);

  /** 处理搜索 */
  const handleSearch = (value: string) => {
    setGlobalSearch(value);
    if (value && (currentPage !== 'assets' || linkedAssetPath)) {
      onPageChange('assets');
    }
  };

  /** 处理登出 */
  const handleLogout = async () => {
    setUserMenuAnchor(null);
    if (window.confirm('确定要退出登录吗？')) {
      await logout();
    }
  };

  /** 看板等页面跳转到资产列表并按使用人/部门/状态筛选 */
  const handleNavigateToAssets = (field: 'user' | 'department' | 'status' | 'all', value: string) => {
    setAssetJump({ field, value, nonce: Date.now() });
    onPageChange('assets');
  };

  /** 侧栏菜单切换（离开资产页时清除跳转筛选） */
  const handleNavPageChange = (page: string) => {
    if (page !== 'assets') setAssetJump(null);
    setApprovalId('');
    onPageChange(page);
    setMobileOpen(false);
  };

  /** 渲染页面内容 */
  const renderPage = () => {
    if (currentPage === 'dashboard') {
      return <Dashboard globalSearch={globalSearch} onNavigateToAssets={handleNavigateToAssets} />;
    }
    if (currentPage === 'assets') {
      if (linkedAssetPath) return <LinkedAssetPage key={linkedAssetPath} path={linkedAssetPath} onBack={() => onPageChange('assets')} />;
      return <AssetTable globalSearch={globalSearch} jumpFilter={assetJump} />;
    }
    if (currentPage === 'ai') {
      return (
        <Suspense fallback={<Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress aria-label="正在加载 AI 助手" size={24} /></Box>}>
          <AIAssistant key={currentUser?.id} globalSearch={globalSearch} />
        </Suspense>
      );
    }
    if (currentPage === 'transfers' || currentPage === 'transfer-messages') {
      return <TransferCenter key={`${currentPage}:${approvalId}`} messages={currentPage === 'transfer-messages'}
        approvalId={approvalId} onRead={setUnreadTransfers}
        onOpenApproval={(id) => { setApprovalId(id); onPageChange('transfers'); }}
        onClearApproval={() => setApprovalId('')} />;
    }
    const Component = pageComponents[currentPage];
    if (!Component) return <Dashboard globalSearch={globalSearch} />;
    return <Component globalSearch={globalSearch} />;
  };

  /** 根据权限过滤导航项 */
  const visibleNavItems = navItems.filter((item) => {
    if (!item.requiredRole) return true;
    return currentUser && item.requiredRole.includes(currentUser.role);
  });

  /** 侧边栏内容 */
  const drawerContent = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* Logo区域 */}
      <Box
        sx={{
          p: 2,
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          minHeight: 64,
          flexShrink: 0,
        }}
      >
        {companyLogo ? (
          <Box
            component="img"
            src={companyLogo}
            alt="Logo"
            sx={{ width: 36, height: 36, objectFit: 'contain', borderRadius: 0.5 }}
          />
        ) : (
          <Avatar
            sx={{
              bgcolor: 'primary.main',
              width: 36,
              height: 36,
              fontSize: '0.9rem',
            }}
          >
            资
          </Avatar>
        )}
        <Typography variant="h6" noWrap sx={{ fontWeight: 800, fontSize: '1.05rem', color: 'text.primary', letterSpacing: 0.1 }}>
          {companyName || '资产管理系统'}
        </Typography>
      </Box>
      <Divider />
      {/* 导航列表 */}
      <List sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pt: 1 }}>
        {visibleNavItems.map((item) => (
          <ListItem key={item.key} disablePadding sx={{ px: 1, mb: 0.5 }}>
            <ListItemButton
              selected={currentPage === item.key}
              onClick={() => {
                handleNavPageChange(item.key);
              }}
              sx={{
                borderRadius: 1.5,
                '&.Mui-selected': {
                  bgcolor: 'primary.main',
                  color: 'white',
                  '&:hover': { bgcolor: 'primary.dark' },
                  '& .MuiListItemIcon-root': { color: 'white' },
                },
              }}
            >
              <ListItemIcon sx={{ minWidth: 40 }}>{item.icon}</ListItemIcon>
              <ListItemText
                primary={item.label}
                primaryTypographyProps={{ fontWeight: 600, fontSize: '0.92rem' }}
              />
            </ListItemButton>
          </ListItem>
        ))}
      </List>
      <Box component="footer" aria-label="侧栏底部信息" sx={{
        flexShrink: 0,
        borderTop: 1,
        borderColor: 'divider',
        px: 2,
        pt: 1.5,
        pb: 'calc(12px + env(safe-area-inset-bottom, 0px))',
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
      }}>
        {currentUser && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Avatar sx={{ width: 28, height: 28, bgcolor: 'primary.main', fontSize: '0.75rem' }}>
              {currentUser.realName[0]}
            </Avatar>
            <Box sx={{ flex: 1, overflow: 'hidden' }}>
              <Typography variant="body2" sx={{ fontWeight: 700, fontSize: '0.86rem', color: 'text.primary' }} noWrap>
                {currentUser.realName}
              </Typography>
              <Typography variant="caption" sx={{ fontWeight: 600, fontSize: '0.72rem', color: 'text.secondary', lineHeight: 1.5 }}>
                {roleLabels[currentUser.role as Role]}
              </Typography>
            </Box>
          </Box>
        )}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
          <Typography variant="caption" sx={{
            bgcolor: 'action.hover', borderRadius: 1, px: 0.75, flexShrink: 0, fontWeight: 700, color: 'text.secondary',
          }}>
            {APP_VERSION}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap title={companyName || '企业版'}>
            {companyName || '企业版'}
          </Typography>
        </Box>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', height: '100vh' }}>
      {/* 侧边栏 - 桌面端 */}
      <Drawer
        variant="permanent"
        sx={{
          width: DRAWER_WIDTH,
          flexShrink: 0,
          display: { xs: 'none', md: 'block' },
          '& .MuiDrawer-paper': {
            width: DRAWER_WIDTH,
            boxSizing: 'border-box',
            borderRight: '1px solid #e0e0e0',
          },
        }}
      >
        {drawerContent}
      </Drawer>

      {/* 侧边栏 - 移动端 */}
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        sx={{
          display: { xs: 'block', md: 'none' },
          '& .MuiDrawer-paper': { width: DRAWER_WIDTH },
        }}
      >
        {drawerContent}
      </Drawer>

      {/* 主内容区域 */}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* 顶栏 */}
        <AppBar
          position="static"
          elevation={0}
          sx={{
            bgcolor: 'white',
            borderBottom: '1px solid #e0e0e0',
            color: 'text.primary',
          }}
        >
          <Toolbar>
            <IconButton
              edge="start"
              aria-label="打开导航菜单"
              sx={{ mr: 2, display: { md: 'none' } }}
              onClick={() => setMobileOpen(true)}
            >
              <MenuIcon />
            </IconButton>
            <Typography
              variant="h6"
              noWrap
              sx={{ mr: 3, fontWeight: 600, color: 'primary.main' }}
            >
                {currentPage === 'transfer-messages' ? '站内消息' : visibleNavItems.find((n) => n.key === currentPage)?.label || '统计看板'}
            </Typography>
            {/* 全局搜索框 */}
            <TextField
              size="small"
              placeholder="搜索资产名称、编号、使用人..."
              value={globalSearch}
              onChange={(e) => handleSearch(e.target.value)}
              sx={{
                width: 400,
                '& .MuiOutlinedInput-root': {
                  borderRadius: 2,
                  bgcolor: '#f5f7fa',
                },
              }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ color: 'text.secondary' }} />
                  </InputAdornment>
                ),
              }}
            />
            <Box sx={{ flex: 1 }} />

            {/* 当前用户信息 + 菜单 */}
            {currentUser && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Tooltip title="站内消息">
                  <IconButton aria-label="站内消息" onClick={() => handleNavPageChange('transfer-messages')}>
                    <Badge badgeContent={unreadTransfers} color="error"><NotificationIcon /></Badge>
                  </IconButton>
                </Tooltip>
                <Chip
                  label={roleLabels[currentUser.role as Role]}
                  size="small"
                  variant="outlined"
                  sx={{ fontSize: '0.7rem', height: 24 }}
                />
                <Tooltip title={currentUser.realName}>
                  <IconButton
                    size="small"
                    onClick={(e) => setUserMenuAnchor(e.currentTarget)}
                  >
                    <Avatar sx={{ width: 32, height: 32, bgcolor: 'primary.main', fontSize: '0.85rem' }}>
                      {currentUser.realName[0]}
                    </Avatar>
                  </IconButton>
                </Tooltip>
                <Menu
                  anchorEl={userMenuAnchor}
                  open={Boolean(userMenuAnchor)}
                  onClose={() => setUserMenuAnchor(null)}
                  transformOrigin={{ horizontal: 'right', vertical: 'top' }}
                  anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
                >
                  <MenuItem disabled>
                    <PersonIcon sx={{ mr: 1, fontSize: 18 }} />
                    {currentUser.realName} ({currentUser.username})
                  </MenuItem>
                  <Divider />
                  {currentUser.authSource === 'ldap' ? (
                    <MenuItem disabled>
                      <LockIcon sx={{ mr: 1, fontSize: 18 }} />
                      LDAP 密码由域控管理
                    </MenuItem>
                  ) : (
                    <MenuItem onClick={() => { setUserMenuAnchor(null); setChangePasswordOpen(true); }}>
                      <LockIcon sx={{ mr: 1, fontSize: 18 }} />
                      修改密码
                    </MenuItem>
                  )}
                  <MenuItem onClick={handleLogout}>
                    <LogoutIcon sx={{ mr: 1, fontSize: 18 }} />
                    退出登录
                  </MenuItem>
                </Menu>
              </Box>
            )}
          </Toolbar>
        </AppBar>

        {/* 页面内容 */}
        <Box
          sx={{
            flex: 1,
            overflow: 'auto',
            p: { xs: 2, md: 3 },
            bgcolor: '#f5f7fa',
          }}
        >
          {renderPage()}
        </Box>
      </Box>

      {/* 修改密码对话框 */}
      <ChangePasswordDialog
        open={changePasswordOpen && currentUser?.authSource !== 'ldap'}
        onClose={() => setChangePasswordOpen(false)}
      />
    </Box>
  );
};

export default Layout;
