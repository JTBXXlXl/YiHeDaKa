# M11-PM-02 音频管理访问口径


2026-11-17，用户批准：当前 ACTIVE 圈主和管理员可播放本群成员在群期间提交的**有效**打卡录音，独立于活动 `allowViewOthers`；每次签发短期 URL 必须记审计。已退圈成员只允许访问其在圈期间提交的记录，普通成员无管理播放权。个人活动与其他圈活动不得经此入口访问。

播放仅限当前打卡版本绑定的 AUDIO，文件须 BOUND、未被审核拒绝，上传会话及 objectKey 与成员和活动一致。删除、作废、拒绝的打卡不签发 URL。每次成功签发记录 `GroupManagementLog.action=AUDIO_PREVIEW_GRANTED`，包含群、调用者、目标成员、submissionId、fileId、过期时间和 requestId，不存储签名 URL、objectKey、正文或手机号。群管理日志由现有 OWNER/ADMIN 查询接口读取。

签发地址最长 60 秒。既有 `group_members` 单行关系在重复入退圈后会覆盖更早的 joinedAt，M11 继续按保存的当前区间保守拒绝更早历史；完整多段入退圈 UAT 需要独立历史模型。此批准冻结本卡 D5/D6 音频访问和审计口径，不等同于 M11-QA-01 真机及累计回归通过。
