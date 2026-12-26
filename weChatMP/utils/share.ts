const SHARE_TITLE = '易合打卡｜和伙伴一起，让坚持成为习惯';
const SHARE_IMAGE = '/assets/brand-logo.png';

/** 在页面注册前安装默认分享，页面自己的分享配置优先。 */
export function installAppShare() {
  const originalPage = Page;
  const pageWithShare: typeof Page = (options) => {
    const onShow = options.onShow;
    return originalPage({
      ...options,
      onShareAppMessage: options.onShareAppMessage || function () {
        return {
          title: SHARE_TITLE,
          path: '/pages/circles/index',
          imageUrl: SHARE_IMAGE,
        };
      },
      onShareTimeline: options.onShareTimeline || function () {
        // 朋友圈由微信固定使用当前页面路径，并保留页面参数。
        return { title: SHARE_TITLE, imageUrl: SHARE_IMAGE };
      },
      onShow() {
        if (typeof wx.showShareMenu === 'function') {
          wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
        }
        if (onShow) onShow.call(this);
      },
    });
  };
  // 保留 Page 上的静态扩展能力。
  Object.assign(pageWithShare, originalPage);
  Page = pageWithShare;
}
