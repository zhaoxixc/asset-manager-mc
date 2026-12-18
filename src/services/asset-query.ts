import type { FilterCondition } from '../types';

/** 列表和导出共用筛选及排序参数；分页参数由列表单独传入。 */
export function assetFilterParams(filter: Partial<FilterCondition>): Record<string, string> {
  const params: Record<string, string> = {};
  if (filter.keyword) params.keyword = filter.keyword;
  if (filter.user) params.user = filter.user;
  if (filter.type) params.type = filter.type;
  if (filter.department) params.department = filter.department;
  if (filter.status) params.status = filter.status;
  if (filter.location) {
    params.location = filter.location;
    params.locationMatch = 'exact';
  }
  const detailedLocation = filter.detailedLocation?.trim();
  if (detailedLocation) {
    params.detailedLocation = detailedLocation;
    if (filter.detailedLocationExact) params.detailedLocationMatch = 'exact';
  }
  if (filter.sortBy) params.sortBy = filter.sortBy;
  if (filter.sortOrder) params.sortOrder = filter.sortOrder;
  return params;
}
