# 易合打卡微信学习打卡小程序

基于微信原生小程序与 TypeScript 的前端工程骨架，对应任务卡 `M1-FE-01`。

## 已包含

- 开发版、体验版、正式版环境自动映射
- 统一请求层：超时、断网、业务错误、401 与 requestId
- 轻量状态管理：应用状态与登录状态
- 三栏底部导航：首页、活动、我的；打卡记录从“我的”进入
- 首页看板、活动、历史、个人中心和登录占位页
- 设计令牌、通用卡片与空状态组件
- 严格 TypeScript 类型检查
- 请求/状态管理单元测试与一键工程检查

## 本地启动

1. 执行 `npm install`。
2. 用微信开发者工具导入本目录。
3. `project.config.json` 已配置当前小程序 AppID。
4. 在 `config/env.ts` 中配置各环境 API 域名；路径前缀已按后端公共契约设置为 `/api/v1`。
5. 开发者工具会直接编译 TypeScript；提交前执行 `npm run typecheck`。

## 工程检查

```text
npm run typecheck  # 严格类型检查（含未使用变量等工程约束）
npm test           # 状态管理和请求异常分支测试
npm run check      # 依次执行类型检查和全部单元测试
```

微信原生小程序的最终构建与页面渲染需在微信开发者工具中执行；仓库内检查不会冒充开发者工具或真机验证结果。
本卡的开发者工具与真机验证项见 `docs/M1-FE-01-manual-test.md`。

## 环境映射

| 微信版本 | 前端环境 | API 配置 |
| --- | --- | --- |
| `develop` | development | 开发环境 |
| `trial` | test | 测试环境 |
| `release` | production | 生产环境 |

## 目录说明

```text
app.ts
app.json
pages/       页面
components/  通用组件
services/    HTTP 与业务服务
stores/      状态管理
styles/      设计令牌与通用样式
config/      环境配置
constants/   路由与常量
typings/     全局类型
utils/       存储、日志等工具
```

当前内容是可运行的前端骨架；体验版和正式版 API 域名仍是示例地址。登录、会话刷新、手机号绑定/换绑/解绑和账号状态页已按后端 `/api/v1` 契约接入；真实微信联调与开发者工具验证见 `docs/M1-FE-02-manual-test.md`。

M2-FE-01 已接入圈子创建、详情、成员分页和申请审核。本地接口联调（16/16）与开发者工具核心手工项已通过；真机/弱网清单见 `docs/M2-FE-01-manual-test.md`。

本地联调：后端 `http://127.0.0.1:3000/api/v1` 启动后，开发环境已指向该地址。也可执行 `node scripts/m2-fe-01-integration.cjs`。

M2-FE-02 已接入圈子管理写操作（管理员、禁用/恢复、移除、退出、转让、解散）与二次确认；**本机 HTTP 联调通过**（`npm run integrate:m2-fe-02` → 16/16，2026-11-17 复验）；成员目录仅 ACTIVE 时的恢复补齐边界见 `docs/M2-FE-02-integration.md`。

M2-FE-03 已接入活动列表、创建和编辑已保存草稿、详情与生命周期操作；微信开发者工具与真机验收项见 `docs/M2-FE-03-integration.md`。

M2-FE-04 已接入圈子/活动邀请创建、分享载体及加入页；真机验证和创建幂等风险见 `docs/M2-FE-04-integration.md`。

M2-FE-05 已接入邀请海报 Canvas 合成与保存相册（授权拒绝、设置引导、素材失效、存储异常）；真机验收见 `docs/M2-FE-05-integration.md`。

M2-FE-06 已接入模板中心、分类/范围筛选、个人/圈子模板维护与从模板创建草稿；联调与手工项见 `docs/M2-FE-06-integration.md`。

M3-FE-01 已接入图片/文件附件上传组件（选择、预览、删除、并发、进度、重试、取消、草稿就绪态）；**本机 HTTP 联调通过**（`npm run integrate:m3-fe-01` → 9/9），见 `docs/M3-FE-01-integration.md`。

