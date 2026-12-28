# 普通打卡录音规则与历史书籍快照

## 当前录音行为

普通 CHECKIN 打卡保留录音能力。contentRule.audio 支持 enabled、required、maxCount、minDurationMs、maxDurationMs；maxCount 默认 1、范围 1–5，默认时长范围 3000–600000 ms。旧规则缺少 audio 时视为禁用。音频计入 minimumContentTypes；必填音频必须至少包含一个服务端确认上传且探测了时长的 AUDIO 文件。

文件绑定核对所有者、活动、批次、状态、对象、MIME、ETag、签名及探测时长。live 下 IMAGE/AUDIO 不得超过 10 MiB；AUDIO 最大时长 600000 ms。错误包括 AUDIO_REQUIRED（400）、AUDIO_DURATION_OUT_OF_RANGE（400）、AUDIO_FILE_INVALID（409）。纯音频是否足够仍取决于活动其他必填内容。

## 当前不提供选书提交

书籍上传、书架和阅读入口已关闭。POST /checkins 不接受非空 bookId，普通打卡也不因历史 ActivityBookBinding 强制选书。圈内独立任务整体关闭，不是“不用选书即可继续提交”；须先合法绑定计划，再按计划任务权限提交。

历史版本中的 bookId/bookTitle、书籍关联模型与迁移保留，不回填或擦除快照。BOOK_REQUIRED/BOOK_NOT_IN_ACTIVITY 等旧策略符号仍可能存在于历史代码，但不能作为当前普通提交的选书错误流程。

## 事件、读取与证据

Checkin.Submitted 等事件沿用 v1，音频字段与统计消费按当前 Service/投影实现；历史书籍字段不授权新书籍引用。音频读取与播放须分别通过记录/圈成员及对象级授权，不能只因拿到 fileId 即播放。

实现见 [内容策略](../../../src/modules/checkin/checkin-content.policy.ts)、[提交服务](../../../src/modules/checkin/checkin.service.ts)、[文件服务](../../../src/modules/file/file.service.ts)。版本和音频摘要见 [历史契约](checkin-history-contract.md)。历史迁移 20261117110000_m9_be_03_checkin_audio_book 保留；不得为关闭入口删除快照列或重写迁移。
