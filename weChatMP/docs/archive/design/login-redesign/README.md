# 14 个主题登录页重设计


登录页已按全部 14 个主题分别配置欢迎文案、主图和视觉布局。移除原来居中的小程序 Logo；按后续修改要求，已删除顶部应用名、主题标签及“从这里开始”文字，底部操作区统一无背景、无边框、无阴影。不添加登录方式或业务功能。

下方总览和原生截图保留初次设计验收记录，尚未反映上述最新精简调整，以当前源码为准。

![各主题登录页原生效果](overview.png)

## 设计与状态

十二个简约主题延续原有配色和各自的主题图形，使用独立 SVG 登录插画；提供手账、留白、植物拱窗、纸页四类布局，并分别调整画框形状。两个卡通主题使用现有本地插画，分别呈现手绘陪伴和蜜桃气泡风格。

“暂不登录”在普通、按下及禁用状态都使用无背景、无边框、无阴影的文字按钮，并保留足够的点击区域。微信快捷登录、协议勾选、协议与隐私链接、提交中提示及错误提示保留。

标题为 42rpx，主要操作文字为 28rpx，辅助文案为 21–24rpx。对较小宽高设置紧凑样式，内容保持普通文档流，可在需要时滚动。

## 文件

- `pages/login/index.wxml`、`pages/login/index.wxss`：登录页专用布局和样式。
- `constants/theme-login.ts`：14 份独立主题配置。
- `utils/theme.ts`：随主题更新下发登录展示配置。
- `assets/login/`：12 张新增本地 SVG，共约 11 KiB；卡通主题复用已有插画。

登录页不再使用旧的 V4 页面类，避免旧登录页和卡通页面规则相互覆盖；新样式仅作用于 `.login-redesign`，各主题通过独立的 `login-theme--<id>` 限定。

## 验证

TypeScript 类型检查及 22 项相关测试通过，包括每个主题的完整资源配置、登录和协议绑定、主题切换及原生 WXML/WXSS 编译。

相对于本次修改前快照，仅三份已有呈现文件改变；165 份其他既有 TypeScript 文件保持不变，登录页控制器、服务、状态存储、其他页面、原有主题样式及图片未改变。原有登录事件与协议控件绑定逐项校验一致。[隔离报告](isolation.json)

原生验收采用独立测试工程，复制真实模板、样式和组件并停用页面业务处理器，检查 14 个主题的可登录、未勾选协议状态，以及三个代表主题的提交中和错误状态。截图不表示真实后端登录测试，验证范围和实际视口见 [原生报告](native/report.json)。

首轮 34 个状态的布局检查和截图已完成。后续为统一系统导航栏颜色补拍时，开发者工具出现 RPC 超时，因此总览保留首轮截图：部分截图的系统导航栏仍呈现测试工程启动主题的颜色，页面主体为对应主题实际效果。正式项目继续使用原有主题导航栏更新逻辑，此逻辑未修改。

## 代表效果

- [晴紫 · 青柚](native/lavender-ready.png)
- [薄荷 · 晨露](native/mint-ready.png)
- [晴空 · 奶蓝](native/sky-ready.png)
- [一起长大](native/grow-together-ready.png)
- [蜜桃汽水](native/peach-soda-ready.png)
- [未勾选协议](native/peach-soda-unchecked.png)
- [登录中](native/peach-soda-submitting.png)
- [错误提示](native/peach-soda-error.png)

## 复查

```powershell
npm run typecheck
npm run test:compile
node scripts/generate-login-art.cjs
node scripts/build-login-visual-harness.cjs
# 开启 tmp/login-visual-harness 的自动化端口 9453：
node scripts/accept-login-themes.cjs
node scripts/preview-login-themes.cjs
node scripts/verify-login-redesign.cjs
```
