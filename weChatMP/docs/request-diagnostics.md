# 推荐圈子正式环境请求诊断


推荐和搜索列表 `/groups/discover`、`/groups/search` 使用微信 `wx.getRealtimeLogManager()`，开发版、体验版和正式版均启用，不需要登录，不向业务服务器发送诊断请求。

上传包含本次修改的新代码包后，先用体验版未登录访问圈子首页，再退出页面或将小程序退到后台。在微信公众平台运维中心的「实时日志」中按测试时间、页面 `pages/circles/index`、FilterMsg `easyhe-request-v1` 查询，确认能查到记录后再提审。后台入口名称可能随平台调整，以实时日志入口为准。

记录含 `trace`（单次请求的开始/结果关联标识）、时间、版本、环境、API 基址、平台、基础库版本、是否携带登录态、超时配置、耗时；结果含 HTTP 状态码、业务码、requestId，成功含列表条数。失败含应用错误码，网络失败含 `failureKind` 分类：timeout、domain_not_allowed、tls、dns、abort、connection、unknown。原始微信错误文本不上传。

查询时先选审核时间范围，筛选上述 FilterMsg，必要时取消日志级别和页面筛选。不要只查 error：start/success 在 info 级别。每次小程序运行最多记录 12 条开始/成功事件和 12 条失败事件，控制微信日志体积；后续失败仍可记录，但可能没有对应 start。

- failure + HTTP 状态：用 requestId 和时间查业务日志。HTTP 200 + 非成功业务码也会记录 failure。
- failure + failureKind、没有 HTTP 状态：微信 SDK 连接失败，按分类排查域名、TLS、DNS、超时等。
- success + itemCount > 0：请求封装已收到成功列表；若仍显示异常，继续检查页面渲染链路。
- 只有 start：请求尚无结果、运行被中断或结果日志未收集，不能据此确定根因。
- 完全没有日志：确认版本及后台筛选条件。微信日志上报同样受网络、基础库和平台收集能力影响，不能保证审核设备日志必达。

不记录查询参数、请求体、响应正文、Token、Cookie、用户标识或原始错误消息；诊断 SDK 不可用、抛错均不影响原请求。无需修改后端或 Nginx，也不改变游客权限及请求重试行为。
