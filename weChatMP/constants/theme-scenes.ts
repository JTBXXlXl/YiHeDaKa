export type ThemeScene = 'garden' | 'cozy' | 'journal' | 'desk' | 'post' | 'guide' | 'celebrate' | 'shield';

interface SceneSpec { scene: ThemeScene; title: string; subtitle: string; compact?: boolean }

/** Presentation only. Routes, permissions and product copy stay with the existing pages. */
export const PAGE_THEME_SCENES: Record<string, SceneSpec> = {
  'pages/circles/index': { scene: 'garden', title: '让坚持有个伴', subtitle: '在这里，遇见同好' },
  'pages/profile/index': { scene: 'cozy', title: '每一天，都有小进步', subtitle: '把日子过成喜欢的模样' },
  'pages/themes/index': { scene: 'cozy', title: '换一种心情，继续成长', subtitle: '挑选属于你的日常配色', compact: true },
  'pages/profile-edit/index': { scene: 'cozy', title: '你好，很高兴认识你', subtitle: '写下你的名字和小小介绍' },
  'pages/login/index': { scene: 'garden', title: '易合打卡', subtitle: '让坚持有个伴' },
  'pages/account/index': { scene: 'shield', title: '安心记录每一天', subtitle: '好好守护你的账号', compact: true },
  'pages/notifications/index': { scene: 'post', title: '把温柔的提醒送给你', subtitle: '不错过每一次小小坚持' },
  'pages/personal-reminder/index': { scene: 'journal', title: '给坚持留一点时间', subtitle: '设定适合自己的学习节奏' },
  'pages/inbox/index': { scene: 'post', title: '有一封新消息给你', subtitle: '收好来自伙伴的回应' },
  'pages/help/index': { scene: 'guide', title: '遇到问题，慢慢找答案', subtitle: '我们陪你一起翻开下一页' },
  'pages/help-article/index': { scene: 'guide', title: '答案就在这里', subtitle: '一步一步，轻松上手', compact: true },
  'pages/onboarding-guide/index': { scene: 'guide', title: '让坚持，从这里开始', subtitle: '和伙伴一起开启成长之旅' },
  'pages/platform-ops/index': { scene: 'shield', title: '一起照顾这片小花园', subtitle: '认真维护，安心交流', compact: true },
  'pages/platform-reports/index': { scene: 'shield', title: '守护友好的交流空间', subtitle: '认真查看每一条反馈', compact: true },
  'pages/platform-help/index': { scene: 'guide', title: '让每个问题都有回应', subtitle: '整理清晰、实用的帮助内容', compact: true },
  'pages/group-create/index': { scene: 'garden', title: '种下一个小小圈子', subtitle: '聚起同好，一起成长' },
  'pages/group-detail/index': { scene: 'garden', title: '让每一步坚持，都被看见', subtitle: '和伙伴一起记录成长' },
  'pages/group-search/index': { scene: 'guide', title: '寻找同频的小伙伴', subtitle: '总有一片花园适合你' },
  'pages/my-circles/index': { scene: 'garden', title: '这里有一起坚持的伙伴', subtitle: '每一次相遇，都值得珍惜' },
  'pages/group-edit/index': { scene: 'garden', title: '装点我们的共学花园', subtitle: '让新伙伴更了解这里', compact: true },
  'pages/plan-list/index': { scene: 'journal', title: '把目标写进每一天', subtitle: '小小计划，慢慢实现' },
  'pages/group-members/index': { scene: 'garden', title: '一起坚持的伙伴们', subtitle: '每一份努力，都有回应' },
  'pages/plan-create/index': { scene: 'journal', title: '翻开成长的新一页', subtitle: '定下目标，从今天出发' },
  'pages/plan-detail/index': { scene: 'journal', title: '一步一步，靠近目标', subtitle: '把计划变成日常的小进步' },
  'pages/activity-entry/index': { scene: 'desk', title: '定下目标，开始打卡', subtitle: '今天也想为自己做点小事' },
  'pages/invite/index': { scene: 'post', title: '有伙伴，想和你一起成长', subtitle: '收下这份温暖的邀请' },
  'pages/invite-create/index': { scene: 'post', title: '把成长的邀请送出去', subtitle: '邀请伙伴，一起坚持' },
  'pages/checkin-versions/index': { scene: 'journal', title: '每一次修改，都留下足迹', subtitle: '翻一翻这份记录的成长', compact: true },
  'pages/legal/index': { scene: 'shield', title: '认真守护你的信任', subtitle: '了解我们的服务与隐私约定', compact: true },
  'pages/service-agreement/index': { scene: 'shield', title: '', subtitle: '', compact: true },
  'pages/privacy-policy/index': { scene: 'shield', title: '', subtitle: '', compact: true },
  'pages/completion-leaderboard/index': { scene: 'celebrate', title: '一起坚持，一起成长', subtitle: '为每一份努力鼓掌' },
  'pages/member-checkins/index': { scene: 'journal', title: '翻开伙伴的成长手账', subtitle: '每一页，都是认真生活的证明' },
  'pages/member-checkin-detail/index': { scene: 'desk', title: '这一份坚持，值得看见', subtitle: '一起分享学习的小小收获', compact: true },
  'feature-pages/activity-create/index': { scene: 'desk', title: '给今天一点成长的期待', subtitle: '定好规则，和伙伴一起出发', compact: true },
  'feature-pages/activity-detail/index': { scene: 'desk', title: '今天，也一起加油', subtitle: '每一次记录，都让成长更清晰' },
  'feature-pages/checkin-detail/index': { scene: 'desk', title: '收好今天的小小收获', subtitle: '每一份认真，都值得被记录', compact: true },
  'feature-pages/checkin-submit/index': { scene: 'desk', title: '写下今天的一点进步', subtitle: '让认真学习的时刻被记住', compact: true },
  'feature-pages/checkin-edit/index': { scene: 'desk', title: '把今天的收获写得更完整', subtitle: '认真记录，也可以慢慢修改', compact: true },
};

/** Peach-soda keeps the same scene keys (layout parity) but softer copy. */
const PEACH_SODA_COPY: Partial<Record<string, Pick<SceneSpec, 'title' | 'subtitle'>>> = {
  'pages/circles/index': { title: '让坚持冒个泡', subtitle: '在这里，遇见同好' },
  'pages/profile/index': { title: '今天也要冒泡泡', subtitle: '把日子过成喜欢的模样' },
  'pages/themes/index': { title: '换一杯心情汽水', subtitle: '挑选属于你的日常配色' },
  'pages/login/index': { title: '易合打卡', subtitle: '让坚持冒个泡' },
};

export function pageThemeScene(route?: string, themeId?: string): SceneSpec {
  const base = PAGE_THEME_SCENES[route || ''] || { scene: 'journal', title: '每一天，都有小进步', subtitle: '一起记录，一起成长', compact: true };
  if (themeId === 'peach-soda') {
    const copy = PEACH_SODA_COPY[route || ''];
    if (copy) return { ...base, ...copy };
  }
  return base;
}
