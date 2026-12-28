# M4-FE-03 打卡历史与版本回溯联调与手工验收


当时状态（对应开发阶段）：待联调。已交付历史日列表、日记录（文字摘要/缩略图/文件数/地点名）、活动与范围筛选、记录详情与逐版正文/附件/位置快照。依赖 `M4-BE-04` 读接口。入口：Tab「我的」→ 历史；或记录详情。

## 依赖与风险

- `GET /checkins/history/days`、`/history/days/:date`、`GET /checkins/:id`、`/versions`、`/versions/:versionNo`。
- `scope=OWN` 默认；`VISIBLE` 含互看规则下他人 VALID 记录。
- 缩略图仅为 `thumbnailFileId`，需再申请 `POST /files/:id/access`；已删除记录的绑定文件可能无法签发。
- 位置字段按权限脱敏；普通成员无坐标，不可打开地图。
- 列表不返回 bucket/objectKey/签名 URL。

## 当时实现与现行差异

- `services/checkin-history.ts`：历史 API、状态文案、短链预览解析。
- `pages/history`：日横滑筛选 + 日记录卡片。
- `pages/checkin-detail` / `checkin-versions`：改为服务端详情与版本回溯；同步本地缓存供编辑/删除。

## 手工测试（未执行）

- [ ] 本人多日提交：日列表倒序；点某日看到同日多条且按 submittedAt 倒序。
- [ ] 活动筛选与「可见范围内」切换结果符合规则。
- [ ] 有图片记录出现缩略图；点进详情可预览图片。
- [ ] 详情展示正文/附件/位置；普通成员看不到坐标。
- [ ] 版本页可切换历史版，正文与附件不被后续编辑覆盖。
- [ ] 删除后本人历史仍可见；恢复/编辑门禁与 M4-FE-02 一致。

自动化：`npm run check` 覆盖状态文案与精确位置判定。
