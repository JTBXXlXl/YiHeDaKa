# M9-READ-FE-03 书本正文同屏预览契约

状态：与 `book-contract.md` 中 `POST /books/:id/content/preview` 对齐。供前端边看边录同屏图流使用；**禁止**以 `wx.openDocument` 充当同屏完成。

## 接口

`POST /api/v1/books/:id/content/preview`，Bearer 必需。

鉴权矩阵与 `GET /books/:id/read` 相同。成功响应 `data`：

| 字段 | 说明 |
| --- | --- |
| pageCount | 本次返回的页图数量 |
| pages[].page | 从 1 开始 |
| pages[].url | 短期预览地址（local 或 COS），≤60s |
| pages[].expiresAt | ISO 时间 |
| mimeType / originalName | 原正文文件元数据 |
| truncated | 是否因 40 页上限截断 |

## 错误

| 码 | HTTP | 场景 |
| --- | --- | --- |
| RESOURCE_NOT_FOUND | 404 | 无权限、伪造 ID、无正文文件 |
| VALIDATION_FAILED | 400 | 非 PDF/DOC/DOCX |
| PREVIEW_UNAVAILABLE | 503 | LibreOffice 缺失/失败、渲染失败、存储不可用 |

## 转换

- PDF：服务端 `pdfjs-dist` + `@napi-rs/canvas` 渲 PNG，缓存键 `book-previews/{bookId}/{contentFileId}/{hash}/page-N.png`
- DOC/DOCX：`LIBREOFFICE_BIN`（默认 `soffice`）转 PDF 后再渲染；未配置或失败 → `PREVIEW_UNAVAILABLE`
- 打开预览不创建 Checkin、不更新 `lastReadAt`
