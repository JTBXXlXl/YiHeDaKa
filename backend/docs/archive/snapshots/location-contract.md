# 后端位置快照与客户端定位暂停契约

## 当前入口

小程序 checkin-submit 的 locationEnabled/locationRequired 固定 false，页面不展示位置采集入口；不能再按“活动启用位置时显示控件”描述当前客户端。

后端 CreateCheckinDto/EditCheckinDto、位置策略和历史位置读取保留。合法 API 请求若携带位置仍须满足活动 contentRule、输入校验、提交/编辑权限及事务约束；客户端暂停不等于后端字段已删除。

## 数据、校验与审核

submission_locations 按 submission_version_id 保存版本快照，包含纬经度、CHOOSE_LOCATION/CURRENT_LOCATION 来源、名称/地址/精度和 capturedAt。纬度 -90..90、经度 -180..180，小数精度及采集时刻按 location.policy 校验；未来超过五分钟的采集时间被拒绝。历史快照不被后续地图搜索覆盖。

地点名称文字审核失败不写新业务版本，按所属打卡失败稿流程恢复；精确地址不作为该公开地点名称审核输入。坐标不进入普通日志/Outbox 正文。

## 读取与处置

GET /api/v1/checkins/:id/location 及版本投影先检查记录读取权。本人/有效活动发起人可读取精确信息，其他获准成员仅得名称、来源和采集时间，不含坐标、地址、精度。删除、恢复、注销与合规物理清理按记录及专门处置流程执行。

位置授权/地图真机步骤不再列为当前可用流程；恢复客户端定位需要重新确认入口、隐私授权及验收。实现：[位置策略](../../../src/modules/location/location.policy.ts)、[DTO](../../../src/modules/checkin/checkin.dto.ts)、[提交页](../../../../wechat-miniprogram/feature-pages/checkin-submit/index.ts)。
