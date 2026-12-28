# M3-FE-02 视频上传联调与手工验收


当时状态（对应开发阶段）：待联调。已交付 `video-uploader`：选择、优先压缩、客户端封面预览、本地 5MB 分片上传、组装、完成确认、进度、取消、重试与草稿就绪态。图片/文件仍由 `attachment-uploader` 负责。联调页：`pages/upload-lab/index`。

## 依赖与风险

- 依赖 M3-BE-04：`category=VIDEO`、`grant.multipart`、本地 `PUT .../parts/:n` + `POST .../assemble` + `/complete`。
- **本地模式**可完整联调；**真实 COS multipart**（Initiate/UploadPart/Complete）待云凭证，前端遇 `grant.mode=cos` 会明确提示暂不支持。
- `complete` 响应暂无 `fileId`，无法按契约轮询 `POST /files/:id/cover/access`。当前展示 chooseMedia 客户端缩略图；服务端封面短链需后端补会话→文件查询或在 complete 返回 `fileId`。
- 服务端仍会复核 MIME/大小/时长；客户端时长来自 chooseMedia，仅作前置拦截。
- 单文件本地 PUT `/uploads/local/:id` 拒绝视频，必须走分片。

## 当时实现与现行差异

- `services/uploads.ts`：VIDEO 分类、时长/数量校验、`assembleLocalVideo`。
- `services/files.ts`：元数据/访问/封面短链（封面待 fileId）。
- `utils/cos-put.ts`：`createLocalVideoPartUploader` 按片读取并 PUT。
- `components/video-uploader`：压缩优先、分片进度、预览、取消 abort。

## 手工测试（未执行）

- [ ] 已发布 CHECKIN 成员选择 mp4/mov，观察压缩提示与分片进度，完成后 ready。
- [ ] 超过 100MB / 300 秒 / 已有视频时前端即时拒绝。
- [ ] 不支持格式（如 avi）拒绝；弱网失败可重试；取消可中止当前分片。
- [ ] 本地模式 assemble + complete 成功；错误 MIME/超时长由服务端 409 反馈。
- [ ] COS 模式显示待云联调提示，不误报成功。
- [ ] 前后台切换后会话仍可取消或重试；临时路径不写入持久存储。

自动化：`npm run check` 覆盖 VIDEO 分类/时长校验、分片数估算与 assemble 契约。
