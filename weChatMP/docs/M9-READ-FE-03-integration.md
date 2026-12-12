# M9-READ-FE-03 同屏预览图流（PDF/DOC/DOCX）

状态：**本机 HTTP 联调通过**（`npm run integrate:m9-read-fe-03` → 8/8，2026-11-17）；**真机同屏边看边录主路径通过**（2026-11-19，用户口述确认，与 READ-FE-02 同证）。已按 `m9-read-pm-01`、`m9-read-fe-03-preview-contract.md` 将 PDF/DOC/DOCX 主路径改为页内预览图流；`wx.openDocument` 仅失败降级。`M9-READ-QA-01` 全量签收仍待。

## 实现要点

- BE：`POST /books/:id/content/preview` → 页 PNG 短期 URL；PDF 用 pdfjs；DOC/DOCX 依赖 `LIBREOFFICE_BIN`
- FE：`components/document-reader` + `bookService.contentPreview`
- `pages/checkin-submit` / `pages/book-detail`：文档正文同屏展示；录音中打开系统查看器仍确认中断
- 打开预览不写 `lastReadAt`

## 本机联调

```bash
# 前置：backend 已加载 preview 路由（必要时重启 start:api），COS_MODE=local
cd wechat-miniprogram
npm run check
npm run integrate:m9-read-fe-03
```

| 项 | 期望 |
| --- | --- |
| PDF 书 preview 有页且 PNG 可 GET | PASS |
| preview 后 lastReadAt 仍 null | PASS |
| 伪造书 404；文本书 VALIDATION_FAILED | PASS |
| 带 PDF 书录音提交后 lastReadAt 更新 | PASS |

## 手工测试（真机）

- [x] 同屏边看边录成功（2026-11-19 口述确认）
- [ ] PDF：页内可见且录音不中断 — 格式细项可补测
- [ ] DOCX/DOC：本机有 LibreOffice 时页内预览；缺失时见「预览暂不可用」+ 系统查看器降级
- [ ] 录音中点系统查看器：确认可中断；取消继续录
- [ ] 短期 URL 过期后自动重拉预览

## 自动化

- `npm run check`
- `npm run integrate:m9-read-fe-03`
