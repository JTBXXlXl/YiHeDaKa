# M9-BE-01 书本、圈子书架与活动绑书：待联调契约草案

状态：**待领卡 / 预备契约**。直接前置 `M9-PM-01` 已有条件冻结（见 [m9-pm-01-book-audio-decisions.md](m9-pm-01-book-audio-decisions.md)）；UX 文案见 [m9-pm-02-book-audio-ux-decisions.md](m9-pm-02-book-audio-ux-decisions.md)。M9 整体以 **`M5-QA-01`（允许有条件签收）** 为启动门禁，**不要求**先完成 M6–M8。本文只记录可审阅的预备契约；未增加可运行 API、Prisma 迁移；正式实现以 PM-01 为准并另开领卡。

## 日历优先级

- 主计划已将 M9–M11 排在 **M5 之后、M6 之前**（卡号不变）。
- 可与 M9 中后段并行的切片：`M10-SLICE-01`（完成日单维榜）、`M11-SLICE-01`（圈主看图文打卡）；二者不替代本卡。
- 五维排行与圈主播放录音硬依赖 `M9-QA-01`，不得在本卡完成前宣称那些能力 Ready。

## 任务边界

本卡只负责 `Book`、`GroupBook`、`ActivityBookBinding` 及创建/归档书本、圈子书架、活动绑书的 CRUD、对象级鉴权、DTO/OpenAPI/错误码。`UploadCategory.AUDIO` 和音频复核属于 M9-BE-02；`bookId` 提交校验与 Outbox 扩展属于 M9-BE-03；历史播放属于 M9-BE-04。书本是独立实体，不以既有 Template `READING` 分类代替。

## 模型草案

- `Book`：UUID、标题、可选作者/ISBN/封面文件 ID、来源 `USER_CREATED|CATALOG|IMPORTED`、创建用户、状态 `ACTIVE|ARCHIVED`、创建/更新时间。标题与作者须有长度上限和规范化规则；封面若使用 File，必须做对象级权限与用途检查。
- `GroupBook`：群组 ID、书本 ID、添加者、添加时间；数据库唯一 `(group_id, book_id)`，重复添加应返回稳定幂等结果。群组解散时不删除书本实体。
- `ActivityBookBinding`：活动 ID、书本 ID、绑定者、绑定时间；若 D1 采用建议默认“一活动多书”，唯一 `(activity_id, book_id)`，并设活动索引。只有 `CHECKIN` 活动可绑书；解绑不能改写历史提交快照。
- 所有跨表写入在 PostgreSQL 事务内完成；活动或群组资源 ID 在服务端复核，非成员不因错误码区分资源是否存在。

## API 草案（尚未发布）

路径均拟置于 `/api/v1`，使用小程序 Bearer token、统一响应封装和 requestId。创建/绑定写入须定义稳定幂等键；列表稳定分页，默认 1/20、最大 50。正式路径和返回字段须与 M9-PM-01、FE 状态稿确认后冻结。

| 方法 | 草案路径 | 权限与行为 |
| --- | --- | --- |
| POST | `/books` | 登录用户创建书本；正文与封面权限校验 |
| GET | `/books` | 查询本人可选书本，按标题/状态筛选 |
| POST | `/books/:id/archive` | 有权限的创建者归档；已有活动绑定不级联删除 |
| GET | `/groups/:id/books` | 有效群成员查看圈子书架 |
| POST | `/groups/:id/books` | 具备添加权限的群成员把书加入书架 |
| DELETE | `/groups/:id/books/:bookId` | 具备移除权限者解除书架关联 |
| GET | `/activities/:id/books` | 有权查看活动的用户获取允许书本集合 |
| POST | `/activities/:id/books` | 活动发起人绑定书本；只接受可用书本 |
| DELETE | `/activities/:id/books/:bookId` | 活动发起人解除绑定；历史记录保留书本快照 |

拟用错误码：`VALIDATION_FAILED`（枚举、长度、分页、ISBN/封面无效）、`RESOURCE_NOT_FOUND`（资源不存在或无读取权限）、`FORBIDDEN`（可见但无管理权限）、`CONFLICT`（归档/解绑与活动状态冲突）。不在冻结前新增 `BOOK_REQUIRED` 或 `BOOK_NOT_IN_ACTIVITY` 到可运行接口；这两个错误属于 M9-BE-03 提交校验。

## 待 PM 冻结的规则与测试桩

1. **D1**：是否采用“一活动多书”及绑定上限；若采用建议默认，测试同活动多书成功、同书重复绑定幂等、跨活动绑定权限。
2. **D7**：活动无绑书时是否允许不带 `bookId` 的纯录音；若采用建议默认，测试有绑定时缺书拒绝、无绑定时可继续进入 M9-BE-03 内容校验。
3. 书本去重键：同名不同作者、同 ISBN、跨用户重复书本如何处理；决定数据库唯一约束与冲突文案。当前仅能确定 `GroupBook` 与 `ActivityBookBinding` 的复合唯一键。
4. 圈子书架添加/移除权限：需求 A.2 允许圈成员“添加或选择”，但是否允许普通成员移除、是否允许圈主移除他人添加的书尚未明确。
5. 书本归档后已有活动绑定和历史快照如何显示；封面文件用途与保留时间；活动发布后是否还能增删绑定。

## 正式开卡门禁

1. `M5-QA-01` 至少完成有条件签收（真机主路径与 P0/P1 口径写清即可启动；不阻塞于 M6–M8）。
2. `M9-PM-01` 对 D1/D7 及书本字段形成可引用决策文档。
3. 之后再提交 DTO/OpenAPI、独立 Prisma 迁移和回滚脚本；验证空库迁移、唯一约束、非成员 ID 篡改、重复请求、归档与历史保留。任何 D1/D7 改动须列出 M9-BE-03 和 M9-FE-01/02 的兼容影响。
