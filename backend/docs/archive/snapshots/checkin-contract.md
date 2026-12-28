# 普通打卡创建与提交契约

核对日期：2026-12-26。实现：[DTO](../../../src/modules/checkin/checkin.dto.ts)、[CheckinController](../../../src/modules/checkin/checkin.controller.ts)、[CheckinService](../../../src/modules/checkin/checkin.service.ts)、[内容策略](../../../src/modules/checkin/checkin-content.policy.ts)。

## 请求与响应

POST /api/v1/checkins 要求微信 Bearer 和 8–80 位 Idempotency-Key。请求包含 activityId、title（去首尾空白后 1–40 个 Unicode 字符）、可选 text（最多 5000 字符）、fileIds（最多 15 个唯一 UUID）、有新附件时的 batchId，以及后端兼容的 location。

title 为当前创建要求，不再把“仅 activityId + 可选正文”作为完整提交示例。bookId 虽保留在 DTO 中，但传入非空值会被业务服务拒绝；不能选书后提交。makeupRequestId 不是普通创建 DTO 字段，补卡入口已卸载，服务层也拒绝补卡创建参数。

响应包括 id、versionId、targetDate、submittedAt、status，以及保留的可空历史书籍字段。同用户同键同参返回首次结果，同键异参 409；网络结果未知时复用原键，不重新生成业务意图。

## 可提交范围

支持个人普通 CHECKIN 活动及关联计划的圈内 CHECKIN 任务。SIGNIN、圈内独立任务、旧 personal-reading-v1 容器不接受新提交。活动必须有效 PUBLISHED 且处于服务端业务时间窗，圈内还要求 ACTIVE 圈和 ACTIVE 圈成员。

openToMembers=true 时有效圈成员首次提交可自动成为活动成员；false 时必须已经是 ACTIVE 活动成员。不能笼统描述为所有圈任务均须预先加入活动。个人普通活动按自身活动成员权限处理。

now >= endAt 时普通打卡不可提交，返回 CONFLICT；有效状态按到期 ENDED 处理。新建活动固定 DAILY，历史 WEEKLY/CUSTOM 数据仍由业务日策略校验，不能因此开放新建频率选择。

## 内容与附件

内容类型的启用、必填、数量、长度、时长及最低组合数按活动 contentRule 校验。音频规则和错误见 [录音契约](checkin-audio-book-contract.md)。客户端支持文字、图片、文件、视频、音频；location 后端快照及授权代码保留，但当前小程序提交页 locationEnabled/locationRequired 固定 false，不展示位置采集入口。

文件在事务中锁行并核对所有者、活动、批次、会话/文件状态、数量、大小、MIME、ETag 和签名；BOUND 绑定不是未来预留，而是当前提交事务的一部分。图片/音频在 live 下受 10 MiB 微信审核容量限制；文档、压缩包、视频跳过微信媒体审核但继续受文件状态、审核和对象授权限制。

## 审核、并发与事件

送审文字前先只读复核活动、参与资格、状态和窗口；审核失败保存本人 CHECKIN_SUBMISSION 加密稿与原请求键，不创建记录。创建稿 update/retry 只能修改合法提交内容，不能恢复关闭的补卡或书籍流程。重试重新审核，并在原业务事务按草稿版本消费；同键已存在的结果和过期/变化草稿按幂等边界处理。

创建事务对活动使用 FOR SHARE，与活动状态/规则写入互斥；同用户日额度由日统计行锁保证。记录、首版本、附件绑定、位置快照（若后端合法请求携带）、日计数、审计及 Checkin.Submitted.v1 同事务提交，失败回滚。

当前 Worker 已将 Checkin.Submitted、VersionCreated、Deleted、Restored、Voided 接入统计投影，不再是待实现空处理器。Outbox 不携带正文、精确位置或对象凭证。

编辑、软删除、7 天恢复和作废见 [生命周期契约](checkin-lifecycle-contract.md)，历史访问见 [历史契约](checkin-history-contract.md)。历史验收数只属于对应记录，不作为本次复测结果。
