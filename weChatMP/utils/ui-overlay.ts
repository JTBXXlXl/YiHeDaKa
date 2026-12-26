/** App-owned presentation only. Callers retain their validation and business callbacks. */
export interface DialogView {
  id: number; title: string; content: string; editable: boolean; inputValue: string;
  placeholder: string; showCancel: boolean; cancelText: string; confirmText: string; danger: boolean;
}
export interface ActionsView { id: number; title: string; items: string[] }
export interface ToastView { title: string; icon: string; image: string; mask: boolean }
export interface LoadingView { title: string; mask: boolean }
export interface OverlayView {
  dialog: DialogView | null; actions: ActionsView | null; toast: ToastView | null; loading: LoadingView | null;
  backId: number | null;
}
type ModalResult = WechatMiniprogram.ShowModalSuccessCallbackResult;
type ActionsResult = WechatMiniprogram.ShowActionSheetSuccessCallbackResult;
type GeneralResult = WechatMiniprogram.GeneralCallbackResult;
type Host = (view: OverlayView) => void;
type Request = {
  kind: 'modal'; id: number; owner: string | null; options: WechatMiniprogram.ShowModalOption;
  resolve: (value: ModalResult) => void;
} | {
  kind: 'actions'; id: number; owner: string | null; options: WechatMiniprogram.ShowActionSheetOption;
  resolve: (value: ActionsResult) => void; reject: (error: GeneralResult) => void;
};
const hosts = new Map<string, Host>();
const backHandlers = new Map<string, { id: number; close: () => void }>();
let activeHost: string | null = null;
let active: Request | null = null;
let queue: Request[] = [];
let sequence = 0;
let toast: ToastView | null = null;
let loading: LoadingView | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let inputValue = '';

