# 补卡关闭及历史数据兼容契约

## 当前接口与页面行为

MakeupModule 未在 AppModule 挂载，小程序未注册补卡页面。补卡规则、申请、审批、提交及失败稿重试不作为当前开放流程。

旧 URL 声明仍可在源码检索，但其 Controller 没有产品注册链，因此不提供原先的成功业务响应；正常产品访问按未注册路由处理。认证、全局限流等中间件可能先拒绝请求，不能把所有请求的结果都硬编码成同一个业务状态。

## 数据与兼容

补卡 capabilities 固定关闭；普通打卡服务拒绝 makeupRequestId。历史 MakeupRule/MakeupRequest/MakeupRecord、历史统计重建、注销清理和既有 Outbox 消费兼容保留。

关闭入口没有删除已提交迁移、历史业务行或对象；恢复入口需要重新确认产品范围并验证权限、消费者与前端，不是直接重新执行旧调用示例。

## 源码定位

- [当前根模块](../../../src/app.module.ts) 与 [相关实现](../../../src/modules/makeup/makeup.module.ts)。
- [关闭范围及历史验证记录](retired-features-contract.md)。
- [前端页面注册](../../../../wechat-miniprogram/app.json)。

本文已移除旧的“创建→操作→成功”接口使用教程；历史测试证据应在对应带日期记录查看，不能据此宣称当前可用或已经部署。
