# M8-FE-01 联调与手工验收


日期：2026-11-20  
当时状态（对应开发阶段）：**Developing（有条件）** — 已领取并按项目实际开工；≠ Accepted / 真机签收。
依据：`docs/m8-fe-01-kickoff-20261120.md`、`backend/docs/account-deletion-contract.md`、`backend/docs/m8-pm-02-release-gate-decisions-20261120.md`。

## 本机已交付

| 项 | 说明 |
| --- | --- |
| 账号注销 UI | `pages/account`：预检 blockers、二次确认、`POST confirm:true`、清会话回登录 |
| 服务 | `services/account-deletion.ts` |
| 隐私门闩 | `utils/privacy-authorize.ts` 调用微信官方弹窗，不注册自定义授权监听；仅平台 success 才放行 |
| 运行时错误计数 | `utils/runtime-errors.ts`（本地累计，供灰度抽检） |
| 单测 | `tests/account-deletion.spec.cjs` |
| 体积基线 | `npm run baseline:m8-fe-01` → `docs/m8-fe-01-package-baseline-latest.json` |
| 登录隐私 | `pages/login` 登录前 `requirePrivacyAuthorize` |

```bash
cd wechat-miniprogram
npm run check
npm run baseline:m8-fe-01
node --test tests/account-deletion.spec.cjs
```

## HTTP 联调（需本机 API）

前置：backend `start:api`，已登录 ACTIVE 用户。

- [ ] `GET /me/account-deletion/preflight` → `canDelete` / `blockers` 与页展示一致  
- [ ] 圈主用户：blockers 含 `GROUP_OWNER`，按钮不可点  
- [ ] 无阻断：确认注销 → 200 → 本地会话清空 → 登录页；旧 token `SESSION_INVALID`  
- [ ] 同微信再登录得到**新** userId（不合并）  
- [ ] 弱网：注销请求超时提示明确；勿双击重复提交（busy）  

## 真机矩阵（必做，不可 Mock）

目标基础库：≥ `3.17.6`（见 `project.config.json`）。  

| 机型 | 系统 | 基础库 | 登录 | 打卡提交 | 隐私弹窗 | 权限拒绝引导 | 注销预检 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | iOS | | ☐ | ☐ | ☐ | ☐ | ☐ | |
| | Android | | ☐ | ☐ | ☐ | ☐ | ☐ | |

弱网 / 前后台：

- [ ] 飞行模式进页有错误+重试  
- [ ] 提交中切后台再回：不重复创建（幂等键）  
- [ ] 断网恢复后 `restoreSession` 可用或可重登  

分包 / 体积：

- [ ] 记录当前预览主包体积（基线）  
- [ ] 按 kickoff §5 评估切包收益后再合入（本轮仅设计）  

## 非本轮 / 缺口

- 正式分包落地  
- 全量权限拒绝 UI 重构  
- 崩溃率上报到服务端（仅本地计数）  
- 宣称 Accepted / 代替 `M7-QA` / `M8-QA`

## 上线审查修复（2026-11-20）

- 隐私授权：移除 showModal 伪按钮回调和异常放行；低版本提示升级微信。
- 手机号政策：补充微信一次性凭证来源、用途、脱敏展示、历史绑定保留与注销处理；更新政策日期。历史记录的具体保存期限仍需运营确定并补入政策，不能用本轮代码验证代替确认。
- 会话刷新：网络、超时、5xx 和刷新后的业务失败保留凭证；确认凭证失效或账号不可用才清会话。
- 退出：先按需刷新再撤销服务端会话，成功后清本地；暂时性故障保留凭证并提示重试。
- 多端：维持现有多会话策略，未擅自增加互踢。

本轮验证：`npm run typecheck` 通过；HTTP / 隐私授权 / 政策相关测试 24/24 通过。
全量 `npm run check`：206 项中 204 通过、2 失败，未全绿：
`customer-service-m7.spec.cjs` 的 session-from 页面路径断言；
`export.spec.cjs` 的 localhost 断言与当前开发 API 地址不一致。
这两项涉及的实现和配置未在本轮修改，不将其归因为本轮改动；未做历史基线复现。

2026-11-23 联合复验：`npm run check` 初跑 204/206，失败为活动编辑页把范围外的已保存日期显示成选择器首日，以及客服 session-from 测试仍要求已从当前隐私契约移除的页面路径。修复日期回显、更新陈旧断言后，最终 **206/206 PASS**；`npm run baseline:m8-fe-01` 通过，配置主包 80 页、尚未分包。此基线统计仓库文件，不是微信开发者工具的实际上传包大小。真机矩阵仍未执行，非 Accepted。

上线前人工验证：

- [ ] 微信后台隐私指引同步手机号及实际使用的隐私能力。
- [ ] iOS / Android 新用户：官方隐私弹窗阅读、同意、拒绝、再次授权；随后选图、绑定手机号、录音。
- [ ] access 过期后弱网刷新：不退出；恢复网络后可继续。
- [ ] access 过期后在线退出：服务端 revokedAt 已写入，保存的旧 refresh token 无法再刷新。
- [ ] 断网退出提示未完成，联网后可重试退出。
- [ ] 确认手机号历史记录保留期限及政策生效安排。
- [ ] 发布前保存原小程序版本；异常时回退本次前端版本。本次无服务端接口或数据库迁移。

## 参考

- 开工：`docs/m8-fe-01-kickoff-20261120.md`  
- 领取：`docs/m8-fe-claim-20261119.md`
