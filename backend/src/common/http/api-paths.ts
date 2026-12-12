export const API_GLOBAL_PREFIX = 'api';
export const API_MAJOR_VERSION = 1;
export const MINI_PROGRAM_API_PREFIX = `v${API_MAJOR_VERSION}`;
/** WeChat-session platform ops under mini-program prefix (M7-BE-03). */
export const STAFF_API_PREFIX = `${MINI_PROGRAM_API_PREFIX}/staff`;

export function miniProgramApiPath(path: string): string {
  return `${MINI_PROGRAM_API_PREFIX}/${trimSlashes(path)}`;
}

export function staffApiPath(path: string): string {
  return `${STAFF_API_PREFIX}/${trimSlashes(path)}`;
}

function trimSlashes(path: string): string {
  return path.replace(/^\/+|\/+$/g, '');
}