M3-FE-02 已接入视频选择/压缩、本地分片上传、预览与取消重试；真实 COS 分片与服务端封面 fileId 轮询见 `docs/M3-FE-02-integration.md`。

M3-FE-03 已接入位置采集组件（授权、地图选点、当前位置、可选跳过、脱敏展示与精确地图入口）；无写 API，状态待联调，见 `docs/M3-FE-03-integration.md`。

M4-FE-01 已接入打卡提交页（规则摘要、多内容组合、草稿、幂等防重、上传/位置就绪态）；**本机 HTTP 联调通过**（`npm run integrate:m4-fe-01` → 10/10），见 `docs/M4-FE-01-integration.md`。

M4-FE-02 已接入打卡编辑/删除/恢复/作废与本地版本轨迹；完整远端版本内容待 M4-BE-04，见 `docs/M4-FE-02-integration.md`。

M4-FE-03 已接入打卡日历史、活动筛选、记录详情与版本回溯；见 `docs/M4-FE-03-integration.md`。

M4-FE-04 已接入签到场次创建、一键签到、动态二维码、扫码、发起人进度（WebSocket + 轮询降级）与成员列表；**本机 HTTP 联调通过**（`npm run integrate:m4-fe-04` → 9/10，1 SOFT：WS），见 `docs/M4-FE-04-integration.md`。

M4-FE-05 已接入补卡规则配置、申请/状态、待审批、审批/驳回与补交入口；**本机 HTTP 联调通过**（`npm run integrate:m4-fe-05` → 9/9），见 `docs/M4-FE-05-integration.md`。

M5-FE-01 已接入历史月视图（月历三态、指标、活动筛选、日期下钻）；契约用 `/statistics/calendar/month`，见 `docs/M5-FE-01-integration.md`。

M5-FE-02 已接入历史年视图（12 月概览、年度指标、活跃月份、年→月下钻）；本机联调 `npm run integrate:m5-fe-02`，见 `docs/M5-FE-02-integration.md`。

M5-FE-05 已接入首页数据看板（今日待完成/已完成、最长连续、本月打卡、进行中活动与创建/加入入口）；**本机 HTTP 联调通过**（`npm run integrate:m5-fe-05` → 11/11），见 `docs/M5-FE-05-integration.md`。

M5-FE-03 已接入发起人汇总页（概览/成员/日期/文本复制/预设）与圈子活动横向汇总；**本机 HTTP 联调通过**（`npm run integrate:m5-fe-03` → 28/28），见 `docs/M5-FE-03-integration.md`。

M5-FE-04 已接入异步 Excel 导出（配置、敏感字段二次确认、任务轮询/取消/过期与下载）；本机联调 `npm run integrate:m5-fe-04`，见 `docs/M5-FE-04-integration.md`。

M9-FE-01 已接入个人/圈子分流建书、选择页、圈子书架与活动绑书（角色门禁、空态、幂等加书/绑书；书本文件上传可不带 activityId）；**本机 HTTP 联调通过**（`npm run integrate:m9-fe-01` → 8/8），见 `docs/M9-FE-01-integration.md`。

M9-FE-02 已接入打卡页朗读录音（RecorderManager / AUDIO 上传 / 选书 / 幂等提交）与隐私音频条款；**本机 HTTP 联调通过**（`npm run integrate:m9-fe-02` → 9/9），见 `docs/M9-FE-02-integration.md`。

M9-FE-03 已接入历史/详情录音徽标与播放器（短期 URL 续签、旧记录兼容）；**本机 HTTP 联调通过**（`npm run integrate:m9-fe-03` → 10/10），见 `docs/M9-FE-03-integration.md`。

M9-FE-04 已接入选书三来源（我的/系统/公开）、我的书库申请/撤回公开与公开发现；**本机 HTTP 联调通过**（`npm run integrate:m9-fe-04` → 9/9），见 `docs/M9-FE-04-integration.md`。

