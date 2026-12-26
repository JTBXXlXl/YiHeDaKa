# 蜜桃汽水 V2 · 全页面视觉评审稿

状态：待用户确认。仅新增设计图片与说明，未写入主题或业务代码。

范围：app.json 注册的 39 个页面；每页一幅主要状态/首屏设计，合并为 10 张画板。不包含每个弹层、空状态、错误状态或长表单下半屏的逐状态定稿。

## 视觉方向

蜜桃粉与薄荷绿、奶油白实底卡片、浅玫瑰描边、深莓色标题、深色正文。蜜桃吉祥物与气泡集中在页头，正文区域优先可读性。表单页减少装饰；协议和运营页更克制。

## 使用与确认

按组打开 PNG 原图审阅。每组从左到右对应下面的路由顺序，画板内生成的数字不作为页面编号。请先确认配色、插画、卡片、排版与按钮风格，再逐页修订细节。尚未得到用户实施确认。

## 图片中的已知差异（实施前必须校正）

- 本批为内置 image_gen 生成的视觉提案。示例用户、数字、日期、正文不是生产数据；生成图不是业务规格。
- 01：我的页误带返回箭头，且菜单与实际菜单不完全一致；应保留实际页面全部菜单及权限控制。
- 02：账号注销的示例文案错误写成清空记录，实际应使用现有 accountDeletionCopy（打卡内容匿名保留）；提醒次数与开关仅示意，不代表订阅消息可无限推送或必达。主题分类需保持真实的简约/卡通分类与完整选项。
- 03：个人提醒页缺少返回箭头；文章和消息分类应使用现有数据与交互。
- 04：搜索圈子与我的圈子误带底部导航，实施时删除；搜索标题恢复页面名；封面原为可选，不能改成必填。标签选择及输入限制均按现有逻辑。
- 05：计划进度与成员数量为示例，只有现有接口支持的数据才可展示；计划内活动等入口按真实逻辑保留。
- 06：创建活动页并非完整长表单，仍需保留音频、提醒、绑定书本等原有区域；创建活动入口误画成两个操作，应保持实际单一直接创建入口。封面必填、大小限制等以现有代码为准。
- 07：详情页误加选择日期和累计天数，不作为新增需求；编辑原因、标题必填、附件数量/时长限制应按实际规则。删除后7天可恢复。版本附件不要重复展示。
- 08：成员记录示意中混入其他成员内容，真实页只能显示目标成员；邀请分享方式是否单选以现有代码为准。邀请圈子与活动的加入权限不可合并。
- 09：排行页缺返回箭头；示例累计数和用户排名须替换真实数据；协议目录与正文仅排版示意，正式文案沿用项目现有版本。
- 10：平台运营页缺返回箭头；屏蔽不等于删除，按钮语义需纠正；文章新建、发布分类管理等仅在现有功能及角色授权内保留，不因示意图新增功能。

## 分组与路由

### 01-核心入口

[打开设计图片](./01-核心入口.png)

1. `pages/circles/index`
2. `pages/profile/index`
3. `pages/login/index`
4. `pages/onboarding-guide/index`

### 02-个人设置

[打开设计图片](./02-个人设置.png)

1. `pages/themes/index`
2. `pages/profile-edit/index`
3. `pages/account/index`
4. `pages/notifications/index`

### 03-消息与帮助

[打开设计图片](./03-消息与帮助.png)

1. `pages/personal-reminder/index`
2. `pages/inbox/index`
3. `pages/help/index`
4. `pages/help-article/index`

### 04-圈子发现

[打开设计图片](./04-圈子发现.png)

1. `pages/group-search/index`
2. `pages/my-circles/index`
3. `pages/group-detail/index`
4. `pages/group-create/index`

### 05-圈子管理与计划

[打开设计图片](./05-圈子管理与计划.png)

1. `pages/group-edit/index`
2. `pages/group-members/index`
3. `pages/plan-list/index`
4. `pages/plan-create/index`

### 06-计划与活动

[打开设计图片](./06-计划与活动.png)

1. `pages/plan-detail/index`
2. `pages/activity-entry/index`
3. `feature-pages/activity-create/index`
4. `feature-pages/activity-detail/index`

### 07-打卡流程

[打开设计图片](./07-打卡流程.png)

1. `feature-pages/checkin-submit/index`
2. `feature-pages/checkin-edit/index`
3. `feature-pages/checkin-detail/index`
4. `pages/checkin-versions/index`

### 08-成员与邀请

[打开设计图片](./08-成员与邀请.png)

1. `pages/member-checkins/index`
2. `pages/member-checkin-detail/index`
3. `pages/invite/index`
4. `pages/invite-create/index`

### 09-排行与协议

[打开设计图片](./09-排行与协议.png)

1. `pages/completion-leaderboard/index`
2. `pages/legal/index`
3. `pages/service-agreement/index`
4. `pages/privacy-policy/index`

### 10-平台运营

[打开设计图片](./10-平台运营.png)

1. `pages/platform-ops/index`
2. `pages/platform-reports/index`
3. `pages/platform-help/index`

## 生成记录

使用内置 image_gen；原始概念与圈子/我的设计稿作为参考，后续画板以第一组为风格参考。基础提示词与每组页面要求保存在 prompts.json。所有图片均待确认，未覆盖原始设计稿。

