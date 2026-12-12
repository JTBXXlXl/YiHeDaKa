import { request, AppError } from './http';

export interface MemberCategory {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

type CategoryRaw = {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
  created_at?: string;
  updated_at?: string;
};

export function validateCategoryName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '请输入分组名称';
  if (Array.from(trimmed).length > 40) return '分组名称最多 40 个字';
  return '';
}

export function normalizeMemberCategory(row: CategoryRaw | null | undefined): MemberCategory | null {
  if (!row?.id) return null;
  return {
    id: row.id,
    name: String(row.name || '').trim(),
    createdAt: row.createdAt || row.created_at || '',
    updatedAt: row.updatedAt || row.updated_at || '',
  };
}

export function mapCategoryError(error: unknown): string {
  if (!(error instanceof AppError)) return '分组操作失败，请检查网络后重试';
  if (error.code === 'RESOURCE_NOT_FOUND') return '圈子或分组不可见，请刷新后重试';
  if (error.code === 'FORBIDDEN') return '当前无权管理分组';
  if (error.code === 'VALIDATION_FAILED') return error.message || '分组名称无效';
  if (error.code === 'CONFLICT') return '状态已变化，请刷新后重试';
  if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') return error.message;
  return error.message || '分组操作失败，请稍后重试';
}

function groupPath(id: string, suffix = ''): string {
  return `/groups/${encodeURIComponent(id)}${suffix}`;
}

export const groupMemberCategoryService = {
  list: async (groupId: string): Promise<MemberCategory[]> => {
    const rows = await request<CategoryRaw[]>({
      path: groupPath(groupId, '/member-categories'),
      showErrorToast: false,
    });
    return (rows || [])
      .map((row) => normalizeMemberCategory(row))
      .filter((row): row is MemberCategory => !!row);
  },
  create: async (groupId: string, name: string): Promise<MemberCategory> => {
    const error = validateCategoryName(name);
    if (error) throw new AppError(error, 'VALIDATION_FAILED');
    const row = await request<CategoryRaw, { name: string }>({
      path: groupPath(groupId, '/member-categories'),
      method: 'POST',
      data: { name: name.trim() },
      showErrorToast: false,
    });
    const normalized = normalizeMemberCategory(row);
    if (!normalized) throw new AppError('分组创建失败', 'UNKNOWN');
    return normalized;
  },
  assign: (groupId: string, categoryId: string, userId: string) =>
    request<{ categoryId: string; userId: string; assigned: boolean }>({
      path: groupPath(
        groupId,
        `/member-categories/${encodeURIComponent(categoryId)}/members/${encodeURIComponent(userId)}`,
      ),
      method: 'POST',
      showErrorToast: false,
    }),
  unassign: (groupId: string, categoryId: string, userId: string) =>
    request<{ categoryId: string; userId: string; assigned: boolean }>({
      path: groupPath(
        groupId,
        `/member-categories/${encodeURIComponent(categoryId)}/members/${encodeURIComponent(userId)}`,
      ),
      method: 'DELETE',
      showErrorToast: false,
    }),
  remove: (groupId: string, categoryId: string) =>
    request<{ categoryId: string; deleted: boolean }>({
      path: groupPath(groupId, `/member-categories/${encodeURIComponent(categoryId)}`),
      method: 'DELETE',
      showErrorToast: false,
    }),
};