M9-READ-FE-02 已接入边看边录（打卡页阅读区与录音同页、书 ID 预填/绑书门禁、个人书选个人录音活动、PDF 过渡确认与旁注）；**本机 HTTP 联调通过**（`npm run integrate:m9-read-fe-02` → 11/11），见 `docs/M9-READ-FE-02-integration.md`。

M9-READ-FE-03 已接入 PDF/DOC/DOCX 同屏预览图流（`content/preview` + `document-reader`；openDocument 仅降级）；**本机 HTTP 联调通过**（`npm run integrate:m9-read-fe-03` → 8/8），见 `docs/M9-READ-FE-03-integration.md`。

M10-SLICE-01 已接入圈子完成日周/月排行简版（仅该 metric、入口与空态/失败重试）；**本机 HTTP 联调通过**（`npm run integrate:m10-slice-01` → 9/9），见 `docs/M10-SLICE-01-integration.md`。

M10-FE-01 已升级圈子五维排行（完成日/书本/录音数/时长、周月最新周期、入口「圈子排行」）；**本机 HTTP 联调通过**（`npm run integrate:m10-fe-01` → 7/7），见 `docs/M10-FE-01-integration.md`。

M10-FE-02 已接入个人周/月阅读统计与全站用户榜（参与开关、五维指标、作用域标签；圈子榜保持独立入口）；**本机 HTTP 联调通过**（`npm run integrate:m10-fe-02` → 14/14），见 `docs/M10-FE-02-integration.md`。

M12-FE-01 已接入圈子详情多任务列表（`groupId` 分页、进入任务、圈内创建、回页刷新）；**本机 HTTP 联调通过**（`npm run integrate:m12-fe-01` → 10/10），真机项见 `docs/M12-FE-01-integration.md`。

M12-FE-02 已接入圈子搜索/我的圈子、圈封面标签与圈主资料、任务封面概述媒体与打卡人数；**本机 HTTP 联调通过**（`npm run integrate:m12-fe-02` → 9/9），真机项见 `docs/M12-FE-02-integration.md`。

M12-FE-03 已接入打卡计划（列表/创建/详情、圈内计划与独立任务分区、创建任务可选 planId/必做）；**本机 HTTP 联调通过**（`npm run integrate:m12-fe-03` → 9/9），真机项见 `docs/M12-FE-03-integration.md`。

M12-FE-04 已接入任务目标打卡天数与规则版本提示（发布后可改资料/目标、冻结规则不误提交）；**本机 HTTP 联调通过**（`npm run integrate:m12-fe-04` → 9/9），真机项见 `docs/M12-FE-04-integration.md`。

M13-FE-01 已接入打卡日记标题（提交/编辑/补卡必填 1–40 字；详情/历史/版本展示；旧记录占位「打卡」）；**本机 HTTP 联调通过**（`npm run integrate:m13-fe-01` → 9/9），真机项见 `docs/M13-FE-01-integration.md`。

M13-FE-02 已接入任务详情「今日｜动态」列表（头像昵称、模糊时间、媒体标记、分页、互看提示）与音视频受控播放（切条/离页暂停）；**本机 HTTP 联调通过**（`npm run integrate:m13-fe-02` → 10/10），真机项见 `docs/M13-FE-02-integration.md`。

M13-FE-03 已接入打卡赞/评/点评（详情读写、失败回滚、动态快捷点赞；点评仅圈主/管理员）；**本机 HTTP 联调通过**（`npm run integrate:m13-fe-03` → 10/10），真机项见 `docs/M13-FE-03-integration.md`。

M14-FE-01 已接入任务/计划/圈子今日完成态（四态文案、计划必做进度、圈未配置隐藏总态、OWNER 规则次日生效）；**本机 HTTP 联调通过**（`npm run integrate:m14-fe-01` → 8/8），真机项见 `docs/M14-FE-01-integration.md`。

M14-FE-02 已接入圈主管理台（资料/邀请/计划入口、申请审核、成员搜索筛选、分组、细粒度授权、打卡点评入口）；**本机 HTTP 联调通过**（`npm run integrate:m14-fe-02` → 9/9），真机项见 `docs/M14-FE-02-integration.md`。

