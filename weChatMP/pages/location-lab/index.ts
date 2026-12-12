Page({
  data: {
    enabled: true,
    required: false,
    roleIndex: 0,
    roleLabels: ['本人（精确）', '活动发起人（精确）', '普通成员（脱敏）'],
    roleValues: ['owner', 'activityOwner', 'member'] as const,
    viewerRole: 'owner',
    ready: true,
    rejected: false,
    precise: false,
    pendingApi: true,
    payload: '',
  },

  onEnabled(event: WechatMiniprogram.SwitchChange) {
    const enabled = Boolean(event.detail.value);
    this.setData({
      enabled,
      required: enabled ? this.data.required : false,
    });
  },

  onRequired(event: WechatMiniprogram.SwitchChange) {
    this.setData({ required: Boolean(event.detail.value) });
  },

  onRole(event: WechatMiniprogram.PickerChange) {
    const roleIndex = Number(event.detail.value) || 0;
    this.setData({
      roleIndex,
      viewerRole: this.data.roleValues[roleIndex] || 'owner',
    });
  },

  onLocationChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as {
      ready: boolean;
      rejected: boolean;
      precise: boolean;
      pendingApi: boolean;
      snapshot: unknown;
      view: unknown;
    };
    this.setData({
      ready: detail.ready,
      rejected: detail.rejected,
      precise: detail.precise,
      pendingApi: detail.pendingApi,
      payload: JSON.stringify(
        {
          snapshot: detail.snapshot,
          view: detail.view,
        },
        null,
        2,
      ),
    });
  },
});
