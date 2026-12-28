# 各主题默认占位图


14 个主题各提供封面、头像、普通图片、书籍封面，共 56 张独立本地资源，合计约 67 KiB。资源目录为 `assets/theme-placeholders/<theme-id>/`。

![14 套主题占位图总览](overview.png)

## 设计

简约主题沿用现有 SVG 图形系统，使用每套主题自己的配色和主题图形：晴紫月芽、薄荷晨露、晴空云朵、杏光太阳、雾玫花朵、海盐波浪、鸢尾拱门、鼠尾草叶枝、珊瑚贝壳、青柠果实、燕麦叠石、丁香花瓣。

“一起长大”采用新芽熊与小鸡的手绘纸感插画；“蜜桃汽水”采用蜜桃、汽水和薄荷气泡的通透插画。卡通主题的封面、头像和普通图片使用内置 ImageGen 生成，书籍封面采用配套 SVG。最终生成提示和来源保存在 [generated-art.json](generated-art.json)。仅做尺寸压缩与格式导出，未修改生成插画内容。

## 使用行为

- 未设置图片、真实图片加载期间或加载失败时，显示当前主题的占位图；图片加载成功后显示原图。
- 切换主题会更新占位图，保持已加载的真实图片。旧的通用头像、圈子图标地址会被识别为占位标记。
- 占位图只属于界面呈现，不写入用户资料、封面字段、附件列表，不参与上传、分享或接口提交。
- 覆盖圈子列表与详情、头像编辑、成员与申请列表、排行榜、打卡和评论头像、图片附件、书籍封面等现有图片位置。创建页仍保留选择图片、换图、移除等原有操作。
- 活动没有封面时展示主题默认封面；二维码、海报、文件和视频类型图标保持原有用途。

## 实现与维护

`constants/theme-images.ts` 提供独立资源映射；`utils/theme.ts` 随主题下发资源信息。`theme-image` 处理普通图片、封面和头像缺省；既有 `media-preview` 保留附件状态及事件转发，接入主题图片。

简约图形及书籍封面通过 `node scripts/generate-theme-placeholders.cjs` 生成（先执行 `npm run test:compile`）；卡通源插画通过 `node scripts/optimize-theme-placeholder-art.cjs` 压缩导出，此命令需要生成记录中的本地源文件。正式运行只依赖仓库内的 SVG/WebP，不依赖生成源文件。

## 验证

TypeScript 类型检查及 33 项相关测试通过，包括图片缺失、失败、替换恢复、旧回调隔离、主题切换、旧占位图标识别、资源大小和原生 WXML/WXSS 编译。

微信开发者工具原生渲染验证了 56 张资源解码，以及 14 个主题的缺省图片、失败图片和已有图片状态；另检查了三个主题的圈子和个人页，以及创建圈子、创建活动、活动详情、成员列表。截图与结果见 [原生验收报告](native/report.json)。使用视口为 390×844，测试工程复制真实模板、样式和组件，注入隔离展示数据，页面业务处理器停用；此为视觉验证，不是后端业务流程验收。

39 个注册页面原有事件绑定与业务控件保持一致；121 份页面、服务、状态存储 TypeScript 文件及 737 个既有图片资源均未改动，主题配色和导航样式保持不变。[隔离校验报告](isolation.json)

复查命令：

```powershell
npm run test:compile
node scripts/build-theme-placeholder-harness.cjs
# 在开发者工具开启 tmp/theme-placeholder-harness 的自动化端口 9452 后执行：
node scripts/accept-theme-placeholders.cjs
node scripts/verify-theme-placeholder-isolation.cjs
```

## 代表截图

- [蜜桃汽水圈子页](native/circles-peach-soda.png)
- [蜜桃汽水个人页](native/profile-peach-soda.png)
- [一起长大圈子页](native/circles-grow-together.png)
- [薄荷圈子页](native/circles-mint.png)
- [创建圈子](native/group-create-peach-soda.png)
- [创建活动](native/activity-create-peach-soda.png)
- [蜜桃汽水占位图状态](native/gallery-peach-soda.png)
