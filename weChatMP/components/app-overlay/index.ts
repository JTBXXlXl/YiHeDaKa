import { DEFAULT_THEME_ICONS } from '../../constants/theme-icons';
import {
  registerOverlayHost, activateOverlayHost, deactivateOverlayHost, emptyOverlayView,
  resolveDialog, resolveActions, cancelOverlay, updateDialogInput,
} from '../../utils/ui-overlay';

const subscriptions = new WeakMap<object, () => void>();
Component({
  properties: {
    themeIcons: { type: Object, value: DEFAULT_THEME_ICONS }, themeStyle: { type: String, value: '' } },
  data: { view: emptyOverlayView() },
  lifetimes: {
    attached() {
      subscriptions.set(this, registerOverlayHost(this.getPageId(), (view) => this.setData({ view })));
    },
    detached() { subscriptions.get(this)?.(); subscriptions.delete(this); },
  },
  pageLifetimes: {
    show() { activateOverlayHost(this.getPageId()); },
    hide() { deactivateOverlayHost(this.getPageId()); },
  },
  methods: {
    noop() {},
    onConfirm() { const d = this.data.view.dialog; if (d) resolveDialog(d.id, true); },
    onCancel() { const d = this.data.view.dialog; if (d) resolveDialog(d.id, false); },
    onInput(e: WechatMiniprogram.Input) { const d = this.data.view.dialog; if (d) updateDialogInput(d.id, e.detail.value); },
    onAction(e: WechatMiniprogram.TouchEvent) { const a = this.data.view.actions; if (a) resolveActions(a.id, Number(e.currentTarget.dataset.index)); },
    onCancelActions() { const a = this.data.view.actions; if (a) cancelOverlay(a.id); },
    onBackDismiss(e: WechatMiniprogram.CustomEvent) { cancelOverlay(Number(e.currentTarget.dataset.popupId)); },
  },
});
