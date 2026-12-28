# M2 邀请载体真实微信冒烟（2026-11-16）


当时状态（2026-11-16）：**部分通过**。AppID/Secret 已配置；本地 API + Redis/Postgres 健康；非生产 `local:` 登录旁路已恢复以便 FE 联调。

## 环境

- API：`http://127.0.0.1:3000/api/v1`（`npm run start:dev`）
- `WECHAT_SHARE_ENV_VERSION=develop`
- `INVITE_PAGE_PATH=pages/invite/index`
- 脚本：`node scripts/m2-invite-carrier-smoke.cjs`、`node scripts/wechat-token-probe.cjs`

## 结果

| 项 | 结果 | 说明 |
| --- | --- | --- |
| access_token | 通过 | `TOKEN_OK` |
| local 登录 / 建群 / 建邀请 | 通过 | 凭证存在时仍可用 `local:<id>`（非 production） |
| carriers/card | 通过 | 返回 `pages/invite/index?c=...&ch=...` |
| carriers/url-link | **失败** | 微信 `85079`：小程序尚无线上版本；现映射为 `WECHAT_SHARE_REJECTED`，文案「小程序尚未发布正式版，无法生成邀请链接」 |
| carriers/mini-code | 通过 | develop 下 `check_path=false`；素材可鉴权下载 |
| carriers/poster | 通过 | 同上，返回 `qrAssetPath` |
| asset 下载 | 通过 | `image/jpeg`，约 98KB（微信无限码当前返回 JPEG） |
| M2-FE-01 接口联调 | 通过 | `npm run integrate:m2-fe-01` → 16/16 |
| FE `npm run check` | 通过 | 44 tests |

## 本轮代码修复

1. 非生产在已配置微信凭证时仍接受 `local:` 联调登录（`wechat-identity.service.ts`）。
2. develop/trial 小程序码不强制 `check_path`；接受 PNG/JPEG；`85079` 归为拒绝类错误（`wechat-share.gateway.ts`）。
3. 素材下载按魔数返回 `image/jpeg` 或 `image/png`（`invite-carrier.controller.ts`）。

## 延期说明（2026-11-16 产品/工程约定）

当前仅本机 API，**无公网 HTTPS 与正式发布环境**，故：

1. **URL Link**：微信要求小程序至少有一版线上版本（`85079`），**正式延期**至服务器域名与发布就绪后再验；不阻塞本机 card / mini-code / poster 联调。
2. **本机可继续**：开发者工具用 local 登录；卡片 path 配置；develop 小程序码与海报素材下载/Canvas；FE-02～06 接口与页面联调。
3. **仍须人工、暂不宣称 M2-QA-01 通过**：真机卡片分享、扫码、海报存相册；M1 真机登录/手机号；有公网后再补 URL Link 与里程碑签收。