export function emptyOverlayView(): OverlayView { return { dialog: null, actions: null, toast: null, loading: null, backId: null }; }
export function overlaySnapshot(): OverlayView {
  const view: OverlayView = { dialog: null, actions: null, toast, loading, backId: activeHost ? backHandlers.get(activeHost)?.id || null : null };
  if (active?.kind === 'modal') {
    const o = active.options;
    view.dialog = {
      id: active.id, title: o.title || '提示', content: o.editable ? '' : o.content || '',
      editable: !!o.editable, inputValue, placeholder: o.placeholderText || '',
      showCancel: o.showCancel !== false, cancelText: o.cancelText || '取消', confirmText: o.confirmText || '确定',
      danger: /^(#b42318|#e53935|#af354b|#ff0000)$/i.test(o.confirmColor || '') || /删除|注销|解散|退出|撤回|作废|解绑/.test(o.title || ''),
    };
  } else if (active?.kind === 'actions') {
    view.actions = { id: active.id, title: active.options.alertText || '选择操作', items: [...active.options.itemList] };
  }
  return view;
}
function publish() { if (activeHost) hosts.get(activeHost)?.(overlaySnapshot()); }
function advance() {
  if (active || !activeHost || !hosts.has(activeHost)) return;
  active = queue.shift() || null;
  if (active) {
    active.owner = activeHost;
    inputValue = active.kind === 'modal' && active.options.editable ? active.options.content || '' : '';
  }
  publish();
}
export function registerOverlayHost(id: string, listener: Host): () => void {
  hosts.set(id, listener);
  activateOverlayHost(id);
  return () => { deactivateOverlayHost(id); hosts.delete(id); };
}
export function activateOverlayHost(id: string) {
  if (!hosts.has(id)) return;
  if (activeHost && activeHost !== id) deactivateOverlayHost(activeHost);
  activeHost = id;
  advance();
  publish();
}
export function deactivateOverlayHost(id: string) {
  if (activeHost !== id) return;
  activeHost = null;
  toast = null; loading = null;
  if (toastTimer !== undefined) clearTimeout(toastTimer);
  toastTimer = undefined;
  const current = active;
  active = null;
  const back = backHandlers.get(id);
  backHandlers.delete(id);
  hosts.get(id)?.(emptyOverlayView());
  back?.close();
  if (current) finish(current, false);
  const owned = queue.filter((r) => r.owner === id);
  queue = queue.filter((r) => r.owner !== id);
  for (const request of owned) finish(request, false, -1, request.kind === 'modal' ? request.options.content || '' : '');
}
function finish(request: Request, confirm: boolean, index = -1, content = inputValue) {
  if (request.kind === 'modal') {
    const result: ModalResult = { confirm, cancel: !confirm, content, errMsg: 'showModal:ok' };
    request.resolve(result);
    try { request.options.success?.(result); } finally { request.options.complete?.(result); }
  } else if (confirm) {
    const result: ActionsResult = { tapIndex: index, errMsg: 'showActionSheet:ok' };
    request.resolve(result);
    try { request.options.success?.(result); } finally { request.options.complete?.(result); }
  } else {
    const error: GeneralResult = { errMsg: 'showActionSheet:fail cancel' };
    request.reject(error);
    try { request.options.fail?.(error); } finally { request.options.complete?.(error); }
  }
}
function settle(id: number, confirm: boolean, index = -1) {
  if (!active || active.id !== id) return;
  const request = active;
  active = null;
  publish();
  try { finish(request, confirm, index); } finally { advance(); }
}
export function resolveDialog(id: number, confirm: boolean) {
  if (active?.kind === 'modal') settle(id, confirm);
}
export function resolveActions(id: number, index: number) {
  if (active?.kind !== 'actions' || !Number.isInteger(index) || index < 0 || index >= active.options.itemList.length) return;
  settle(id, true, index);
}
export function cancelOverlay(id: number) {
  if (active?.id === id) { settle(id, false); return; }
  const back = activeHost ? backHandlers.get(activeHost) : undefined;
  if (!active && back?.id === id) {
    backHandlers.delete(activeHost!);
    back.close();
    publish();
  }
}
/** Keep the platform back action's cancel-only behavior for the custom replacement of a native picker. */
export function registerOverlayBackHandler(owner: string, close: () => void): () => void {
  const id = ++sequence;
  backHandlers.set(owner, { id, close });
  publish();
  return () => { if (backHandlers.get(owner)?.id === id) { backHandlers.delete(owner); publish(); } };
}
export function updateDialogInput(id: number, value: string) {
  if (active?.kind !== 'modal' || active.id !== id || !active.options.editable) return;
  inputValue = value;
  publish();
}
export function showModal(options: WechatMiniprogram.ShowModalOption): Promise<ModalResult> {
  return new Promise((resolve) => {
    queue.push({ kind: 'modal', id: ++sequence, owner: activeHost, options, resolve });
    advance();
  });
}
export function showActionSheet(options: WechatMiniprogram.ShowActionSheetOption): Promise<ActionsResult> {
  const promise = new Promise<ActionsResult>((resolve, reject) => {
    queue.push({ kind: 'actions', id: ++sequence, owner: activeHost, options, resolve, reject });
    advance();
  });
  // Callback callers ignore the native API's return value; cancellation must not create an unhandled rejection.
  if (options.success || options.fail || options.complete) void promise.catch(() => undefined);
  return promise;
}
export function showToast(options: WechatMiniprogram.ShowToastOption): Promise<GeneralResult> {
  if (toastTimer !== undefined) clearTimeout(toastTimer);
  toast = { title: options.title, icon: options.icon || 'success', image: options.image || '', mask: !!options.mask };
  publish();
  toastTimer = setTimeout(() => { toast = null; toastTimer = undefined; publish(); }, options.duration ?? 1500);
  const result = { errMsg: 'showToast:ok' };
  try { options.success?.(result); } finally { options.complete?.(result); }
  return Promise.resolve(result);
}
export function hideToast(): Promise<GeneralResult> {
  if (toastTimer !== undefined) clearTimeout(toastTimer);
  toastTimer = undefined; toast = null; publish();
  return Promise.resolve({ errMsg: 'hideToast:ok' });
}
export function showLoading(options: WechatMiniprogram.ShowLoadingOption): Promise<GeneralResult> {
  loading = { title: options.title, mask: !!options.mask }; publish();
  const result = { errMsg: 'showLoading:ok' };
  try { options.success?.(result); } finally { options.complete?.(result); }
  return Promise.resolve(result);
}
export function hideLoading(): Promise<GeneralResult> {
  loading = null; publish();
  return Promise.resolve({ errMsg: 'hideLoading:ok' });
}
