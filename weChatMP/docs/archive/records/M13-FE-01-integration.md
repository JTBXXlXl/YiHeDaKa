# M13-FE-01 打卡日记标题


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m13-fe-01` → 9/9，2026-11-18）。承接 `M13-PM-01` R1 / `M13-BE-01`：CHECKIN 提交/编辑必填标题 1–40 字；详情/历史/版本展示；旧记录占位「打卡」；失败草稿保留标题。真机待验。

## 当时实现与现行差异

- `services/checkins.ts`：`title` 入参、校验、草稿与本地记录
- `services/checkin-history.ts`：列表/版本 `title` + `historyDiaryTitle`
- 页面：`checkin-submit` / `checkin-edit` / `makeup-submit` / `checkin-detail` / `history` / `checkin-versions`

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m13-fe-01
```

## 按当前范围修订的手工验证项

- [ ] 提交页标题必填；草稿含标题；断网重试不丢
- [ ] 详情/历史/版本展示标题；旧无标题显示「打卡」
- [ ] 编辑改标题生成新版本
当时决策/实现记录：- [ ] 群组任务 `allowViewOthers` 开启时提交页有互看提示

现行 ACTIVE 圈成员共享有效未屏蔽圈记录，不再受 allowViewOthers 限制；个人活动仍按其互看规则。
