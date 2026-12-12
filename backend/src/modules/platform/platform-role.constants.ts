export const PLATFORM_ROLES = [
  'PLATFORM_SUPPORT',
  'PLATFORM_MODERATOR',
  'PLATFORM_SUPER',
] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const FEEDBACK_STAFF_ROLES: PlatformRole[] = ['PLATFORM_SUPPORT', 'PLATFORM_SUPER'];
export const MODERATION_ROLES: PlatformRole[] = ['PLATFORM_MODERATOR', 'PLATFORM_SUPER'];
export const HELP_WRITE_ROLES: PlatformRole[] = ['PLATFORM_SUPER'];
export const EXPORT_PLATFORM_ROLES: PlatformRole[] = ['PLATFORM_SUPER'];
