# 蜜桃汽水主题视觉验收

已完成 39 个注册页面、27 个补充视图（含长页面底部和弹层等状态）的微信原生渲染检查，并保存 3 个其他主题的对照截图。最终报告完成标记为 true，未捕获运行时异常或卡片横向溢出。

## 验收范围

使用微信开发者工具原生 WXML/WXSS 渲染器，视口 390×844。测试工程使用与当前源码逐字节一致的页面模板、样式和组件，注入隔离展示数据，并停用页面业务操作。因此本记录是视觉验收，不代表后端、权限、真实用户数据或完整交互流程验收，也不覆盖所有设备尺寸。

参考为 `docs/peach-soda-design-v3` 中确认的小字号设计。实际页面保持项目既有业务结构、菜单和功能；不加入设计图中项目尚未提供的功能。

## 本轮修复

- 重做两枚选中导航图标：我的为蜜桃吉祥物，汽水圈为同系列蜜桃和薄荷气泡组合；两者均突出白色导航胶囊顶部，保留宽扁浅粉选中区域。
- 圈子首页统一紧凑封面、推荐列表和薄荷加入按钮；检查 1、2、4 个圈子及横向滚动状态。
- 修正主题预览插画被压扁、登录插画未显示的问题，仅蜜桃主题使用专属图片与缩放方式。
- 修正账号信息重复边框、提醒设置嵌套边框、消息未读颜色、帮助文本换行、运营按钮拥挤等问题。
- 修正计划日期和编辑表单布局、活动信息标签换行、搜索结果布局，以及结束或退出类按钮的危险操作配色。

## 隔离与校验

新增样式受 `.cartoon-theme--peach-soda` 或 `.tabbar--peach-soda` 限定。登录插画与主题预览缩放采用明确的蜜桃条件分支。

相对于本轮验收前快照：164 份应用 TypeScript 文件、613 个其他主题样式及资源保持不变，39 个页面原业务模板结构和事件绑定保持一致。仅允许的蜜桃呈现文件发生变化，无额外变动。详见 [隔离报告](isolation.json)。

27 项相关测试通过，包含主题隔离、主题切换、导航资源及 WXML/WXSS 原生编译；96 个样式文件编译通过，TypeScript 类型检查通过。详见 [机器验收报告](report.json)。

## 图标资源

选中图标源文件：`assets/peach-soda/nav-mine.webp`、`assets/peach-soda/nav-circles.webp`；导航使用相应的 128×128 透明 PNG。通过 `scripts/generate-peach-soda-tab-icons.cjs` 可重新生成。

生成方式为 ImageGen 透明背景插画，提示方向：柔和蜜桃粉、通透汽水质感、绿色叶片、圆润小手和脚、可爱表情；汽水圈加入同风格薄荷气泡伙伴，保持两枚图标同一系列。图标不含文字。生成后仅做尺寸压缩及资源导出。

## 截图索引

### 页面主视图

- [pages/circles/index](01-circles.png)
- [pages/profile/index](02-profile.png)
- [pages/themes/index](03-themes.png)
- [pages/profile-edit/index](04-profile-edit.png)
- [pages/login/index](05-login.png)
- [pages/account/index](06-account.png)
- [pages/notifications/index](07-notifications.png)
- [pages/personal-reminder/index](08-personal-reminder.png)
- [pages/inbox/index](09-inbox.png)
- [pages/help/index](10-help.png)
- [pages/help-article/index](11-help-article.png)
- [pages/onboarding-guide/index](12-onboarding-guide.png)
- [pages/platform-ops/index](13-platform-ops.png)
- [pages/platform-reports/index](14-platform-reports.png)
- [pages/platform-help/index](15-platform-help.png)
- [pages/group-create/index](16-group-create.png)
- [pages/group-detail/index](17-group-detail.png)
- [pages/group-search/index](18-group-search.png)
- [pages/my-circles/index](19-my-circles.png)
- [pages/group-edit/index](20-group-edit.png)
- [pages/plan-list/index](21-plan-list.png)
- [pages/group-members/index](22-group-members.png)
- [pages/plan-create/index](23-plan-create.png)
- [pages/plan-detail/index](24-plan-detail.png)
- [pages/activity-entry/index](25-activity-entry.png)
- [pages/invite/index](26-invite.png)
- [pages/invite-create/index](27-invite-create.png)
- [pages/checkin-versions/index](28-checkin-versions.png)
- [pages/legal/index](29-legal.png)
- [pages/service-agreement/index](30-service-agreement.png)
- [pages/privacy-policy/index](31-privacy-policy.png)
- [pages/completion-leaderboard/index](32-completion-leaderboard.png)
- [pages/member-checkins/index](33-member-checkins.png)
- [pages/member-checkin-detail/index](34-member-checkin-detail.png)
- [feature-pages/activity-create/index](35-activity-create.png)
- [feature-pages/activity-detail/index](36-activity-detail.png)
- [feature-pages/checkin-detail/index](37-checkin-detail.png)
- [feature-pages/checkin-submit/index](38-checkin-submit.png)
- [feature-pages/checkin-edit/index](39-checkin-edit.png)

### 补充视图

- [long page bottom](06-account-bottom.png)
- [long page bottom](16-group-create-bottom.png)
- [long page bottom](17-group-detail-bottom.png)
- [long page bottom](20-group-edit-bottom.png)
- [long page bottom](27-invite-create-bottom.png)
- [long page bottom](28-checkin-versions-bottom.png)
- [long page bottom](30-service-agreement-bottom.png)
- [long page bottom](31-privacy-policy-bottom.png)
- [long page bottom](35-activity-create-bottom.png)
- [long page bottom](36-activity-detail-bottom.png)
- [long page bottom](38-checkin-submit-bottom.png)
- [long page bottom](39-checkin-edit-bottom.png)
- [members-applications](members-applications.png)
- [inbox-selection](inbox-selection.png)
- [invite-result](invite-result.png)
- [invite-picker](invite-picker.png)
- [checkin-comments](checkin-comments.png)
- [account-error](account-error.png)
- [long page bottom](03-themes-bottom.png)
- [long page bottom](24-plan-detail-bottom.png)
- [plan-calendar](plan-calendar.png)
- [plan-edit](plan-edit.png)
- [search-empty](search-empty.png)
- [circles-one](circles-one.png)
- [circles-two](circles-two.png)
- [circles-four](circles-four.png)
- [circles-scroll](circles-scroll.png)

### 其他主题对照

- [grow-together](grow-together-profile.png)
- [mint](mint-profile.png)
- [rose](rose-profile.png)

