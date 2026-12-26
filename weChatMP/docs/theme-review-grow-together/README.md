# 「一起长大」卡通主题 · 页面确认稿

状态：待确认。此次只新增本目录中的设计预览文件，未将主题接入小程序。

## 参考风格

已查看桌面参考文件夹中的23张JPG截图。参考主题的共同特征为奶油纸底、手绘黑描边、鹅黄主色、珊瑚粉/鼠尾草绿/雾蓝辅助色，圆角卡片、笔刷下划线、贴纸式图标，以及探出卡片边缘的角色和底部生活场景。部分截图为相同页面或主题的重复视角。

本方案延续这套视觉语言，使用原创的「嫩芽小熊 + 小黄啾」角色。页面装饰按业务场景变化：圈子是共读花园，计划是手账，打卡是书桌，提醒是闹钟与邮局，排行是庆祝舞台。正文、表单输入、危险操作和协议阅读区保持清晰留白。

## 范围与读图说明

以当前 app.json 的实际注册路由为准：34个主包页面、5个分包页面，共39页。仓库里尚有未注册的旧页面，本轮不为这些历史文件新增可访问入口。

每页提供独立的竖版首屏效果图。长表单和长文页面展示首屏布局，不代表全部滚动内容已在一张图中展开。图中文字、日期、人数、头像、附件和小程序码区域均为设计示例；实施时保留真实业务数据、权限与原文。生成图用于确认视觉方向，细小文字可能存在生成偏差，最终实现以现有代码与产品文案为准。

## 主题约定

- 配色：纸底 #FFFBEB、墨色 #29251F、鹅黄 #F5D985、珊瑚粉 #E99483、鼠尾草绿 #B8CCA0、雾蓝 #B8CDE1。
- 图形：轻微不规则描边、扁平柔和色块、圆角纸卡、胶带、回形针、嫩芽、花朵、脚印与星星。
- 角色：小熊可阅读、写字、种花、送信、拿闹钟、举放大镜、护盾与奖杯；小黄啾作为陪伴角色。
- 装饰层：顶部场景插画、卡片角标、功能图标、页面底部小景；保证输入和点击区域无遮挡。
- 导航：保留「圈子 / 我的」两个主入口。其他页面采用返回导航。
- 字体：标题有温暖手账感，正文采用易读的系统中文字体；不把手写感强加到协议和表单正文。

## 逐页效果图

### 01 · 圈子

路由：`pages/circles/index`

![圈子效果图](./01-circles.png)

### 02 · 我的

路由：`pages/profile/index`

![我的效果图](./02-profile.png)

### 03 · 切换主题

路由：`pages/themes/index`

![切换主题效果图](./03-themes.png)

### 04 · 个人信息

路由：`pages/profile-edit/index`

![个人信息效果图](./04-profile-edit.png)

### 05 · 登录

路由：`pages/login/index`

![登录效果图](./05-login.png)

### 06 · 账号与安全

路由：`pages/account/index`

![账号与安全效果图](./06-account.png)

### 07 · 打卡与消息提醒

路由：`pages/notifications/index`

![打卡与消息提醒效果图](./07-notifications.png)

### 08 · 个人打卡提醒

路由：`pages/personal-reminder/index`

![个人打卡提醒效果图](./08-personal-reminder.png)

### 09 · 站内信

路由：`pages/inbox/index`

![站内信效果图](./09-inbox.png)

### 10 · 帮助中心

路由：`pages/help/index`

![帮助中心效果图](./10-help.png)

### 11 · 帮助详情

路由：`pages/help-article/index`

![帮助详情效果图](./11-help-article.png)

### 12 · 新手引导

路由：`pages/onboarding-guide/index`

![新手引导效果图](./12-onboarding.png)

### 13 · 平台运营

路由：`pages/platform-ops/index`

![平台运营效果图](./13-platform-ops.png)

### 14 · 内容举报

路由：`pages/platform-reports/index`

![内容举报效果图](./14-platform-reports.png)

### 15 · 帮助内容

路由：`pages/platform-help/index`

![帮助内容效果图](./15-platform-help.png)

### 16 · 创建圈子

路由：`pages/group-create/index`

![创建圈子效果图](./16-group-create.png)

### 17 · 圈子详情

路由：`pages/group-detail/index`

![圈子详情效果图](./17-group-detail.png)

### 18 · 搜索圈子

路由：`pages/group-search/index`

![搜索圈子效果图](./18-group-search.png)

### 19 · 我的圈子

路由：`pages/my-circles/index`

![我的圈子效果图](./19-my-circles.png)

### 20 · 编辑圈子资料

路由：`pages/group-edit/index`

![编辑圈子资料效果图](./20-group-edit.png)

### 21 · 圈子计划

路由：`pages/plan-list/index`

![圈子计划效果图](./21-plan-list.png)

### 22 · 圈子成员

路由：`pages/group-members/index`

![圈子成员效果图](./22-group-members.png)

### 23 · 创建计划

路由：`pages/plan-create/index`

![创建计划效果图](./23-plan-create.png)

### 24 · 计划详情

路由：`pages/plan-detail/index`

![计划详情效果图](./24-plan-detail.png)

### 25 · 创建活动

路由：`pages/activity-entry/index`

![创建活动效果图](./25-activity-entry.png)

### 26 · 加入邀请

路由：`pages/invite/index`

![加入邀请效果图](./26-invite.png)

### 27 · 创建邀请

路由：`pages/invite-create/index`

![创建邀请效果图](./27-invite-create.png)

### 28 · 打卡记录

路由：`pages/checkin-versions/index`

![打卡记录效果图](./28-checkin-versions.png)

### 29 · 隐私与协议

路由：`pages/legal/index`

![隐私与协议效果图](./29-legal.png)

### 30 · 服务协议

路由：`pages/service-agreement/index`

![服务协议效果图](./30-service-agreement.png)

### 31 · 隐私政策

路由：`pages/privacy-policy/index`

![隐私政策效果图](./31-privacy-policy.png)

### 32 · 圈内排行

路由：`pages/completion-leaderboard/index`

![圈内排行效果图](./32-completion-leaderboard.png)

### 33 · 成员打卡

路由：`pages/member-checkins/index`

![成员打卡效果图](./33-member-checkins.png)

### 34 · 打卡详情

路由：`pages/member-checkin-detail/index`

![打卡详情效果图](./34-member-checkin-detail.png)

### 35 · 创建活动

路由：`feature-pages/activity-create/index`

![创建活动效果图](./35-activity-create.png)

### 36 · 活动详情

路由：`feature-pages/activity-detail/index`

![活动详情效果图](./36-activity-detail.png)

### 37 · 打卡记录

路由：`feature-pages/checkin-detail/index`

![打卡记录效果图](./37-checkin-detail.png)

### 38 · 提交打卡

路由：`feature-pages/checkin-submit/index`

![提交打卡效果图](./38-checkin-submit.png)

### 39 · 编辑打卡

路由：`feature-pages/checkin-edit/index`

![编辑打卡效果图](./39-checkin-edit.png)

## 确认方式

可按页码反馈，例如「整体方向通过，01装饰再多一点，02减少黄色，38输入区加高」。确认整体配色、角色、装饰密度与重点页布局后，再实施主题令牌、独立插画素材、图标和页面样式。

生成方式：内置 image_gen。完整公共提示词及每页补充提示词见 manifest.json。本目录是预览稿，整张效果图不会作为小程序页面背景直接铺入。

