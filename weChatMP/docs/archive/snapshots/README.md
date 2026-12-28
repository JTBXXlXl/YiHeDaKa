# 易合打卡微信小程序

> 2026-12-26 按当前工作区核对。当前已实现圈子、计划和多媒体打卡流程；代码状态不代表真机验收或生产部署。

## 当前功能

底部导航为“圈子”“我的”。游客可浏览推荐圈子、搜索和公开摘要；登录后加入圈子，从圈子进入计划、计划内活动，提交文字、图片、音频、视频和文件打卡，查看记录、版本和互动。另有成员记录、完成排行榜、邀请、个人资料、账号与安全、提醒、消息、帮助、主题和受平台角色限制的运营页面。

app.json 注册 16 个主包页面、19 个分包共 23 个页面，总计 39 页。页面文件和 ROUTES 常量中的历史页面不等于当前入口。帮助页从 services/help-content.ts 读取本地内容。

补卡、书籍阅读/上传、扫码签到、圈内独立任务、圈子必做规则已关闭；定位提交固定关闭。模板、导出、汇总等后端能力仍保留，但对应小程序页面未注册。反馈/工单页面也未注册，后端 FeedbackModule 未挂载。详细边界和源码证据见 [实际功能与文档导航](../../../../docx/archive/snapshots/EasyHe-实际功能与文档导航.md)。

### 当前访客引导

游客新手引导按圈子搜索入口 → 首个公开圈子 → 圈子排行推进；点击真实入口并跳转成功后才推进，完成/跳过状态按安装保存在本机，登录/退出不重置。旧的登录后自动文字引导已停用；后端引导状态接口与注册页面仍保留。

## 本地开发

1. 安装 Node.js 与依赖：npm install（已有锁文件的干净环境可使用 npm ci）。
2. 微信开发者工具导入本目录；项目配置入口为 project.config.json，页面注册入口为 app.json。
3. 核对 config/env.ts：当前 develop、trial、release **全部使用服务器 HTTPS API**，不是 localhost，也不是示例域名。开发版仅日志与超时配置不同。
4. 如需本地后端调试，应明确调整开发配置并遵循微信开发者工具域名设置；勿将写操作误发到服务器。
5. 微信 request 合法域名以及 downloadFile 合法域名按 config/env.ts 和实际对象存储配置核对。微信订阅发送还依赖后端通知模式、模板和授权额度。

## 检查与联调

在本目录运行：

~~~powershell
npm run typecheck
npm test
npm run check
~~~

npm test 先按 tsconfig.test.json 编译，再运行 tests/*.spec.cjs；当前还包含 wxml-compile.spec.cjs 等原生编译检查，并非只测试请求层。npm run check 依次执行类型检查和测试。本次文档同步未重新运行产品测试。

后端契约联调仅用于本地 API：

~~~powershell
$env:EASYHE_API='http://127.0.0.1:3001/api/v1'
npm run integrate:backend-contract
~~~

该脚本会创建本地联调业务数据，只接受 localhost API。内容审核 sandbox 结果不证明微信 live 审核、媒体传输或真机页面通过。旧 integrate:m* 脚本可能包含旧起止日期、频率或已关闭功能，不作为当前全量验收入口；运行前先核对脚本与当前契约。

微信编译、分包大小、导航、权限、上传播放、客服和订阅消息仍需开发者工具与真机验证。历史手工验收和联调记录位于 docs/，页首注明适用范围，旧 PASS 不代表本轮验证。

## 目录与文档

- app.ts、app.json：启动与页面/分包注册。
- pages/、feature-pages/：页面；components/、custom-tab-bar/：共享界面与底栏。
- services/：HTTP、领域接口和部分本地内容；stores/：认证与应用状态。
- config/、constants/：环境、路由等配置；utils/：幂等、缓存、媒体、页面生命周期和诊断工具。
- styles/、assets/、design-system/：主题、设计令牌、品牌和素材。
- tests/、scripts/：自动检查和联调；package.json 是当前命令真源。

项目架构见 [技术实现说明](../../../../docx/archive/snapshots/EasyHe-项目技术设计与实现说明.md)，逐文件扫描见 [源码索引](../../../../docx/archive/snapshots/EasyHe-项目知识库-源码索引.md)，后端公共契约见 [API 契约](../../../../backend/docs/archive/snapshots/api-contract.md)。旧模块文档按当前关闭范围解释，不能仅因源码存在而宣称入口开放。
