# M4-FE-02 打卡编辑/删除/恢复/作废联调与手工验收


当时状态（对应开发阶段）：待联调。已交付记录详情、24h 编辑、软删除、7 日恢复、发起人作废、本地版本/操作轨迹页。依赖 `M4-BE-03` 写接口已就绪；**逐版正文/附件/位置的服务端读取待 M4-BE-04**，当前用提交后本地缓存展示。

## 依赖与风险

- 写接口：`POST /checkins/:id/versions`、`DELETE /checkins/:id`、`POST /checkins/:id/restore`、`POST /checkins/:id/void`，均需 `Idempotency-Key`。
- 无 GET 详情/版本列表（属 M4-BE-04 / M4-FE-03）。详情页依赖提交成功后写入的本地缓存；换设备或清存储后无法预填。
- 编辑窗口按本地缓存的 `submittedAt` + 24h 计算；最终以服务端 409 为准。
- 恢复占满原业务日额度时返回 `CHECKIN_DAILY_LIMIT_REACHED`。
- 作废必须原因；非发起人统一 404。
- 微信 `DELETE` 带 body 传递可选删除原因；若真机异常需改走后端兼容方案。

## 当时实现与现行差异

- `services/checkins.ts`：lifecycle API、能力判断、本地 `checkinRecordStore`、作废原因校验。
- `pages/checkin-detail` / `checkin-edit` / `checkin-versions`。
- 提交成功后写入本地记录并跳转详情。

## 手工测试（未执行）

- [ ] 提交后进入详情；24h 内可编辑并生成新 versionId；空编辑被拒绝。
- [ ] 网络超时后重试编辑复用同一幂等键。
- [ ] 本人删除 → 状态 DELETED；7 日内可恢复；超窗或满额恢复失败有明确提示。
- [ ] 发起人作废必须填原因；成员看不到作废或收到 404。
- [ ] 版本页可见本地 SUBMIT/EDIT/DELETE/RESTORE/VOID 轨迹；提示完整内容待 M4-BE-04。
- [ ] 精确权限下可打开当前位置地图入口。

自动化：`npm run check` 覆盖编辑窗口与状态门禁。
