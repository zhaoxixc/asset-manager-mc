import { Router, Request, Response } from 'express';
import { Database } from '../database/index.js';
import { InventoryService } from '../services/inventory.service.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { authMiddleware } from '../middleware/auth.js';
import { success, error, paginate } from '../utils/response.js';
import { auditRequest } from '../utils/audit-request.js';

const exportFormats = new Map([['word', 'Word'], ['pdf', 'PDF'], ['xlsx', 'Excel'], ['csv', 'CSV']]);

function parseFilter(value: unknown): string[] | null {
  const values = Array.isArray(value) ? value : [value];
  if (!values.every((item): item is string => typeof item === 'string')) return null;
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}

export function createInventoryRouter(db: Database): Router {
  const router = Router();
  const auditLogService = new AuditLogService(db);
  const inventoryService = new InventoryService(db, auditLogService);

  router.use(authMiddleware);

  router.get('/options', (_req, res) => {
    res.json(success(inventoryService.filterOptions()));
  });

  const latestList = (exporting: boolean) => (req: Request, res: Response) => {
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    if (keyword.length > 200 || !['', '未盘点', '已盘点', '异常'].includes(status)) {
      res.status(400).json(error(40000, '搜索关键词或盘点状态无效'));
      return;
    }
    if (exporting) {
      const format = String(req.query.format);
      if (format !== 'xlsx' && format !== 'csv') {
        res.status(400).json(error(40000, '请选择 Excel 或 CSV 格式'));
        return;
      }
      const { items, total } = inventoryService.listLatest(keyword, status);
      auditRequest(auditLogService, req, `请求导出长期盘点清单 ${exportFormats.get(format)}`, 'inventory', `共 ${total} 台资产`);
      res.json(success(items));
      return;
    }
    const page = Math.max(1, Math.min(100_000, parseInt(String(req.query.page), 10) || 1));
    const pageSize = Math.max(1, Math.min(100, parseInt(String(req.query.pageSize), 10) || 20));
    const { items, total } = inventoryService.listLatest(keyword, status, { page, pageSize });
    res.json(paginate(items, total, page, pageSize));
  };
  router.get('/latest', latestList(false));
  router.get('/latest/export', latestList(true));

  /** GET /api/inventory/tasks - 盘点任务列表 */
  router.get('/tasks', (_req: Request, res: Response) => {
    const tasks = inventoryService.listTasks();
    res.json(success(tasks));
  });

  /** POST /api/inventory/tasks - 创建盘点任务 */
  router.post('/tasks', (req: Request, res: Response) => {
    const { name, department = '', assetType = '', location = '', detailedLocation = '' } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json(error(40000, '任务名称不能为空'));
      return;
    }
    const departments = parseFilter(department);
    const assetTypes = parseFilter(assetType);
    const locations = parseFilter(location);
    const detailedLocations = parseFilter(detailedLocation);
    if (!departments || !assetTypes || !locations || !detailedLocations) {
      res.status(400).json(error(40000, '盘点筛选条件无效'));
      return;
    }

    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const task = inventoryService.createTask({
      name: name.trim(),
      scope: { department: departments, assetType: assetTypes, location: locations, detailedLocation: detailedLocations },
      userId,
      username,
      ip,
    });

    if (!task) {
      res.status(400).json(error(40000, '没有符合条件的资产，请调整盘点范围'));
      return;
    }
    res.status(201).json(success(task, '创建成功'));
  });

  router.post('/tasks/:taskId/print', (req, res) => {
    const id = String(req.params.taskId);
    const task = inventoryService.getPrintableTask(id, req.user?.role === 'super_admin');
    if (!task) {
      res.status(404).json(error(40400, '盘点任务不存在'));
      return;
    }
    const format = exportFormats.get(req.body?.format);
    const action = format ? `请求导出盘点清单 ${format}` : '请求打印盘点清单';
    auditRequest(auditLogService, req, action, 'inventory', `${task.name}（${id}），共 ${task.records.length} 台资产`);
    res.json(success(task));
  });

  /** PUT /api/inventory/tasks/:taskId/records/:recordId - 更新盘点记录 */
  router.put('/tasks/:taskId/records/:recordId', (req: Request, res: Response) => {
    const { status, remark } = req.body;
    if (!status) {
      res.status(400).json(error(40000, '盘点状态不能为空'));
      return;
    }

    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const result = inventoryService.updateRecord({
      taskId: String(req.params.taskId),
      recordId: String(req.params.recordId),
      status,
      remark: remark || '',
      userId,
      username,
      ip,
    });

    if (!result) {
      res.status(404).json(error(40400, '盘点记录不存在'));
      return;
    }

    res.json(success(result, '更新成功'));
  });

  /** DELETE /api/inventory/tasks/:taskId - 删除盘点任务 */
  router.delete('/tasks/:taskId', (req: Request, res: Response) => {
    const userId = req.user?.userId || '';
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const deleted = inventoryService.deleteTask(String(req.params.taskId), userId, username, ip);
    if (!deleted) {
      res.status(404).json(error(40400, '盘点任务不存在'));
      return;
    }
    res.json(success(null, '删除成功'));
  });

  return router;
}
