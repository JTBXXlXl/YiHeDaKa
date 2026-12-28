# 主题资源与发布打包

运行时主题图片由资源工厂、页面、组件和公共样式共同引用。动态资源必须出现在上传保留清单中，不能仅凭磁盘存在认定进入微信上传包。

## 更新资源清单

在小程序目录执行：

```powershell
npm run test:compile
node scripts/pin-theme-runtime-assets.cjs
npm run check
```

required-files.json 由当前引用重新生成；检查实际原生包分析清单、文件格式、引用和主包预算。运行时发布格式按验证器允许的 PNG/JPG/GIF/SVG 执行，不要仅改后缀模拟转换。

## 本地与体验版检查

`scripts/verify-theme-resource-files.py` 使用 Pillow 校验图片及 SVG；`scripts/verify-theme-images-runtime.cjs` 使用独立开发者工具工程验证加载。工具依赖、参数和目标以脚本为准。

类型检查和模拟器加载不能证明体验版资源已进入上传包。资源变化后重新完整编译并上传体验版，核对上传回执和真机图片显示、缺图回退与切换主题。实际上传大小以微信回执为准。
