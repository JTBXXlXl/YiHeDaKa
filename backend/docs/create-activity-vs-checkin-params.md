# 创建活动 vs 创建打卡：请求参数对照

日期：2026-11-16。依据：`activity.dto.ts` / `activity-contract.md`、`checkin.dto.ts` / `checkin-contract.md`。  
两者都是「写操作 + Bearer + Idempotency-Key」，但**业务对象完全不同**：活动是规则容器；打卡是在已发布 CHECKIN 活动下提交一条内容记录。

## 1. 一句话区别

| | 创建活动 | 创建打卡 |
| --- | --- | --- |
| 接口 | `POST /api/v1/activities` | `POST /api/v1/checkins` |
| 在做什么 | 新建活动**草稿**（规则/时间/归属） | 向某活动提交一条**打卡记录**（正文/附件/位置） |
| 核心必填 | `type` + `title` | `activityId`（+ 规则要求的内容） |
| 头 | `Authorization`、`Idempotency-Key`（8–80） | 同左 |
| 典型后续 | 再 `publish` 才能被成员打卡 | 无；提交即产生记录与版本 |

## 2. 请求头（相同点）

| 头 | 创建活动 | 创建打卡 |
| --- | --- | --- |
| `Authorization: Bearer <accessToken>` | 必填 | 必填 |
| `Idempotency-Key` | 必填；同用户同键同参返回首次结果，异参 409 | 同左 |
| `Content-Type` | `application/json` | `application/json` |

## 3. Body 字段对照

### 3.1 创建活动 `CreateActivityDto`

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `type` | **是** | `CHECKIN`（需内容打卡）或 `SIGNIN`（签到类活动）；创建后不可改 |
| `title` | **是** | 2–100 字，不能全空白 |
| `description` | 否 | 最多 2000 字 |
| `groupId` | 否 | 有则为群组活动（创建者须为该群 ACTIVE OWNER/ADMIN）；无则为个人活动 |
| `startAt` | 否 | ISO8601，须带 `Z` 或时区偏移；不传则服务端默认 |
| `endAt` | 否 | 同上；若有须晚于 `startAt` |
| `visibility` | 否 | 如 `PRIVATE` / `DISCOVERABLE` |
| `joinPolicy` | 否 | 如 `DIRECT` / `APPROVAL` |
| `rules` | 否 | 见下表；不传则按类型规范化默认规则 |
| `timezone` | 否 | 可选 IANA 时区；省略时服务端默认 `Asia/Shanghai` |

`rules`（`ActivityRuleInputDto`，均可选，服务端规范化）：

| 字段 | 说明 |
| --- | --- |
| `frequencyType` | `DAILY` / `WEEKLY` / `CUSTOM` |
| `weekdays` | `WEEKLY` 用，ISO 1–7，互异 |
| `customDates` | `CUSTOM` 用，`YYYY-MM-DD`，互异 |
| `dailyStartTime` / `dailyEndTime` | `HH:mm`，须成对且结束晚于开始 |
| `dailySubmissionLimit` | 1–10；`SIGNIN` 固定按 1 处理 |
| `contentRule` | 文字/图片/文件等启用与必填、上限、`minimumContentTypes` |
| `allowViewOthers` | 成员是否可看他人内容，默认 false |

创建活动**不接收**打卡正文、`fileIds`、`batchId`、位置坐标。

### 3.2 创建打卡 `CreateCheckinDto`

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `activityId` | **是** | 目标活动 UUID；须为已发布 `CHECKIN`，调用方为有效活动成员 |
| `text` | 视规则 | 最多 5000 字；规则要求文字时才有意义 |
| `fileIds` | 视规则 | UUID 数组，最多 15，去重；对应已上传文件 |
| `batchId` | 条件 | **有附件时必填**；与上传批次一致 |
| `location` | 视规则 | 对象；规则启用位置时才接受 |

`location`（`CheckinLocationDto`）：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `latitude` / `longitude` | 是（若带 location） | 数字 |
| `source` | 是 | 位置来源枚举 |
| `capturedAt` | 是 | ISO8601 |
| `name` / `address` / `accuracyMeters` | 否 | 地点名/地址/精度 |

创建打卡**不接收** `type`、`title`、`rules`、`groupId`、活动起止时间等活动配置字段。业务日 `targetDate`、是否在时段/频率内，一律由**服务端时间 + 活动时区/规则**计算。

## 4. 最小请求示例

### 创建个人 CHECKIN 草稿

```http
POST /api/v1/activities
Authorization: Bearer <token>
Idempotency-Key: act-create-xxxxxxxxxxxx
Content-Type: application/json

{
  "type": "CHECKIN",
  "title": "每日阅读",
  "startAt": "2026-11-17T00:00:00+08:00",
  "rules": {
    "frequencyType": "DAILY",
    "dailySubmissionLimit": 1,
    "contentRule": {
      "text": { "enabled": true, "required": false, "maxLength": 5000 },
      "image": { "enabled": false },
      "file": { "enabled": false },
      "minimumContentTypes": 1
    },
    "allowViewOthers": false
  }
}
```

创建后需再调用 `POST /api/v1/activities/:id/publish`，成员才能打卡。

### 向已发布活动提交打卡

```http
POST /api/v1/checkins
Authorization: Bearer <token>
Idempotency-Key: chk-submit-xxxxxxxxxxxx
Content-Type: application/json

{
  "activityId": "11111111-1111-4111-8111-111111111111",
  "text": "今天读了第 3 章"
}
```

带图示例（文件须先走上传会话并拿到 `fileIds` + `batchId`）：

```json
{
  "activityId": "11111111-1111-4111-8111-111111111111",
  "text": "配图打卡",
  "fileIds": ["22222222-2222-4222-8222-222222222222"],
  "batchId": "33333333-3333-4333-8333-333333333333"
}
```

## 5. 校验与权限差异（摘要）

| 维度 | 创建活动 | 创建打卡 |
| --- | --- | --- |
| 权限 | 登录用户可建个人活动；群活动需群 OWNER/ADMIN | 已发布 CHECKIN 的有效活动成员；群活动还要有效群成员 + ACTIVE 群 |
| 状态前置 | 无（新建即 DRAFT） | 活动须 PUBLISHED，且在 start/end、频率、每日时段内 |
| 内容校验 | 校验规则形状（频率、日限、内容规则组合） | 按活动规则快照校验正文/附件/位置是否满足 |
| 幂等结果 | 同一活动草稿 | 同一提交记录（含 version） |
| 响应要点 | 活动 id、status、rules、capabilities 等 | `id`、`versionId`、`targetDate`、`submittedAt`、`status` |

## 6. 和「签到」的边界（避免混淆）

- **创建 `type=SIGNIN` 的活动**：仍走 `POST /activities`，参数同「创建活动」，规则侧内容要求关闭、日限为 1。
- **一键/扫码签到**：不是 `POST /checkins`，而是签到场次相关接口（如一键签到 / 扫码令牌）；与本文「创建打卡」参数不同。

## 7. 相关文档

- [activity-contract.md](activity-contract.md)
- [checkin-contract.md](checkin-contract.md)
- [location-contract.md](location-contract.md)（打卡位置细节）
