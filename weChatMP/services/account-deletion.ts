import { AppError, request } from './http';

export type AccountDeletionBlockerCode =
  | 'GROUP_OWNER'
  | 'GROUP_ADMIN'
  | 'PLATFORM_ROLE'
  | 'OPEN_FEEDBACK_ASSIGNEE'
  | string;

export interface AccountDeletionPreflight {
  canDelete: boolean;
  blockers: AccountDeletionBlockerCode[];
  groupOwnerIds?: string[];
  groupAdminIds?: string[];
}

export interface AccountDeletionResult {
  id: string;
  status: string;
  deletedAt: string;
}

const BLOCKER_COPY: Record<string, string> = {
  GROUP_OWNER: '你仍是圈子圈主，请先转让圈主或解散圈子',
  GROUP_ADMIN: '你仍是圈子管理员，请先取消管理员身份',
  PLATFORM_ROLE: '你仍持有平台运营角色，请先由超级管理员回收',
  OPEN_FEEDBACK_ASSIGNEE: '你仍有未关闭的客服工单待处理，请先改派或结单',
};

export const accountDeletionCopy = {
  title: '账号注销',
  entryHint: '注销后不可恢复，打卡内容将匿名保留。',
  confirmTitle: '确认注销账号？',
  confirmBody:
    '注销立即生效且不可撤销。我们将停止为你提供服务，并按隐私政策匿名化资料、清除会话与敏感字段。同微信再次登录将创建新账号，不会合并旧数据。',
  confirmButton: '确认注销',
  blockedTitle: '暂时无法注销',
  successToast: '账号已注销',
} as const;

export function blockerLabel(code: AccountDeletionBlockerCode): string {
  return BLOCKER_COPY[String(code)] || `暂不可注销（${code}）`;
}

export function mapAccountDeletionError(error: unknown): string {
  if (!(error instanceof AppError)) return '操作未完成，请检查网络后重试';
  if (error.code === 'ACCOUNT_DELETION_BLOCKED') return accountDeletionCopy.blockedTitle;
  if (error.code === 'ACCOUNT_ALREADY_DELETED') return '账号已注销';
  if (error.code === 'VALIDATION_FAILED') return '请确认后再提交注销';
  if (error.code === 'SESSION_INVALID') return '登录已过期，请重新登录';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') {
    return '网络异常，请稍后重试（弱网下请勿重复点击）';
  }
  return error.message || '注销失败，请稍后重试';
}

export const accountDeletionService = {
  preflight: () =>
    request<AccountDeletionPreflight>({
      path: '/me/account-deletion/preflight',
      showErrorToast: false,
    }),
  delete: () =>
    request<AccountDeletionResult, { confirm: true }>({
      path: '/me/account-deletion',
      method: 'POST',
      data: { confirm: true },
      showErrorToast: false,
    }),
};