M14-FE-03 已接入完成榜 v2（圈子/计划/任务范围、有效次数/累计/连续、周/月/累计、个人定位；与 M10 旧榜入口分离）；**本机 HTTP 联调通过**（`npm run integrate:m14-fe-03` → 8/8），真机项见 `docs/M14-FE-03-integration.md`。

M14-FE-04 已接入圈主完成统计（范围/周期/成员/分组筛选）与 `GROUP_COMPLETION` 导出（复用导出页创建/轮询/下载）；**本机 HTTP 联调通过**（`npm run integrate:m14-fe-04` → 8/8），真机项见 `docs/M14-FE-04-integration.md`。

M15-FE-01 已接入提醒双开关、订阅授权上报与个人 opt-out（创建/详情/提交成功/我的）；**本机 HTTP 联调通过**（`npm run integrate:m15-fe-01`），真机项见 `docs/M15-FE-01-integration.md`。

M16-FE-01 已接入群组任务「全员可参与打卡」开关（`openToMembers`）与 `ACTIVITY_MEMBERSHIP_REQUIRED` 错误映射；**本机 HTTP 联调通过**（`npm run integrate:m16-fe-01` → 10/10），见 `docs/M16-FE-01-integration.md`。

M16-FE-02 已接入详情参与模式、关模式不可提交空态与「去邀请伙伴」、邀请创建前置提示；**本机 HTTP 联调通过**（同 FE-01 脚本），见 `docs/M16-FE-02-integration.md`。

M16-FE-03（补充卡）已接入计划/圈任务/活动列表关模式「仅受邀」短标签；**本机 HTTP 联调通过**（`npm run integrate:m16-fe-03` → 6/6），见 `docs/M16-FE-03-integration.md`。全套 `npm run integrate:m16`。

M6-FE-01 已接入个人打卡提醒设置；**本机 HTTP 联调通过**（`npm run integrate:m6-fe-01` → 9/9）；见 `docs/M6-FE-01-integration.md`。

M6-FE-02 已接入催办未完成；**本机 HTTP 联调通过**（`npm run integrate:m6-fe-02` → 10/10，含沙箱 SENT 证据）；见 `docs/M6-FE-02-integration.md`。

M6-FE-03 已接入互动开关/二级回复/举报/站内信；**本机 HTTP 联调通过**（`npm run integrate:m6-fe-03` → 7/7）；全套 `npm run integrate:m6`。

M7-FE-01 已接入帮助中心（分类/搜索/详情）与可跳过新手引导（guide_version=1）；**本机 HTTP 联调通过**（`npm run integrate:m7-fe-01` → 7/7），见 `docs/M7-FE-01-integration.md`。

M7-FE-02 已接入意见反馈、截图上传、我的工单与详情会话（对齐 BE-02 `/feedback/tickets`），页面视觉已对齐「圈子」主题；**本机 HTTP 联调通过**（`npm run integrate:m7-fe-02` → 9/9），见 `docs/M7-FE-02-integration.md`。

M7-FE-03 已领取：微信客服入口与上下文确认页（仅非敏感白名单），UI 按「圈子」主题重设；真机客服可达记 M7-QA，见 `docs/M7-FE-03-integration.md`。

M7-FE-04 已接入平台运营壳、角色菜单与工单/审核/帮助/导出子页（对齐 BE-03 staff），UI 按「圈子」主题重设；**本机 HTTP 联调通过**（`npm run integrate:m7-fe-04` → 8/9，公开书列表 soft），见 `docs/M7-FE-04-integration.md`。

M12–M16 / M6 / M7-FE-01/02/04 本机 HTTP 已多卡绿；真机与各 QA 待汇合。

`M8-FE-01` **已有条件领取（2026-11-20）**：真机兼容 / 弱网 / 分包 / 隐私弹窗收口 + 账号注销 UI；开工见 `docs/m8-fe-01-kickoff-20261120.md`，联调见 `docs/M8-FE-01-integration.md`。`M7-QA` / 真机矩阵未齐，**≠ Accepted**。

