# 游客新手引导与验证

游客首次进入圈子页时，前三步体验搜索、公开圈子、排行。在排行页点击「继续练习 · 加入圈子」，进入第 4–7 步，模拟加入圈子、添加计划、创建活动和打卡。无公开内容时可直接进入练习。练习数据仅保存在页面中，点击「完成引导」才记录完成。

引导使用当前主题，小屏按实际元素及提示卡定位，必要时滚动；减少动画设置下关闭动画。easyhe_visitor_tour_v1 保存本机完成/跳过状态，重启、登录和退出不重置；清除小程序数据后重新视为首次。

## 检查方法

在小程序目录执行 npm run check，覆盖类型、单元测试及原生 WXML/WXSS 编译。交互测试见 tests/visitor-tour.spec.cjs、tests/custom-tab-bar.spec.cjs；公开访问测试见 tests/release-public-access.spec.cjs。

原生模拟器检查执行 `node scripts/verify-visitor-tour-native.cjs`。需要 Windows、Python/Pillow 和微信开发者工具；在脚本中核对工具路径及端口。脚本复制页面、样式至 tmp 隔离工程，使用本地公开圈子测试服务，通过窗口鼠标消息点击真实控件；不写线上数据。截图和报告输出至 docs/archive/design/visitor-tour。

检查完成/跳过后返回、Tab 切换及冷启动不重复出现；跳转失败不推进。scripts/verify-visitor-tour.cjs 为事件处理冒烟，不能替代真实控件点击。真机还应验证触控、系统字号、横竖屏、权限和网络异常。
