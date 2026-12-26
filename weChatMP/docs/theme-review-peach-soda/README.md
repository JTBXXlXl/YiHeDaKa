# 蜜桃汽水主题评审

状态：主题入口已独立接入；按页「出图 → 样式 → 截图」推进。

- 主题 id：`peach-soda`（卡通分类，与 `grow-together` 并列；默认仍是一起长大）
- 样式隔离：`styles/peach-soda.wxss` 仅匹配 `.cartoon-theme--peach-soda`；一起长大写在 `cartoon.wxss` / `cartoon-layout.wxss`（`.cartoon-theme--grow-together`）
- 切换主题页预览按 `theme-preview--{id}` / `theme-miniature--{id}` 分色，互不串墨
- 排版：封面等几何可对齐一起长大，但不得改共享简约 / grow 样式表
- 气质：粉底、浅玫瑰描边、蜜桃粉按钮、薄荷绿点缀；无重墨线

## 页面进度

| 页 | 设计图 | 样式 | 截图验收 |
|---|---|---|---|
| 入口 切换主题 | 预览分色已落地 | 卡通列表含蜜桃汽水 | 开发者工具切换验证 |
| 01 圈子 | [01-circles.png](./01-circles.png) / [01-circles-recommend.png](./01-circles-recommend.png) | 仅 peach：右 `+ 加入` + 贴纸；其他主题仍为未登录显示「加入圈子」 | [01-circles-preview-qa.png](./01-circles-preview-qa.png) |
| 02 我的 | [02-profile.png](./02-profile.png) | peach 身份卡/菜单描边 | 待截图 |
| 底栏 | 对齐参考：白胶囊、描边气泡「汽水圈」、选中粉底段 + 凸出蜜桃「我的」 | `custom-tab-bar` peachMode；图标见 `assets/tab/*peach-soda*` | 对照 `tmp/peach-soda-tabbar-preview.html` |
