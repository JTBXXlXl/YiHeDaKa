# 微信媒体审核、跳审类别与回调契约

## 哪些文件进入微信媒体审核

IMAGE/AUDIO 为微信可审核类别，live 下最大 10 MiB。完成服务端对象校验/封存后初始 PENDING，异步受理只记 traceId，不等于通过。DOCUMENT/ARCHIVE/VIDEO 跳过微信媒体审核，完成逻辑将其按跳审政策处理；这些类别不等待微信回调，不因无微信记录而一律禁止绑定或访问。

所有类别仍需满足上传用途、活动规则、大小/MIME/签名/ETag、文件状态和对象授权。无 activityId 的新上传仅允许 IMAGE；书籍/反馈入口关闭，不能用跳审文档恢复其用途。live 超限图片/音频新上传或新版本复用被拒绝，视频/文档/压缩包可在其他条件满足时合法保留或新增。

## 回调接入与状态

GET/POST /api/v1/wechat/media-review-callback 使用专门签名验证。GET 校验后返回 echostr；POST 验签、必要时解密、核对 appid，按 wxa_media_check 的 trace_id/result.suggest 处理，成功返回原始 success，不套普通 API 信封。

API 仅对该路径启用任意 Content-Type 的受限文本解析（32 KiB），其他接口保留标准解析。公众平台配置的 Token/EncodingAESKey、HTTPS 可达性和服务端模式须在目标环境核对；配置存在不能证明真实回调成功。

对匹配当前 objectKey/etag 的结果：pass 通过，risky 拒绝，review 保持待审。重复/过时/已删除或对象已变化回调不能放行新对象。普通访问、头像/封面展示、历史/动态/互动媒体投影都须应用当前对象策略，而不是只看旧人工 PASSED。

## 待审重试、通知与时间边界

图片/音频需可被微信公网抓取，local 不可抓取、外部请求失败或未确认结果不能伪造通过。当前 Worker 按分钟检查待审，在上传后 60 分钟内执行适用重试；30 分钟仍无结论时按 fileId 去重发送 FILE_REVIEW_DELAYED。超过 60 分钟仍无明确结果，审核记录 TIMED_OUT、文件维持不可向他人公开的 PENDING，发送 FILE_REVIEW_TIMED_OUT 并停止自动请求。

上传后 24 小时内仍接受匹配对象的合法回调，超过期限不改变状态。拒绝发送 FILE_REVIEW_REJECTED；曾延迟后通过按当前通知逻辑发送 FILE_REVIEW_PASSED。通知不包含原名、对象地址、凭证或微信原始响应，也不改变授权状态。

受理/失败写回以本次 attempted_at 为条件，避免旧请求覆盖新尝试。REVIEW 状态不自动放行，监视器输出数量告警。真实用户、模式和通知资格仍由服务复核。

## 读取和人工审核边界

对非文件作者，live 的 IMAGE/AUDIO 必须 auditStatus=PASSED 且微信记录匹配当前对象；跳审类别只按文件审核/对象授权检查，不要求虚构的微信 PASSED。作者可按当前业务路径看本人待审内容，但 REJECTED、删除中、非 BOUND 等仍限制各投影/访问。

圈内共享有效记录和音频不再统一限制为作者/发起人；仍须 ACTIVE 圈资格、有效未屏蔽记录及文件可见性。个人活动按自身互看授权。精确位置不是媒体审核放行的附带权限。

live 模式人工 review 返回 403，不能以平台人工通过替代图片/音频微信审核。平台 review-access 为受角色控制并留审计的审阅例外，不是普通公开读取。

## 运维定位与源码

后台审核功能依赖已部署的审核/通知迁移和当前 API/Worker；本次未核对运行环境迁移状态，不把历史“待部署”记录改成当前已部署。真实测试上传图片及短录音并完成会话，使用 npm run verify:wechat-media-review -- <图片fileId> <音频fileId> 按脚本规则读取结果；不要生成或伪造回调。

源码：[媒体审核服务](../../../src/modules/file/wechat-media-review.service.ts)、[监视器](../../../src/modules/file/file-review-monitor.ts)、[类别可见策略](../../../src/modules/file/wechat-media-support.policy.ts)、[回调控制器](../../../src/modules/file/wechat-media-callback.controller.ts)。历史真实请求/故障结论见对应日期记录，不代替本轮部署/真机验收。
