# 普通打卡音频契约

## 当前录音行为

普通 CHECKIN 打卡保留录音能力。contentRule.audio 支持 enabled、required、maxCount、minDurationMs、maxDurationMs；maxCount 默认 1、范围 1–5，默认时长范围 3000–600000 ms。旧规则缺少 audio 时视为禁用。音频计入 minimumContentTypes；必填音频必须至少包含一个服务端确认上传且探测了时长的 AUDIO 文件。

文件绑定核对所有者、活动、批次、状态、对象、MIME、ETag、签名及探测时长。live 下 IMAGE/AUDIO 不得超过 10 MiB；AUDIO 最大时长 600000 ms。错误包括 AUDIO_REQUIRED（400）、AUDIO_DURATION_OUT_OF_RANGE（400）、AUDIO_FILE_INVALID（409）。纯音频是否足够仍取决于活动其他必填内容。

## 事件、读取与证据

Checkin.Submitted 等事件沿用 v1，音频字段与统计消费按当前 Service/投影实现。音频读取与播放须分别通过记录/圈成员及对象级授权，不能只因拿到 fileId 即播放。

实现见 [内容策略](../src/modules/checkin/checkin-content.policy.ts)、[提交服务](../src/modules/checkin/checkin.service.ts)、[文件服务](../src/modules/file/file.service.ts)。版本和音频摘要见 [历史契约](checkin-history-contract.md)。
