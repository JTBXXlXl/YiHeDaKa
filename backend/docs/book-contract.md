# M9-BE-01 书本与绑定契约

> 2026-12-21：书籍 HTTP 模块已从产品 API 卸载，书籍阅读、上传、书架、活动绑书及平台书籍管理入口关闭；下文仅为历史契约。数据不在本次物理删除。见 [关闭契约](retired-features-contract.md)。

## 个人读书直接打卡补充（2026-11-17）

`POST /books/:id/personal-reading/context`：先按 `GET /books/:id/read` 校验当前用户的实时阅读权限，再幂等返回 `{activityId,minDurationMs:3000,maxDurationMs:600000}`。`activityId` 是现有上传与打卡存储所需的内部私密上下文，每个用户仅一个，从活动列表隐藏，其他用户不可读取或加入。用户不需要参加任何可见活动。

客户端可用该 ID 创建 AUDIO 上传会话，再调用 `POST /checkins`，携带 `bookId`、可选 `text`、可选音频 `fileIds/batchId`。服务端要求书籍和至少一种内容；录音限制 3–600 秒，沿用现有每日最多 10 次约束。详情响应使用 `personalReading=true` 与 `activityTitle=个人读书打卡` 区分个人记录。

状态：本机实现，待 M9-FE-01 与 M9-BE-03 联调。依据 `m9-pm-01-book-audio-decisions.md` 的有条件冻结口径。

所有路径以 `/api/v1` 为前缀，必须携带小程序 Bearer token，响应沿用统一 envelope 与 requestId。列表按创建/添加/绑定时间倒序及 ID 倒序稳定排序；`page` 默认 1，`pageSize` 默认 20、最大 50，返回 `{items,page,pageSize,total}`。

- `POST /books`：必须带 `Idempotency-Key`（8–80 位字母、数字、`.`、`_`、`-`）；请求 `{title,author?,isbn?,coverFileId?,contentFileId?,contentText?}`。标题 trim 后 1–100 字符，作者 trim 后 0–100 字符，ISBN 去连字符后须为 10/13 位数字。书本内容可传 `contentFileId`（已上传的 PDF、TXT、DOC、DOCX 或图片）或 `contentText`（直接输入的文本，最多 100000 字符），两者不能同时传；为兼容旧客户端，内容允许暂不填写。`source=USER_CREATED`，`status=ACTIVE`；同用户同键且同请求返回原书，换内容返回 `CONFLICT`。不按标题或 ISBN 去重。
- `GET /books?page=&pageSize=&title=`：仅本人创建的书，含已归档书；`title` 为大小写不敏感包含查询。普通列表和可选 `sort=RECENT_READ` 均返回 `lastReadAt`，只取本人当前版本、`VALID` 且未删除的该书 Checkin 的最近 `submittedAt`，无记录为 `null`。`RECENT_READ` 按此时间倒序，未读书籍按创建时间接续排序；作废或删除后重新查询会回落。
- 个人书本使用 `POST /books`，请求不需要活动 ID 或圈子 ID，`GET /books` 仅列个人书本。圈子书本使用 `POST /groups/:id/books/create`，字段与个人建书相同，支持同样的封面上传；仅有效圈成员可创建，创建后自动加入该圈书架。响应中的 `groupId` 标明归属。圈子书本不可加入其他圈子；个人书本仍可通过原书架关联接口分享至圈子。
- `POST /books` 也支持 `multipart/form-data`：普通字段与 JSON 请求相同，图片字段名为 `cover`，支持 PNG、JPEG、WebP，最大 10 MiB；上传后响应中的 `coverUrl` 为 `/api/v1/books/:id/cover`。`cover` 与 `coverFileId` 不能同时传。`GET /books/:id/cover` 需登录，创建者或该书所在圈子的有效成员可读取。相同幂等键重试时须使用相同图片内容。
- `POST /books/:id/archive`：仅创建者；重复归档返回当前书，已有书架与活动绑定不删除。
- `GET /books/:id/read`：每次重新检查本人创建、有效圈书架成员、已发布活动有效成员或已审核通过的公开书权限；返回书本字段、`contentText`、`contentFile`（`{mimeType,originalName}` 或 `null`）及本人有效打卡的 `lastReadAt`。无正文时两个内容字段为 `null`。打开正文不创建打卡或更新阅读统计。
- `POST /books/:id/content/access`：按同一实时权限检查后，为存在且可用的内容文件返回 `{url,expiresAt,mimeType,originalName}`；地址有效期最多 60 秒。无文件、非成员、退出成员、未审核公开书和伪造书 ID 均返回 `RESOURCE_NOT_FOUND`（404）。
- `POST /books/:id/content/preview`：鉴权与 `/read` 相同；将 PDF/DOC/DOCX 正文转为页内预览 PNG 图流，返回 `{pageCount,pages:[{page,url,expiresAt}],mimeType,originalName,truncated}`；`url` 最多 60 秒，客户端不得缓存永久直链。打开预览不写 `lastReadAt`。图片/TXT 等非文档类型返回 `VALIDATION_FAILED`；转换不可用（如未安装 LibreOffice 处理 DOC/DOCX）返回 `PREVIEW_UNAVAILABLE`（503）。页数上限 40，超出时 `truncated=true`。无文件/无权限仍为 `RESOURCE_NOT_FOUND`（404）。
- `GET /groups/:id/books`：有效群成员可看书架。`POST /groups/:id/books` 请求 `{bookId}`，有效成员可把本人 ACTIVE 书加入；已在书架的书重复添加返回原书。`DELETE /groups/:id/books/:bookId` 仅添加者或群 OWNER/ADMIN 可移除关联。
- `GET /activities/:id/books`：有活动访问权的用户看当前绑定。`POST /activities/:id/books` 请求 `{bookId}`，仅活动创建者可绑定 ACTIVE 书，书须本人创建或属于本活动群书架；`CHECKIN` 活动在 DRAFT/PUBLISHED 可改，最多 50 本，同一书重复绑定幂等。`DELETE /activities/:id/books/:bookId` 仅创建者可解绑；活动历史记录不改写。

零绑定活动仍允许不带 `bookId` 的纯录音打卡；有绑定时必传书本及零绑定时可选书本的提交校验由 M9-BE-03 实施。圈内独立任务（`groupId` 非空且 `planId=null`）提交时不要求也不保存 `bookId`，即使存在历史活动绑书也不强制选书，详见 [checkin-audio-book-contract.md](checkin-audio-book-contract.md)。本卡无新增 Outbox 事件、队列或环境变量；书本/绑定操作及不含正文的审计记录在同一数据库事务内，无外部副作用。

非成员读取和修改群/活动书本返回 `RESOURCE_NOT_FOUND`；有读取权但无管理权返回 `FORBIDDEN`。已结束/归档活动和已解散群写入返回 `CONFLICT`。封面只接受调用者名下可用 IMAGE File，创建书本时同步标记为 BOUND，避免 24 小时孤儿清理；接口只返回 `coverFileId`，不暴露签名 URL。旧客户端和旧图文打卡接口不受影响。

Prisma 模型 `Book`、`GroupBook`、`ActivityBookBinding`；复合主键 `(group_id,book_id)` 与 `(activity_id,book_id)` 防重复。迁移 `20261117090000_m9_be_01_books`，回滚脚本位于迁移目录。生产有书本/关联数据时应采用备份与前向修复，不直接删除表。
