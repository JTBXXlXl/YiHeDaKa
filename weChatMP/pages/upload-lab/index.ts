Page({
  data: {
    activityId: '',
    ready: true,
    videoReady: true,
    sessionIds: [] as string[],
  },
  onLoad(options: { activityId?: string; id?: string }) {
    const activityId = options.activityId || options.id || '';
    if (activityId) this.setData({ activityId });
  },
  activityInput(event: WechatMiniprogram.Input) {
    this.setData({
      activityId: event.detail.value.trim(),
      ready: true,
      videoReady: true,
      sessionIds: [],
    });
  },
  onUploadChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready: boolean; uploadedSessionIds: string[] };
    this.setData({
      ready: detail.ready,
      sessionIds: detail.uploadedSessionIds || [],
    });
  },
  onVideoChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready: boolean };
    this.setData({ videoReady: detail.ready });
  },
});
