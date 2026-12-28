# 打卡历史、版本与媒体读取契约

## 路由与查询

以下均要求 Bearer，只有 GET；无权/不存在统一 404，响应沿公共信封。

- GET /api/v1/checkins/history/days：有记录的业务日列表，支持 activityId、scope=OWN|VISIBLE、from/to、page/pageSize。
- GET /api/v1/checkins/history/days/:date：指定日可见记录，按 submittedAt DESC、id DESC 排序。
- GET /api/v1/checkins/:id：当前版本、状态及按权限裁剪的内容。
- GET /api/v1/checkins/:id/versions：历史版本分页。
- GET /api/v1/checkins/:id/versions/:versionNo：指定版本快照。

默认 page=1/pageSize=20，page 最大 10000、pageSize 最大 50；日期范围及字段由当前 DTO 校验。当前小程序从活动动态、记录详情/版本和成员记录进入，不提供旧独立 history 页导航。

## 当前记录与音频权限

OWN 为本人记录，包括本人可读的已删除/作废历史；VISIBLE 还包含当前获准互看的有效记录。ACTIVE 圈成员可查看圈内有效记录，圈子共享不再要求 allowViewOthers=true，也不统一要求预先加入活动；个人活动仍按本人、有效活动成员、发起人/互看规则判断。

圈内已获记录读取权的成员可以看到已放行 AUDIO 摘要，不再仅限作者和发起人。个人活动音频限制仍按当前投影规则。被屏蔽记录对其他人隐藏，退出/停用等情况按当前记录与对象授权处理，不能用历史 fileId 绕过。

版本返回 audio={fileId,durationMs,canPlay}|null，canPlay 是提示，真正播放仍需 POST /files/:id/access 重新鉴权。删除记录恢复前不签发普通绑定附件短链。版本里的书籍字段仅是历史快照，不开放选书或书籍阅读提交。

## 文件、位置与快照

附件投影不返回 bucket/objectKey/云凭证/签名 URL；文件进入删除流程或非 BOUND 时不展示。live 下非作者 IMAGE/AUDIO 需当前对象微信通过，跳审类别仍需文件审核状态。未通过文字审核的原文件名按策略使用类别固定名称。

位置后端快照仍可按权限读取：本人/有效发起人可见精确信息，其他获准成员只得脱敏地点字段；当前小程序不提供新定位输入。后续地图结果、内容编辑或关闭书籍入口不覆盖历史版本。

实现：[CheckinHistoryService](../../../src/modules/checkin/checkin-history.service.ts)、[DTO](../../../src/modules/checkin/checkin-history.dto.ts)、[FileService](../../../src/modules/file/file.service.ts)。本文不重新签收历史联调/真机结果。
