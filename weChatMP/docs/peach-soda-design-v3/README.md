# 蜜桃汽水 V3 · 小字号全页面设计

状态：等待用户确认设计。本轮只新增图片、设计规格与审阅记录，没有修改任何主题代码、功能或业务逻辑。

## 用户确认的方向

保留蜜桃汽水整体风格；面向年轻用户缩小文字和图标；只调整样式，沿用现有业务功能。导航选中态以用户本轮附图为唯一参考。

## 实施时的尺寸规范

以375px宽屏为基准：页面标题20px（40rpx），模块标题16px（32rpx），菜单/正文14px（28rpx），辅助文字12px（24rpx），底栏标签11px（22rpx）。菜单图标18px（36rpx），普通图标16px（32rpx），底栏普通图标22px（44rpx），我的选中蜜桃32px（64rpx）。文字缩小，触控区域仍不小于44px。PNG为视觉示意，最终代码采用这些明确尺寸，不从图片反推字号。

## 底栏

白色悬浮宽胶囊，浅玫瑰细边，当前项宽扁浅粉胶囊。汽水圈选中为无脸彩色蜜桃；我的未选中为灰褐笑脸轮廓。我的选中为有脸蜜桃吉祥物探出胶囊顶部；汽水圈未选中为灰褐桃子轮廓。只保留现有两个tab，根页面显示，子页不显示。

## 业务约束与图像校对

本批按39页现有模板文字结构重新生成。图片不替代现有WXML/TS中的业务规格；条件展示、校验、权限、订阅、字段和文案均以现有代码为准。示例数据不是新增指标；仅出现于图中的新操作不能实施。

仍需校正的生成偏差：

- 01：身份卡示例同时出现小桃与登录按钮、退出按钮，状态不一致；须按实际登录条件展示。圈子页也不能混合访客引导与已登录卡片。普通用户不显示平台运营入口。
- 02：主题选项名称和数量有生成虚构，应保留现有APP_THEMES。头像、用户名和简介字数上限均按代码，不能采用图中随意数字。账号设置入口、注销中状态须遵循原有条件展示。
- 03：个人提醒的示例提示不能承诺必达；帮助搜索和文章状态等已有功能不可省略。站内信多选时按现有逻辑展示删除操作。
- 04：搜索输入框在生成图中遗漏，必须保留现有搜索输入与操作；圈子详情误将圈主编辑与未加入按钮同时显示，按成员角色拆分状态；图片尺寸、文件限制及退出入口以实际代码为准。
- 05：计划的数量、封面、创建发布按钮名称等属于示例，实施保持现有数据字段和操作文案。
- 06：活动详情的去打卡、邀请等主操作在首屏图中遗漏，实施必须保留；创建活动页仅首屏，下半屏原有提醒、书本等表单区域保持完整。
- 07：待确认操作提示只在pendingAction条件下显示。提交页的附件入口、保存草稿等不能省略；位置凭证是否必填依活动规则。详情中的关闭按钮是浮层条件内容，不可当作页面永久按钮。历史附件与变更原因沿用现有数据。
- 08：成员记录不保留图中额外书签操作；加载态不能和已加载内容同时展示；邀请条件、分享方式生成结果与权限均保持现有逻辑。图中的二维码仅示意，不使用。
- 09：协议日期和正文占位在实施时必须恢复项目正式文本。
- 10：平台运营图中多出的平台配置入口不实施；加载态与内容不能同时展示；角色与动作继续遵循现有权限。

上述项目均是图片校对项，不是业务变更建议。只有视觉样式可进入后续主题实施。

## 图片索引

### 01-核心入口

[查看设计图](./01-核心入口.png)

1. `pages/circles/index`
2. `pages/profile/index`
3. `pages/login/index`
4. `pages/onboarding-guide/index`

### 02-个人设置

[查看设计图](./02-个人设置.png)

1. `pages/themes/index`
2. `pages/profile-edit/index`
3. `pages/account/index`
4. `pages/notifications/index`

### 03-消息与帮助

[查看设计图](./03-消息与帮助.png)

1. `pages/personal-reminder/index`
2. `pages/inbox/index`
3. `pages/help/index`
4. `pages/help-article/index`

### 04-圈子发现

[查看设计图](./04-圈子发现.png)

1. `pages/group-search/index`
2. `pages/my-circles/index`
3. `pages/group-detail/index`
4. `pages/group-create/index`

### 05-圈子管理与计划

[查看设计图](./05-圈子管理与计划.png)

1. `pages/group-edit/index`
2. `pages/group-members/index`
3. `pages/plan-list/index`
4. `pages/plan-create/index`

### 06-计划与活动

[查看设计图](./06-计划与活动.png)

1. `pages/plan-detail/index`
2. `pages/activity-entry/index`
3. `feature-pages/activity-create/index`
4. `feature-pages/activity-detail/index`

### 07-打卡流程

[查看设计图](./07-打卡流程.png)

1. `feature-pages/checkin-submit/index`
2. `feature-pages/checkin-edit/index`
3. `feature-pages/checkin-detail/index`
4. `pages/checkin-versions/index`

### 08-成员与邀请

[查看设计图](./08-成员与邀请.png)

1. `pages/member-checkins/index`
2. `pages/member-checkin-detail/index`
3. `pages/invite/index`
4. `pages/invite-create/index`

### 09-排行与协议

[查看设计图](./09-排行与协议.png)

1. `pages/completion-leaderboard/index`
2. `pages/legal/index`
3. `pages/service-agreement/index`
4. `pages/privacy-policy/index`

### 10-平台运营

[查看设计图](./10-平台运营.png)

1. `pages/platform-ops/index`
2. `pages/platform-reports/index`
3. `pages/platform-help/index`

## 生成方式

使用内置image_gen，参考用户附图；提示词基础规范与逐页模板摘要在prompts.json。保留V2原稿，此版本独立存放。覆盖39个注册页面的主要状态/首屏，不是所有弹层与异常状态的逐状态设计。

