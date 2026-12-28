# M7-FE-03 联调记录（微信客服入口）


日期：2026-11-19  
当时状态（对应开发阶段）：**已领取；功能编码在前，按圈子主题重设 UI；真机客服可达记 M7-QA**（不宣称 Accepted）

## 交付

| 项 | 说明 |
| --- | --- |
| `services/customer-service.ts` | 6 类选题、白名单 sanitize、`session-from` 压缩、敏感键检测 |
| `pages/customer-service` | 确认页：选题、预览、清空、进入客服；圈子主题 hero / mood / 模块卡 |
| 默认通道 | `button open-type="contact"` + `session-from` |
| 可选企微 | `env.customerServiceCorpId` + `customerServiceUrl` → `wx.openCustomerServiceChat` |
| 入口 | 帮助中心「联系客服」；我的「帮助与客服」 |
| `http` | 失败响应记住 `requestId` 供上下文 |
| 单测 | `tests/customer-service-m7.spec.cjs` |

## 自测清单

- [x] 确认页视觉与圈子、帮助同系（hero、mood、浅粉模块、胶囊 chip）
- [ ] 预览仅含 path / activityId / groupId / requestId / env / sdk / 问题类型
- [ ] 清空后仍可进客服
- [ ] session-from 无正文/手机号/坐标/token
- [ ] 真机 contact 会话或企微配置后可打开（M7-QA）

## 参考

- Kickoff：`docs/m7-fe-03-kickoff-20261119.md`
- 领取：`docs/m7-fe-claim-20261119.md`
- PM R9：`backend/docs/m7-pm-02-feedback-platform-roles-decisions-20261119.md`
