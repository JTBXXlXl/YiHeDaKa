import type { HelpArticleDetail, HelpArticleSummary, HelpCategory } from './help';

type HelpEntry = Pick<HelpArticleDetail, 'code' | 'title' | 'content' | 'keywords'> & {
  categoryCode: string;
};

const categoryNames: Array<[string, string]> = [
  ['GETTING_STARTED', '开始使用'],
  ['CREATE_ACTIVITY', '圈子与活动'],
  ['CHECKIN_FILES', '打卡与附件'],
  ['REMINDER_MAKEUP', '通知与补卡'],
  ['PRIVACY_ACCOUNT', '账号与隐私'],
  ['FAQ', '常见问题'],
];

export const HELP_CATEGORIES: HelpCategory[] = categoryNames.map(([code, name], index) => ({
  id: code,
  code,
  name,
  displayOrder: (index + 1) * 10,
}));

const entries: HelpEntry[] = [
  { code: 'START_LOGIN', categoryCode: 'GETTING_STARTED', title: '第一次使用，要先做什么？', content: '先用微信登录。登录后可在「我的」完善头像和昵称，再创建个人活动，或通过圈子邀请加入活动。首页用于查看当前可参与的内容和进度。\n普通打卡无需绑定手机号；需要帮助时，从「我的」进入「帮助」，页面底部可联系小程序客服。', keywords: ['登录', '新手', '首页'] },
  { code: 'START_GUIDE', categoryCode: 'GETTING_STARTED', title: '跳过新手引导后还能看帮助吗？', content: '可以。跳过引导不会影响账号和打卡。之后从「我的」打开「帮助」，按分类查找，或输入关键词搜索。', keywords: ['引导', '跳过', '帮助'] },
  { code: 'GROUP_JOIN', categoryCode: 'CREATE_ACTIVITY', title: '怎样加入圈子或活动？', content: '通过圈子邀请链接或邀请码进入加入流程；如果圈子设置了审核，须等待通过。加入圈子后，如活动仅对受邀成员开放，还需要成为该活动成员。\n遇到「请先加入圈子」或「须先成为活动成员」，请分别检查圈子成员资格和活动参与范围。', keywords: ['圈子', '加入', '邀请', '成员'] },
  { code: 'GROUP_CREATE', categoryCode: 'CREATE_ACTIVITY', title: '个人活动和圈子活动有什么区别？', content: '个人活动由自己创建和管理。圈子活动面向符合规则的圈成员；圈主可以管理圈子事务。是否能参与某项活动，以该活动的成员范围、邀请和时间规则为准。', keywords: ['个人活动', '圈子活动', '创建'] },
  { code: 'ACTIVITY_RULE', categoryCode: 'CREATE_ACTIVITY', title: '为什么活动里不能打卡？', content: '先检查活动是否已开始、是否已结束，以及自己是否具有参与资格。部分活动仅对受邀成员开放；打卡次数和提交时间也受活动规则限制。\n如果页面给出具体提示，请以该提示为准；仍无法判断时，可在帮助页底部联系小程序客服。', keywords: ['不能打卡', '时间', '规则', '次数'] },
  { code: 'CHECKIN_SUBMIT', categoryCode: 'CHECKIN_FILES', title: '提交打卡前要检查什么？', content: '按页面要求填写内容并选择允许的附件。图片、文件或录音应显示上传完成后再提交；仍在上传或失败的附件不能随打卡提交。\n如果活动要求位置、录音等内容，需按活动规则完成相应步骤。提交次数和附件上限以页面提示为准。', keywords: ['提交', '打卡', '附件', '录音'] },
  { code: 'CHECKIN_UPLOAD', categoryCode: 'CHECKIN_FILES', title: '图片或录音上传失败怎么办？', content: '请保持小程序打开并检查网络，点击失败附件的重试操作。确认文件类型、数量和大小符合页面限制；换一张图片或较小文件也可排查文件本身的问题。\n只有附件显示上传完成，才能提交或保存。若记录已经提交但图片仍无法打开，请联系小程序客服，说明记录所在活动和大致提交时间。', keywords: ['上传失败', '图片', '录音', '重试'] },
  { code: 'CHECKIN_EDIT', categoryCode: 'CHECKIN_FILES', title: '打卡提交后能修改或删除吗？', content: '在记录详情中打开编辑入口。本人打卡在允许的时间内可修改；是否显示编辑按钮，以记录状态和页面提示为准。\n本人删除的记录可在 7 天内按页面提示恢复，恢复时会重新占用原业务日额度。管理者作废的记录不适用本人恢复流程。', keywords: ['编辑', '删除', '恢复', '7天'] },
  { code: 'CHECKIN_VIEW', categoryCode: 'CHECKIN_FILES', title: '为什么看不到其他人的打卡或附件？', content: '活动的互看规则和成员身份会影响可见范围。即使能看到打卡，某些附件或录音也可能有单独的访问限制。\n如果是自己的附件无法打开，先刷新记录；仍有问题时联系小程序客服。', keywords: ['看不到', '权限', '附件', '录音'] },
  { code: 'REMINDER_SET', categoryCode: 'REMINDER_MAKEUP', title: '如何设置个人打卡提醒？', content: '从已发布的打卡活动详情进入「个人提醒」，设置提醒时刻和星期后保存；保存时会申请一次一次性订阅额度。加入活动、打卡、签到等操作也会自动申请。也可从「我的」→「打卡与消息提醒」查看规则和剩余次数。', keywords: ['提醒', '个人提醒', '星期'] },
  { code: 'REMINDER_MISSING', categoryCode: 'REMINDER_MAKEUP', title: '开启提醒后为什么没收到微信通知？', content: '请检查提醒是否启用、选择的星期和时刻、是否还有一次性订阅可用次数，以及是否设置了当天已打卡跳过。活动结束、退出圈子或失去参与资格时，也可能不再提醒。\n从「我的」→「打卡与消息提醒」可查看额度与最近发送情况；次数用完后，在加入或打卡时再次允许订阅即可。通知实际投递还受微信平台影响。', keywords: ['收不到', '提醒', '授权', '通知'] },
  { code: 'MAKEUP_APPLY', categoryCode: 'REMINDER_MAKEUP', title: '错过打卡后怎样补卡？', content: '只有活动允许补卡时才能申请。进入对应活动的补卡流程，选择需补的日期并提交申请；审核通过后，再按页面提示补交打卡。\n扫码签到与补卡是不同流程，不能用签到二维码代替补卡。', keywords: ['补卡', '申请', '审核', '扫码'] },
  { code: 'ACCOUNT_PHONE', categoryCode: 'PRIVACY_ACCOUNT', title: '普通打卡必须绑定手机号吗？', content: '不必。在「我的」→「账号与安全」可查看绑定状态，按需绑定、换绑或解绑微信手机号。手机号只用于需要联系或身份核验的功能；普通打卡无需绑定。\n如解绑受到当前身份或活动规则限制，页面会显示原因。', keywords: ['手机号', '绑定', '解绑', '换绑'] },
  { code: 'ACCOUNT_DELETE', categoryCode: 'PRIVACY_ACCOUNT', title: '退出登录和注销账号有什么区别？', content: '退出登录只结束当前登录状态，之后可重新登录。账号注销会立即生效且不可恢复；再次用同一微信登录会创建新账号，不会合并旧数据。\n从「我的」→「账号与安全」申请注销。提交前会检查是否存在需要先处理的圈子或平台职责，具体阻碍原因以页面提示为准。', keywords: ['退出登录', '注销', '恢复'] },
  { code: 'ACCOUNT_LOCATION', categoryCode: 'PRIVACY_ACCOUNT', title: '为什么打卡要获取位置？', content: '仅在活动规则要求位置时，打卡流程才会请求位置权限。请先确认活动要求，再按微信授权提示操作；如果拒绝授权，可能无法完成该项活动的打卡。\n普通不要求位置的活动，无需为打卡提供位置。', keywords: ['位置', '定位', '授权', '隐私'] },
  { code: 'FAQ_LEAVE', categoryCode: 'FAQ', title: '退出圈子后，原来的打卡还在吗？', content: '退出圈子不会直接删除既有记录，但当前可见范围会随着成员身份变化。若需要查找自己的记录，可先到历史记录查看；如果仍无法找到，请联系小程序客服并说明活动名称及大致日期。', keywords: ['退出圈子', '历史记录', '找不到'] },
  { code: 'FAQ_SERVICE', categoryCode: 'FAQ', title: '遇到问题怎样联系人工客服？', content: '从「我的」→「帮助」滑到页面底部，点击「联系小程序客服」，即可打开微信小程序客服会话。描述问题时，尽量提供操作步骤、出现时间和页面提示；不要发送密码或完整手机号。\n当前不使用反馈工单接单流程。', keywords: ['客服', '反馈', '人工', '联系'] },
];

export const HELP_ARTICLES: HelpArticleDetail[] = entries.map((entry, index) => ({
  id: `local-${entry.code}`,
  code: entry.code,
  categoryId: entry.categoryCode,
  title: entry.title,
  content: entry.content,
  keywords: entry.keywords,
  displayOrder: index + 1,
}));

export function listHelpArticles(categoryCode?: string, query?: string): HelpArticleSummary[] {
  const term = String(query || '').trim().toLocaleLowerCase();
  return HELP_ARTICLES.filter((article) =>
    (!categoryCode || article.categoryId === categoryCode) &&
    (!term || [article.title, article.content, ...(article.keywords || [])].some((part) => part.toLocaleLowerCase().includes(term))),
  );
}

export function getHelpArticle(id: string): HelpArticleDetail | undefined {
  return HELP_ARTICLES.find((article) => article.id === id);
}
