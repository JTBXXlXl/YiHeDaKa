# M9-FE-01 书本创建 / 圈子书架 / 活动绑书

状态：**本机 HTTP 联调通过**（`npm run integrate:m9-fe-01` → 8/8，2026-11-17）；**真机建书主路径通过**（2026-11-17；TXT 于 2026-11-19 复测通过，见下表）。已按 `backend/docs/book-contract.md` 与 `m9-pm-02-book-audio-ux-decisions.md` 交付个人/圈子分流建书、选择页、圈子书架、活动绑书入口与角色门禁。录音提交属 `M9-FE-02`，不在本卡范围。书架/绑书真机与 `M9-QA-01` 签收仍待。

## 契约对齐

- `POST/GET /books`、`POST /books/:id/archive`：个人书本；`GET /books` 仅列个人书
- `POST /groups/:id/books/create`：圈子内建书（字段同个人），创建后自动上架；响应含 `groupId`
- `GET/POST /groups/:id/books`、`DELETE /groups/:id/books/:bookId`：书架关联（个人书可再加入圈子）
- `GET/POST /activities/:id/books`、`DELETE /activities/:id/books/:bookId`
- 书本 IMAGE/DOCUMENT 上传会话可不带 `activityId`；打卡附件仍须 `activityId`
- 创建必须带 `Idempotency-Key`；书架/绑书重复操作为服务端幂等
- 草稿活动对普通成员返回 `RESOURCE_NOT_FOUND`；发布后成员可读绑定列表

## 实现要点

- `services/books.ts`：`create` / `createInGroup`、校验、权限、错误映射
- `services/uploads.ts`：`activityId` 可选；空值不写入请求体
- `pages/book-create`：`groupId` 入口走圈子建书；封面 multipart；内容文件可不依赖活动会话
- `pages/book-select`：我的 ACTIVE 书 / 可绑定集合选择，经 eventChannel 回传
- `pages/group-bookshelf`：新建带 `groupId`（自动上架，不再二次 `addToGroup`）；仍支持挑选个人书加入
- `pages/activity-books`：新建个人书后再绑定；ENDED/ARCHIVED 只读；满 50 本禁用添加
- 入口：圈子详情「圈子书架」；活动详情「绑定书本」；编辑草稿 CHECKIN「管理绑定书本」

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m9-fe-01
```

| 项 | 结果 |
| --- | --- |
| health / local login | PASS |
| 建圈 + 成员加入 | PASS |
| 创建个人书 + 非法 ISBN 拒绝 + contentText / 双内容拒绝 | PASS |
| `POST .../books/create` 自动上架 + 非成员拒绝 | PASS |
| 无 activityId 的书本 DOCUMENT 上传会话 | PASS |
| 个人书加入书架幂等 + 非成员 404 | PASS |
| 成员不可移他人书 / 圈主可移 | PASS |
| 绑书幂等 + 非创建者拒绝 + 发布后成员可读 + 解绑 | PASS |

## 真机联调（2026-11-17）

范围：创建书本主路径（封面 / 元数据 / 正文文本 / 内容文件上传）。环境：微信真机；未宣称 `M9-QA-01` Accepted。

| 项 | 结果 | 备注 |
| --- | --- | --- |
| 创建书本成功 | PASS | 整体创建成功 |
| 封面上传 | PASS | |
| 书名 | PASS | |
| 作者 | PASS | |
| ISBN | PASS | |
| 不填写内容（无 contentText / 无内容文件） | PASS | |
| 输入文本（contentText） | PASS | |
| 上传 PDF | PASS | DOCUMENT |
| 上传 DOC | PASS | DOCUMENT |
| 上传 TXT | **PASS**（2026-11-19 复测） | 2026-11-17 曾 FAIL；用户真机口述确认选择/上传成功 |

未覆盖（本轮未测）：圈子书架空态与移出、个人书加入书架、活动绑书权限矩阵、弱网重试。

## 手工测试（部分执行 / 需开发者工具）

- [ ] 圈成员进入空书架，见空态文案；「新建书本」创建后直接出现在列表（无需再点加入）
- [x] 「我的书本」新建为个人书；封面/书名/作者/ISBN/无内容/文本内容可用；PDF、DOC、**TXT** 上传成功（TXT：2026-11-19 真机复测）
- [ ] 挑选个人书加入书架：成功；圈子归属书不可误加到其他圈
- [ ] 重复添加同一书：成功且列表不双行
- [ ] 普通成员无法移出他人添加的书；圈主可移出
- [ ] 非成员无书架入口或打开后拒绝
- [ ] 活动创建者可绑书；非创建者 ADMIN 无写入口（详情入口文案为查看或不可写）
- [ ] ENDED 活动绑书页只读；解绑确认文案完整
- [ ] 弱网失败可重试；busy 防重复点击

## 自动化

- `npm run check`：含 `tests/books.spec.cjs`（校验、权限、路径与幂等头）
- `npm run integrate:m9-fe-01`：本机 HTTP 联调（需后端与 local 登录）
