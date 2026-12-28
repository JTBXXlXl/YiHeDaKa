# M13-QA-01 后端分项认领与验收设计（2026-11-18）


任务来源：`../docx/EasyHe-任务卡.md` M13-QA-01。状态：**后端分项历史记录（2026-11-18）**。整卡已于 2026-11-19 领取并改由 [`m13-qa-01-regression-plan-20261119.md`](m13-qa-01-regression-plan-20261119.md) 作为汇合真源；FE-01～03 本机联调已在 11-18 完成，但 11-19 复跑受环境/typecheck 阻断。M12-QA-01 仍未真机与 PM 签收。本记录不代表 M13 里程碑 Accepted。

## 验收矩阵

| 场景 | 后端判定 | 证据 |
| --- | --- | --- |
| ACTIVE 圈成员首次合法提交群任务 | 提交成功，事务内建一条 ACTIVE 活动成员；重复提交不重复建 | `checkin-feed.integration.spec.ts` |
| 禁用圈成员提交或读动态 | 统一 404 | 同上 |
| `allowViewOthers=false/true` | 普通成员只见自己 / 见 ACTIVE 圈成员；OWNER 管理可见 | `checkin-feed.integration.spec.ts`、`checkin-interaction.integration.spec.ts` |
| 跨圈 ID 替换 | 目标动态与互动统一 404 | `checkin-interaction.integration.spec.ts` |
| 动态分页 | `submittedAt DESC,id DESC`；分页不重不漏 | `checkin-feed.integration.spec.ts` |
| 删除、作废、恢复 | 删除/作废期间禁互动；恢复后按权限可互动 | `checkin-interaction.integration.spec.ts` |
| 赞/评/点评 | 点赞幂等；评论键幂等和软删；点评仅圈管理 | 同上 |
| 录音当前版本与短期地址 | 可见成员可申请；编辑前旧版本文件不可申请；离开后撤权 | `checkin-audio.integration.spec.ts`、`storage.gateway.spec.ts` |

## 仍需汇合

1. FE-01～03 完成后执行标题、草稿、今日/动态、点赞/评论/点评的本机端到端联调；断网重试需验证前端回滚与草稿保留。
2. 真机核对录音、播放/暂停、进度拖动、切换与离页停止；记录设备、系统、微信版本、请求 ID 和截图/视频。
3. M12-QA-01 与 M13-QA-01 的 PM 签收及 P0/P1 归零后，方可标记 M13 Accepted，并解锁 M14-PM-01 正式冻结。

## 本地结果

- 2026-11-18：后端全量回归 77 套件、259 测试通过；新增跨圈、状态、分页负例后，M13 相关两套集成测试 4/4 通过。
- 本地数据库已应用 M13 迁移；`prisma migrate status` 显示无待应用迁移。
- 运行中的 API 进程占用 Prisma 引擎 DLL，`prisma generate` 待服务停止后再执行；现有服务使用原有 Prisma 模型及参数化 SQL，后端测试已运行通过。
