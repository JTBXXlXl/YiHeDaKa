# EasyHe 微信小程序

微信原生 TypeScript 小程序。底部入口为“圈子”“我的”；提供公开圈浏览搜索、登录、圈子及成员管理、计划内活动、多媒体打卡、成员记录、互动、完成排行、资料主题、提醒、消息、帮助及平台角色运营入口。

## 开发和验证

在本目录安装锁定依赖，并用微信开发者工具导入项目：

```powershell
npm ci
npm run check
```

check 执行类型检查与测试。当前注册页面以 app.json 为准。config/env.ts 的 develop、trial、release 都指向服务器 HTTPS API；本地调试时显式确认目标。体验版仍需验证真实微信会话、麦克风、上传、文件访问、订阅和域名配置。

- [小程序文档目录](docs/README.md)
- [用户操作说明](../docx/EasyHe-使用说明.md)
- [开发与验证](../docx/EasyHe-开发与验证.md)
- [请求故障排查](docs/request-diagnostics.md)
- [主题资源维护](docs/theme-asset-packaging/README.md)
- [游客引导验证](docs/visitor-tour/README.md)

[历史归档](docs/archive/README.md)
