import type { HelpArticleDetail, HelpArticleSummary, HelpCategory } from './help';

type HelpEntry = Pick<HelpArticleDetail, 'code' | 'title' | 'content' | 'keywords'> & {
  categoryCode: string;
};

const categoryNames: Array<[string, string]> = [
  ['GETTING_STARTED', '新手入门'],
  ['CREATE_ACTIVITY', '圈子与计划'],
  ['CHECKIN_FILES', '打卡与记录'],
  ['REMINDER_MAKEUP', '打卡提醒'],
  ['PRIVACY_ACCOUNT', '账号与隐私'],
  ['FAQ', '使用与求助'],
];

export const HELP_CATEGORIES: HelpCategory[] = categoryNames.map(([code, name], index) => ({
  id: code,
  code,
  name,
  displayOrder: (index + 1) * 10,
}));

const entries: HelpEntry[] = [
  {
    code: "START_LOGIN",
    categoryCode: "GETTING_STARTED",
    title: "第一次使用，怎样开始打卡？",
    content: "登录后，先在底部「圈子」页找到想参加的圈子。可以浏览「推荐圈子」、点击搜索图标查找，或打开伙伴分享的邀请。\n加入圈子后，依次进入「计划」→选择计划→选择活动，查看活动时间和参与要求，再点击打卡按钮完成记录。\n「我的」可修改头像和昵称，也可进入「账号与安全」「打卡与消息提醒」和「帮助」。普通打卡无需绑定手机号。",
    keywords: ["登录", "新手", "首页", "开始", "流程"],
  },
  {
    code: "START_STRUCTURE",
    categoryCode: "GETTING_STARTED",
    title: "圈子、计划和活动分别是什么？",
    content: "圈子是一起参与打卡的伙伴空间；计划用来组织一个阶段的目标；活动是实际提交打卡的地方。\n查找入口：底部「圈子」→选择圈子→「计划」→选择计划→「计划内活动」。查看要求、提交打卡和设置个人提醒，都需要先打开具体活动。",
    keywords: ["圈子", "计划", "活动", "入口"],
  },
  {
    code: "START_GUIDE",
    categoryCode: "GETTING_STARTED",
    title: "跳过新手引导后，在哪里找操作说明？",
    content: "跳过引导不会影响后续使用。想重新练习，可在「我的」→「帮助」打开「新手练习室」。进入「我的」→「帮助」，点击分类查看问题，或输入关键词后点击「搜索」。\n例如，想了解加入流程可搜索「加入」，收不到通知可搜索「提醒」。需要人工协助时，点击帮助页底部的「联系小程序客服」。",
    keywords: ["引导", "跳过", "帮助", "搜索"],
  },
  {
    code: "GROUP_JOIN",
    categoryCode: "CREATE_ACTIVITY",
    title: "怎样查找并加入圈子？",
    content: "在「圈子」页浏览推荐，或点击搜索图标查找圈子；也可以打开邀请链接或通过邀请码进入邀请流程。\n推荐列表不展示私有圈子；打开私有圈详情且尚未加入时，会提示「需邀请加入」。\n打开圈子详情后，按页面提示加入：允许直接加入的圈子可直接成为成员；需要审核的圈子须提交申请，显示「申请审核中」时请等待圈主处理。\n加入圈子后，若活动仅限受邀成员，还需通过活动邀请加入该活动。",
    keywords: ["圈子", "加入", "搜索", "邀请", "邀请码", "审核"],
  },
  {
    code: "GROUP_CREATE",
    categoryCode: "CREATE_ACTIVITY",
    title: "怎样创建圈子并开始组织打卡？",
    content: "在「圈子」页的「我的圈子」区域点击「新建圈子」，填写名称、简介，按需添加标签和封面，选择加入方式后创建。\n进入圈子详情，点击「计划」→「添加计划」。创建计划后，在计划详情的「计划内活动」区域点击「新建活动」，设置打卡要求。\n管理入口会根据身份显示；没有相应入口时，请联系圈主协助。",
    keywords: ["创建", "新建圈子", "圈主", "个人活动"],
  },
  {
    code: "PLAN_CREATE",
    categoryCode: "CREATE_ACTIVITY",
    title: "计划和活动创建后，为什么还不能打卡？",
    content: "创建后请分别检查计划和活动的状态。草稿用于确认资料和规则，需要完成相应发布操作后再参与。\n发布计划不会自动发布计划内的活动。请进入具体活动，确认活动已发布，且当前处于允许打卡的日期和时段。\n组织者可在活动创建页设置日期、每日打卡次数、允许上传的附件，以及「圈内打卡」「打卡互动」等选项。发布后时间规则会锁定，请在发布前核对。",
    keywords: ["计划", "活动", "草稿", "发布", "次数", "时间规则"],
  },
  {
    code: "ACTIVITY_RULE",
    categoryCode: "CREATE_ACTIVITY",
    title: "已加入圈子，为什么活动仍不能打卡？",
    content: "先查看活动详情中的状态、活动时间、参与模式和打卡按钮旁的提示。\n① 活动未开始、已结束，或当前不在允许的打卡时段内，需按活动时间参与。\n② 仅限受邀成员的活动，需要活动创建者邀请；加入圈子不等于加入该活动。\n③ 当天打卡次数已用完时，不能继续提交。\n请根据页面的具体原因处理；仍无法确认时，可向圈主或小程序客服求助。",
    keywords: ["不能打卡", "资格", "成员", "已打卡", "上限", "邀请"],
  },
  {
    code: "GROUP_LEAVE",
    categoryCode: "CREATE_ACTIVITY",
    title: "怎样退出圈子？圈主可以直接退出吗？",
    content: "打开圈子详情，页面底部会按身份显示「退出圈子」或「解散圈子」。操作前请仔细阅读确认提示。\n圈主看到的是「解散圈子」，请勿把它当作普通成员的退出操作。退出或解散后，活动参与和内容查看权限可能变化。",
    keywords: ["退出圈子", "解散", "圈主"],
  },
  {
    code: "CHECKIN_SUBMIT",
    categoryCode: "CHECKIN_FILES",
    title: "怎样提交一条打卡？",
    content: "进入活动详情，查看活动要求后点击打卡按钮。按页面填写打卡标题、描述，并添加活动允许的图片、文件或音频；标记为必填的内容需要完成。\n等待所有附件上传完成，确认页面没有缺项或失败提示，再提交。看到「打卡成功」后，可点击「查看详情」核对内容。\n如果提交结果尚未确认，请先查看记录或按页面提示确认结果，避免连续重复提交。",
    keywords: ["提交", "打卡", "标题", "描述", "成功", "重复"],
  },
  {
    code: "CHECKIN_UPLOAD",
    categoryCode: "CHECKIN_FILES",
    title: "图片、文件或音频上传失败怎么办？",
    content: "先检查网络，保持小程序打开，等待附件完成上传。如果出现失败提示，按页面提供的操作重试，或移除失败附件后重新添加。\n确认活动允许该类附件，且文件数量、大小和格式符合页面限制；也可换一张图片或较小的文件排查。\n附件仍在上传或上传失败时，请先处理附件再提交。已提交记录的附件无法打开时，可刷新详情后重试。",
    keywords: ["上传失败", "图片", "文件", "音频", "录音", "附件", "重试"],
  },
  {
    code: "CHECKIN_EDIT",
    categoryCode: "CHECKIN_FILES",
    title: "打卡后怎样修改、删除或查看修改历史？",
    content: "打开自己的打卡详情，点击打卡内容区域的「编辑」，在允许的编辑时间内修改并保存；点击「历史」可查看记录版本。\n删除前请确认对象：本人删除的打卡在 7 天内可按详情页提示恢复；恢复会重新占用原打卡所属日期的次数，原日期已达上限时可能无法恢复。\n管理者删除他人记录属于作废，需填写原因，不能按本人删除流程恢复。能否操作，以详情页显示的入口和提示为准。",
    keywords: ["编辑", "修改", "删除", "恢复", "历史", "版本", "7天"],
  },
  {
    code: "CHECKIN_FIND",
    categoryCode: "CHECKIN_FILES",
    title: "在哪里查找以前的打卡？",
    content: "进入原圈子或活动的详情页，在打卡列表中切换「今日」和「动态」：查看当天内容用「今日」，查找往期记录可切换「动态」并继续向下浏览。\n点击记录可打开详情，查看文字和附件；记录详情中的「历史」用于查看该条记录的修改版本。\n记录所属日期以页面显示的业务日为准。找不到时，请先确认圈子、活动和当前查看范围是否正确。",
    keywords: ["记录", "历史记录", "今日", "动态", "业务日", "找不到"],
  },
  {
    code: "CHECKIN_VIEW",
    categoryCode: "CHECKIN_FILES",
    title: "为什么看不到伙伴的打卡或不能互动？",
    content: "圈子成员身份、活动参与范围和互看规则都会影响能看到的内容，请先查看页面提示。能进入圈子，不代表可以查看所有活动的记录和附件。\n活动未开放「打卡互动」或当前没有操作权限时，点赞、评论等入口可能不可用。\n自己的记录或附件加载失败时，可重新加载；持续失败时，请向客服提供活动名称、记录日期和页面提示。",
    keywords: ["看不到", "权限", "互看", "圈内打卡", "打卡互动", "点赞", "评论"],
  },
  {
    code: "REMINDER_SET",
    categoryCode: "REMINDER_MAKEUP",
    title: "怎样设置个人打卡提醒？",
    content: "打开已发布活动的个人提醒设置，开启「启用个人提醒」，选择提醒时刻和提醒日，再点击「保存提醒设置」。\n出现微信订阅申请时，需选择允许，提醒才能使用可用的订阅次数。保存设置不代表以后每天都能无限收到通知。\n进入「我的」→「打卡与消息提醒」，可查看「我的个人提醒」、微信提醒可用次数和最近发送情况。",
    keywords: ["提醒", "个人提醒", "设置", "星期", "提醒日", "订阅"],
  },
  {
    code: "REMINDER_MISSING",
    categoryCode: "REMINDER_MAKEUP",
    title: "设置了提醒，为什么没收到微信通知？",
    content: "进入「我的」→「打卡与消息提醒」，先检查微信提醒可用次数和最近发送情况，再检查对应个人提醒是否启用、提醒日和时刻是否正确。\n同时确认是否关闭了消息接收、当天已打卡是否会跳过，以及活动是否结束或自己是否已失去参与资格。\n可用次数不足时，可在该页点击订阅按钮，并在微信提示中选择允许。实际送达还受微信订阅授权和平台投递情况影响。",
    keywords: ["收不到", "通知", "授权", "提醒", "额度", "可用次数"],
  },
  {
    code: "ACCOUNT_PHONE",
    categoryCode: "PRIVACY_ACCOUNT",
    title: "打卡必须绑定手机号吗？怎样绑定或解绑？",
    content: "普通打卡无需绑定手机号。需要管理手机号时，进入「我的」→「账号与安全」，查看当前绑定状态，再按需点击「绑定微信手机号」「换绑」或「解绑」。\n手机号用于需要联系或身份核验的功能。如果操作受当前身份或规则限制，请按页面说明处理。",
    keywords: ["手机号", "绑定", "换绑", "解绑"],
  },
  {
    code: "ACCOUNT_DELETE",
    categoryCode: "PRIVACY_ACCOUNT",
    title: "退出登录和注销账号有什么区别？",
    content: "「我的」页底部的「退出登录」只结束当前登录状态，之后可以重新登录。\n「我的」→「账号与安全」中的「注销账号」会立即生效且不可恢复；再次使用同一微信登录会创建新账号，不会合并旧数据。\n注销前，页面会检查是否有需要先处理的圈子或平台职责。请先处理列出的事项，并确认理解注销后果后再提交。",
    keywords: ["退出登录", "注销", "账号", "恢复"],
  },
  {
    code: "ACCOUNT_LOCATION",
    categoryCode: "PRIVACY_ACCOUNT",
    title: "打卡为什么会请求录音或位置权限？",
    content: "主动录音时，小程序会请求麦克风权限；如果打卡页面要求位置凭证，需按页面提示授权后获取位置。\n只在需要相应凭证时按提示操作。不要求位置的活动，无需为普通打卡提供位置。授权被拒后，可到微信的小程序设置中检查权限，再返回重试。\n隐私说明可从「我的」→「隐私与协议」查看。",
    keywords: ["位置", "定位", "录音", "麦克风", "授权", "隐私"],
  },
  {
    code: "FAQ_LEAVE",
    categoryCode: "FAQ",
    title: "退出圈子后，为什么找不到原来的记录？",
    content: "退出圈子不会直接删除既有打卡，但成员身份变化会影响记录的查看权限和活动参与资格。\n先确认是否还能进入原圈子或活动，并检查「动态」中的往期记录。如果已无权访问，或仍无法找到，请联系圈主或小程序客服，说明圈子、活动名称和大致打卡日期。",
    keywords: ["退出圈子", "历史记录", "找不到", "权限"],
  },
  {
    code: "FAQ_INBOX",
    categoryCode: "FAQ",
    title: "站内信在哪里查看？和微信提醒有什么区别？",
    content: "点击「圈子」页顶部的站内信图标，可进入站内信查看消息；图标上的未读标记提示有新消息。\n微信提醒需要订阅授权和可用次数，可到「我的」→「打卡与消息提醒」检查。查看站内信和接收微信订阅通知是两个不同入口。",
    keywords: ["站内信", "未读", "消息", "通知"],
  },
  {
    code: "FAQ_THEME",
    categoryCode: "FAQ",
    title: "怎样修改头像昵称或切换页面主题？",
    content: "进入「我的」，点击个人资料区域修改头像和昵称，完成后保存。\n需要更换页面外观时，进入「我的」→「切换主题」，按页面操作选择喜欢的主题。",
    keywords: ["头像", "昵称", "资料", "主题", "外观"],
  },
  {
    code: "FAQ_SERVICE",
    categoryCode: "FAQ",
    title: "页面报错或遇到问题，怎样联系客服？",
    content: "加载失败时，可先检查网络，再点击页面上的「重新加载」或「重试」。涉及提交、删除等操作时，若提示结果未确认，请先按页面提示确认上次结果。\n仍需协助时，进入「我的」→「帮助」，点击底部「联系小程序客服」，打开微信客服会话。\n请提供圈子或活动名称、操作步骤、发生时间和报错提示；可附相关截图，注意遮挡手机号等个人信息。",
    keywords: ["客服", "反馈", "人工", "联系", "报错", "加载失败"],
  },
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
