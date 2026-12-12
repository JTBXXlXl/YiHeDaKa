# M4-BE-04 打卡日历史与版本读取契约

2026-11-25 圈内共享规则更新：当前有效圈成员可查看圈内其他成员的有效打卡记录、录音摘要及附件，并申请短期预览或下载地址；圈子活动不再受 `allowViewOthers` 限制。个人活动维持原有规则。已退出或停用的圈成员、已拒绝文件和被屏蔽记录不对其他成员开放。以下早期 M9 录音可见性描述以本条为准。

M9-BE-04 兼容扩展：日列表每项及版本详情新增 `audio: {fileId,durationMs,canPlay} | null`。当前详情的 `version`、版本列表和指定版本均使用同一摘要结构。只有提交者本人和仍具有效活动／群成员身份的活动发起人能看到 AUDIO 摘要及文件元数据；其他可读记录的成员获得 `audio:null` 且 `files` 中无 AUDIO。`canPlay` 仅表示当前记录有效、文件已绑定且未被审核拒绝，客户端仍须调用 `POST /api/v1/files/:id/access` 并传 `mode=PREVIEW` 申请 60 秒地址；该接口重新执行对象级鉴权，已退出的活动发起人不可仅凭 fileId 取地址。删除后 `canPlay=false`，恢复后重新计算。响应不含签名 URL、objectKey 或存储凭证；无录音的旧记录返回 `audio:null`。这是可选展示字段，不更改既有分页、鉴权、错误码、Outbox 或队列。

全部接口要求微信 Bearer，成功响应沿用统一信封；本卡只有 GET，不新增幂等键、Outbox 事件、队列或环境变量。日期均为活动时区产生的业务日期 `YYYY-MM-DD`；非法日历日期返回 400。记录和版本 ID 不存在或无查看权限统一返回 404。

| 方法 | 路径 | 结果 |
| --- | --- | --- |
| GET | `/api/v1/checkins/history/days` | 按业务日期倒序返回有记录的日列表、当日记录数和最后提交时间。可用 `activityId`、`scope=OWN\|VISIBLE`、`from`、`to`、`page`、`pageSize` 筛选；响应含 `hasMore`。 |
| GET | `/api/v1/checkins/history/days/:date` | 指定日所有可见记录，按 `submittedAt DESC, id DESC` 稳定排序；返回 `total/page/pageSize`。每项含文字摘要、文件数、图片文件 ID、地点名称及状态，同日多次提交不会合并。 |
| GET | `/api/v1/checkins/:id` | 当前版本的正文、附件元数据和按查看者权限裁剪的位置快照。 |
| GET | `/api/v1/checkins/:id/versions` | 按版本号倒序分页返回完整版本快照。 |
| GET | `/api/v1/checkins/:id/versions/:versionNo` | 读取指定历史版本的正文、附件元数据、地点快照与变更原因。 |

所有列表分页默认 `page=1,pageSize=20`，`page≤10000`、`pageSize≤50`；`from/to` 同时提供时范围最多 366 天。`scope=OWN` 为默认，仅查本人记录，包含本人已删除或作废的历史。`scope=VISIBLE` 包含本人记录与可互看的有效记录；他人记录须状态 VALID、查看者为 ACTIVE 活动成员，群组活动还须 ACTIVE 群及 ACTIVE 群成员，并满足活动发起人或 `allowViewOthers=true`。退出活动或群组后，默认只保留本人历史权限。普通成员可见他人位置名称、来源和采集时间，不返回地址、经纬度或精度；本人和有效活动发起人可看精确快照。

附件仅返回 ID、文件名、MIME、大小、类别、状态及视频封面状态，不包含 bucket、objectKey、临时凭证或签名 URL。预览/下载继续调用文件短期访问接口，并重新执行对象级鉴权。图片 `thumbnailFileId` 只是受控文件标识。已删除记录的本人历史可读，但其绑定文件在记录恢复前不签发访问地址。历史版本不受当前地图搜索结果或后续编辑覆盖。

M8-SAFE-02 增量：文件进入删除流程或不再为 `BOUND` 时，历史详情、版本附件、日列表文件数及缩略图均不展示该文件，提交者本人也不例外。记录本身的可读性不变。

数据库索引 `submission_files_file_id_idx` 支持文件到版本反查；现有提交 `(user_id,target_date,submitted_at)`、活动日期和版本唯一索引支持列表与回溯。本卡修正 Prisma 模型与 M4-BE-03 已提交迁移不一致之处：一个文件可属于同一记录的多个版本，数据库触发器继续阻止跨记录复用。无需改动旧 API 或事件消费者。M4-PM-01、M3-QA-01 与真机联调仍待正式签收。
