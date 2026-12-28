# 内容审核失败修改稿

## 读取与有效期

`GET /api/v1/content-safety/drafts`、`GET /api/v1/content-safety/drafts/:id`、`DELETE /api/v1/content-safety/drafts/:id` 使用微信 Bearer，仅操作本人未过期草稿。不存在、他人或已过期的详情统一 404。列表默认 page=1、pageSize=20，最大 100，仅返回元数据；详情解密后仅向本人返回请求快照。

草稿从首次创建起固定 7 天，编辑不延长；到期读接口立即隐藏，Worker 有界清理，注销事务删除本人草稿。站内信不保存正文、文件名或密钥，到期后隐藏草稿目标。生产要求独立的 32 字节 CONTENT_SAFETY_DRAFT_KEY，草稿加密保存。

## 保存与重试

审核失败保持原错误状态和错误码；details 可返回 draftId、draftSaved。仅在草稿与固定类型站内信同事务持久化成功时标记 draftSaved=true。失败不修改原公开对象，也不创建提交、版本或共享业务行。

编辑只更新当前请求快照。重试必须由本人显式发起，重新检查 DTO、对象状态、当前权限、附件和微信审核；创建型请求复用原幂等键。审核通过后，在业务写事务中以草稿更新时间为版本条件消费草稿，并写业务、审计及适用事件；并发编辑、重复消费或版本变化返回冲突。审核仍失败保留草稿。

## 当前业务入口

用户资料使用 `PUT /api/v1/me/profile/drafts/:id` 编辑及 `POST /api/v1/me/profile/drafts/:id/retry` 重试。

圈子、计划、活动、模板、成员分类、打卡提交/编辑/状态、互动、举报和上传意图分别由所属控制器提供草稿 update/retry 路径。具体方法和完整路径见 [当前 API 清单](api-contract.md)，操作字段、可编辑范围与权限由对应领域契约及 DTO 决定，没有跨业务通用重试接口。

上传意图保存文件名、类型、大小、MIME、批次、可选活动 ID 和原请求键，不包含文件字节或凭证；关联活动不能通过编辑意图改变，客户端仍需重新选择对应本地文件。互动失败列表只返回本人在该打卡下的有效失败稿，不计入公开评论数。

- [打卡生命周期](checkin-lifecycle-contract.md)
- [上传会话](upload-contract.md)
- [活动](activity-contract.md)
- [计划](plan-contract.md)
