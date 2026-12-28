当时决策/实现记录：# M9-PM-01 书本与录音打卡规则冻结（临时 PM，2026-11-16）

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。



任务依据：增量需求 §A、§D 中 D1/D7；`docx/EasyHe-任务卡.md` M9-PM-01；设计方案 （原版章节号；现按当前技术设计定位）（录音原为延期项，本增量升为可开发）；既有 `m2-pm-02-activity-decisions.md`、`m3-pm-01-file-decisions.md`、`m5-pm-01-statistics-metric-decisions.md`；预备稿 `m9-be-01-readiness.md`。用户指令「授权临时产品经理，领取 M9-PM-01」。

当时决策/实现记录：状态：**有条件冻结**。冻结本卡要求的 D1/D7、书本字段、录音上传/时长/contentRule 默认模板、失败文案与 UAT，供 `M9-BE-01~04`、`M9-FE-01~03`、`M9-PM-02` 引用。

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。 这是当时状态，不是当前缺口；openToMembers、圈资料和当前业务重试实现请查对应 Controller/Service。

前置说明：`M5-QA-01` 仓库内仍为**不通过 / 不可全量签收**；增量门禁允许「有条件后领 M9-PM」。本冻结**不替代** M5 全量签收，不放开 M6 Ready，也不宣称录音真机链路已验收。

### 修订记录（2026-11-24，用户授权临时 PM）

| 项 | 原冻结 | 现冻结 |
| --- | --- | --- |
| `contentRule.audio.maxCount` | 固定 **1–1** | 发起人可设 **1–5**；默认仍为 **1** |
| 同 batch 可上传/绑定的 AUDIO 个数硬顶 | 与 maxCount=1 对齐为 1 | 硬顶 **5**（不得高于 contentRule；单**上传会话**仍 1 个 AUDIO 文件） |

### 修订记录（2026-11-24，用户要求跨端录音）

| 项 | 原冻结 | 现冻结 |
| --- | --- | --- |
| AUDIO 扩展名 / MIME | `.m4a`/`audio/mp4`、`.mp3`/`audio/mpeg`、`.aac`/`audio/aac` | 增补 `.webm`/`audio/webm`（MIME 可带 `;codecs=…`，服务端归一化为 `audio/webm`） |
| WebM 完成确认 | 明确拒绝至有可信容器解码 | 服务端解析 Segment/Info/Duration + TimestampScale；须有音频轨、**拒绝含视频轨**的 WebM；仍不得信任文件名时长 |

大小/时长硬上限、会话模型不变。用于覆盖 H5 / 部分安卓·鸿蒙浏览器 MediaRecorder；微信原生 RecorderManager 仍以 m4a/aac 为主。里程碑 Accepted 仍待 QA/真机，不因本修订宣称 Accepted。

其余 MIME/大小/时长硬上限、会话模型、默认模板「推荐预填仍为 1」、完成日口径不变。里程碑 Accepted 仍待 QA/真机，不因本修订宣称 Accepted。

适用范围：Book / GroupBook / ActivityBookBinding；`UploadCategory.AUDIO`；打卡 `contentRule.audio` 与提交 `bookId`；历史播放权限的**本人与活动发起人**边界（圈主跨 `allowViewOthers` 播放留给 M11）。  
当时决策/实现记录：明确不做：排行榜（M10）、圈主听他人录音（M11）、公开书城/ISBN 商城、TTS 评分、蓝牙/人脸签到。

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。


---

## 一、依赖与开工摘要

| 项 | 结论 |
| --- | --- |
| 历史规则：卡目标 | 冻结 D1/D7 + 书本创建字段 + 录音 MIME/大小/个数/时长 + contentRule 默认模板 + 失败文案/UAT；此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。 |
| 依赖 | M5-QA-01：全量未签收；按增量计划允许本卡有条件开工 |
| 现状 | 无 Book 域；无 AUDIO；`contentRule` 仅 text/image/file/video/location；仅有 `videoDurationMs` |
| 可沿用 | 私有存储 + 短期签名、上传会话 10 分钟、完成确认复核、打卡幂等与完成日口径（`metric_version=1`）、活动发布后核心规则冻结 |
| 签收类型 | 本卡：**有条件冻结（规则可开发）**；里程碑 Accepted 仍待 M9-QA-01 + 真机录音证据 |

当时决策/实现记录：拟冻结议题：D1、D7、书本字段与去重、书架/绑书权限与生命周期、AUDIO 策略、contentRule 模板、错误文案、UAT。

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。


---

当时决策/实现记录：## 二、D1：活动与书本绑定

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。


**冻结结论：一活动可绑定多书；`ActivityBookBinding` 唯一键 `(activityId, bookId)`。**

| 项 | 口径 |
| --- | --- |
| 活动类型 | 仅 `CHECKIN` 可绑书；`SIGNIN` 拒绝绑书 |
| 单活动上限 | 同时 ACTIVE 绑定最多 **50** 本（可配置下调，不可无上限） |
| 重复绑定 | 同 `(activityId, bookId)` 再次绑定返回当前结果，**幂等成功**，不双写 |
| 谁可绑/解绑 | 仅活动管理者（创建者）；群 OWNER/ADMIN **不因群角色**获得绑书权（与 M2「ADMIN 只能管自己创建的活动」一致） |
| 何时可改绑定 | `DRAFT`、`PUBLISHED` 可增删绑定；`ENDED`/`ARCHIVED` 禁止变更 |
| 解绑与历史 | 解绑**不**改写历史提交上的 `bookId` 快照；列表/详情仍展示提交当时书名摘要 |
| 提交校验 | 活动存在 **≥1** 条绑定时：请求**必须**带 `bookId`，且 `bookId` ∈ 当前绑定集合且对应 `Book.status=ACTIVE`；否则 `BOOK_REQUIRED` / `BOOK_NOT_IN_ACTIVITY` |

**可测边界**

| # | 场景 | 期望 |
| --- | --- | --- |
| D1-1 | 同活动绑定书 A、B | 成功，列表含两本 |
| D1-2 | 重复绑定 A | 幂等，仍一条 |
| D1-3 | 绑定第 51 本 | 拒绝（校验失败） |
| D1-4 | 有绑定，提交不带 bookId | `BOOK_REQUIRED`，无完成日增量 |
| D1-5 | 有绑定，bookId 不在集合 | `BOOK_NOT_IN_ACTIVITY` |
| D1-6 | 解绑后历史仍含原 book 摘要 | 历史可读；新提交不可再用已解绑书 |

---

## 三、D7：未绑书时的纯录音

**冻结结论：活动当前绑定数为 0 时，允许不传 `bookId`（纯录音打卡）；一旦存在绑定则适用 D1 必传规则。**

| 项 | 口径 |
| --- | --- |
| 未绑书 + 不传 bookId | 允许；打卡成败只看成员身份、时段、`contentRule`（含 audio）等既有规则 |
| 历史规则：未绑书 + 传入 bookId | **允许**：`bookId` 须指向 `ACTIVE` 书本，且调用者对该书有引用权（本人创建，或本书在活动所属圈子书架上；个人活动则限本人创建）。用于后续 `BOOK_COUNT` 可计；**不**要求写入 `ActivityBookBinding`；此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。 |
| 未绑书 + 非法 bookId | `BOOK_NOT_IN_ACTIVITY`（语义：不可用于本活动提交），无完成日增量 |
| 从「无绑定」变为「有绑定」 | 发布后可增绑定（见 D1）；变更后新提交立即按新规则校验；旧提交不回溯 |

**可测边界**

| # | 场景 | 期望 |
| --- | --- | --- |
| D7-1 | 零绑定 + 合法 AUDIO + 无 bookId | VALID + 完成日 +1（若该日首次） |
| D7-2 | 零绑定 + 合法 bookId（自建） | VALID，事件 payload 带 bookId |
| D7-3 | 零绑定 + 他人私有书 / 归档书 | 拒绝 |
| D7-4 | 先零绑定可提交 → 绑书后缺 bookId | 拒绝 `BOOK_REQUIRED` |

---

当时决策/实现记录：## 四、书本实体与书架

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。


### 1. 创建字段（API 可写）

| 字段 | 规则 |
| --- | --- |
| `title` | **必填**；trim 后 1–100 字符；禁止仅空白 |
| `author` | 可选；trim 后最长 100；空串存 `null` |
| `isbn` | 可选；仅数字与连字符，规范化去连字符后 10 或 13 位；非法则 `VALIDATION_FAILED`；**v1 不做全局唯一** |
| `coverFileId` | 可选；须为调用者名下 `IMAGE` 且 `UPLOADED`/已绑定可用；用途校验在 BE |
| `source` | 用户创建接口固定 `USER_CREATED`；`CATALOG`/`IMPORTED` 预留，首期 API 不开放写入 |
| `status` | 创建为 `ACTIVE`；归档为 `ARCHIVED` |

### 2. 去重与归档

- **v1 不去重**：同名同作者、同 ISBN 允许多条 `Book`；唯一性只落在 `GroupBook(groupId,bookId)` 与 `ActivityBookBinding(activityId,bookId)`。
- 归档：创建者可归档；**不**级联删除绑定与历史。归档书：**不可**新加入书架、**不可**新绑活动、**不可**作为新提交的 `bookId`；已有绑定行保留至管理者解绑。
- 封面与附件保留：沿用 M3「活动结束后历史及绑定附件至少一年」；合规删除另卡。

当时决策/实现记录：### 3. 圈子书架 `GroupBook`

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。


| 操作 | 权限 |
| --- | --- |
| 查看列表 | 群 `ACTIVE` 成员 |
| 添加 | 群 `ACTIVE` 成员（含 MEMBER）；书须 `ACTIVE`；重复添加幂等 |
| 移除 | 添加者本人，或群 `OWNER`/`ADMIN`；普通 MEMBER 不可移除他人添加的书 |
| 历史规则：解散群 | 不删 `Book` 实体；书架关联随群策略只读/不可写（写接口 403/冲突，与既有解散口径一致）；此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。 |

当时决策/实现记录：个人活动无圈子书架；选书来源为「本人创建的 ACTIVE 书」+（若活动后来绑书）活动绑定集。

此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。


### 4. 模板分类

`Template` 的 `READING` **仅分类标签**，不代替 `Book` 实体；本卡不要求改模板域。

---

## 五、AUDIO 上传与时长

沿用 M3：私有对象、上传会话、完成确认 HEAD/MIME/大小复核、短期签名 access；**禁止**永久公开 URL。

| 项 | 冻结值 |
| --- | --- |
| 类别 | `UploadCategory.AUDIO`（新增） |
| 扩展名 | `.m4a`、`.mp3`、`.aac`、`.webm`（跨端录音） |
| MIME | `audio/mp4`、`audio/mpeg`、`audio/aac`、`audio/webm`（大小写不敏感；可带 codecs 参数，服务端剥离）；扩展名与 MIME 须配对 |
| 单文件大小 | 默认 **≤ 10 MiB**（`UPLOAD_MAX_AUDIO_MB`，可配置下调） |
| 单次上传会话个数 | 与视频一致，会话级 **1** 个 AUDIO 文件；同一 `batchId` 下可多次建会话，合计 AUDIO 个数 ≤ `min(contentRule.audio.maxCount, 5)` |
| 时长字段 | `File.audioDurationMs`（服务端持久化）；客户端上报仅参考 |
| 完成确认 | 须探测/复核时长；无法探测或与声明严重不符 → 会话不可变为成功可用，打卡不可绑该文件 |
| 上传策略上限时长 | 策略层硬上限 **10 分钟**（600_000 ms），与 contentRule 默认 `maxDurationMs` 对齐；contentRule 可更严，不可超过策略硬上限 |
| 清理 | `BOUND` 至有效打卡版本的 AUDIO **不得**被孤儿清理误删（对齐视频/图片绑定语义） |

**微信真机**：RecorderManager 实产生成的 MIME/扩展名以真机清单为准；若实测出现额外合法组合，由 M9-BE-02/QA 补白名单并修订本表，**不得**放宽大小/时长硬上限而不升决策说明。

`.wav` 及其他格式：**仍不做**；需要时另修订本决策。`video/webm` 不得作为 AUDIO 上传。

---

## 六、contentRule 扩展与默认模板

### 1. 结构

在既有 `text/image/file/video/location` 旁增加可选 `audio`：

```text
audio?: {
  enabled: boolean
  required: boolean
  maxCount: number          // 默认 1，范围 1–5（发起人在草稿可配；打卡提交按该值限制）
  minDurationMs?: number    // 默认 3000；≥0；须 ≤ maxDurationMs
  maxDurationMs?: number    // 默认 600000；须 ≤ 上传策略硬上限
}
```

- `required=true` 时必须 `enabled=true`。
- 计入 `minimumContentTypes`：有 ≥1 个合法 AUDIO 绑定时，audio 算作一种已呈现类型。
- **存量活动**：规范化时若未声明 `audio`，视为 `enabled=false, required=false`（不破坏旧图文打卡）；已发布且规则快照中 `maxCount=1` 的活动保持原快照，不回写。
- 发布后核心规则仍不可改（M2）；草稿可配 audio（含调整 `maxCount`）。
- 上传批次硬顶与 `file` 同类口径对齐为 **5**；活动 `maxCount` 不得突破该硬顶。

### 2. 「读书录音」推荐默认模板（创建读书类活动时的产品默认，非强制改所有活动）

```json
{
  "text": { "enabled": true, "required": false, "maxLength": 5000 },
  "image": { "enabled": false, "required": false, "maxCount": 9 },
  "file": { "enabled": false, "required": false, "maxCount": 5 },
  "audio": {
    "enabled": true,
    "required": true,
    "maxCount": 1,
    "minDurationMs": 3000,
    "maxDurationMs": 600000
  },
  "minimumContentTypes": 1
}
```

FE 可用该模板预填；发起人仍可在草稿阶段改为「audio 可选」或关闭（关闭则退回非录音活动）。

### 3. 提交成功判定（服务端真相，增量条款）

在既有成员/时段/日上限/幂等之上增加：

1. 若 `audio.required`：至少 1 个状态可用的 `AUDIO` 文件绑定本版本，且 `audioDurationMs ∈ [minDurationMs, maxDurationMs]`（闭区间）。
2. 若 `audio.enabled` 且提交了 AUDIO：同样校验个数与时长；未启用则拒绝携带 AUDIO。
3. `bookId` 按 §二 / §三。
4. 成功：`VALID`；`Checkin.Submitted.v1` payload **兼容扩展** `bookId?`、`audioDurationMs?`、`audioFileIds?`；旧消费者可忽略新字段。
5. 同日多次有效提交仍只计 **1** 完成日（`metric_version=1`）；删除/作废后投影可校准回落。

---

## 七、失败文案与错误语义

BE 契约定义稳定错误码；FE 展示下列用户文案（可微调标点，语义不得改）。

| 语义码（建议） | 用户文案 |
| --- | --- |
| `AUDIO_REQUIRED` | 请完成录音后再提交 |
| `AUDIO_DURATION_OUT_OF_RANGE` | 录音时长不符合活动要求，请按提示重录后提交 |
| `AUDIO_FILE_INVALID` | 录音无效或未上传完成，请重录后再试 |
| `BOOK_REQUIRED` | 请先选择本书再提交 |
| `BOOK_NOT_IN_ACTIVITY` | 该书不在本活动允许范围内，请重新选书 |
| 上传 MIME/大小 | 沿用 M3：类型不支持 / 超过大小上限 |
| 拒绝麦克风 | （FE）无法使用麦克风。请在系统设置中允许微信使用麦克风后重试；**不得**本地伪造已打卡 |

时长越界时 FE 可在文案下补充动态区间（如「需 3 秒～10 分钟」），数值以活动规则为准。

播放 access（本卡边界）：仅**提交者**与**活动发起人**可取签名播放 URL；圈主跨成员播放见 M11，本卡 UAT 不要求。

---

## 八、UAT（本卡可执行清单）

角色：有效活动成员、非成员、活动发起人、群 OWNER/ADMIN/MEMBER（绑书权限对照）。

| ID | 前置 | 步骤 | 期望 | 证据类型 |
| --- | --- | --- | --- | --- |
| U1 | 活动绑书 A、B；audio required | 不带 bookId 提交 | `BOOK_REQUIRED`；无完成日 | API/自动化 |
| U2 | 同上 | bookId=A + 合法 AUDIO | VALID；历史可播（本人） | API + 本机播放 |
| U3 | 同上 | bookId 为未绑定书 | `BOOK_NOT_IN_ACTIVITY` | API |
| U4 | 零绑定；audio required | 无 bookId + 合法 AUDIO | VALID | API |
| U5 | audio required | 无 AUDIO / 仅图文 | `AUDIO_REQUIRED`；无完成日 | API |
| U6 | min=3s max=10min | 时长 2s / 601s | `AUDIO_DURATION_OUT_OF_RANGE` | API（可用探测桩） |
| U7 | 合法区间 | 同日第二次有效录音提交 | 两条记录；完成日仍 1 | API + 统计 |
| U8 | 有效录音打卡 | 软删/作废全部有效 | 完成日回落（校准后） | API + worker |
| U9 | 非成员 / 篡改 objectKey | 上传或提交 | 失败；不落 VALID | API |
| 历史规则：U10 | 群 MEMBER | 加书架 / 绑活动书 | 可加书架；不可绑活动书 | API；此处为原产品决策；书籍、补卡和签到入口已关闭，普通音频及历史数据兼容保留。 |
| U11 | 归档书 | 新提交引用 / 新绑定 | 拒绝 | API |
| U12 | 真机 | RecorderManager → m4a 上传 → 提交 → 历史播放 | 主路径通过 | **真机**（M9-QA 门禁；本卡冻结不宣称已过） |

隐私：录音用途须在隐私说明/授权文案中声明；细则已由 [m9-pm-02-book-audio-ux-decisions.md](m9-pm-02-book-audio-ux-decisions.md) 冻结。

---

## 九、对下游输入包

### BE

| 卡 | 可开工条件 | 注意 |
| --- | --- | --- |
| M9-BE-01 | **可开工（待联调）** | 模型/CRUD/唯一约束/鉴权按 §二～四；错误码表同步 |
| M9-BE-02 | 依赖本决策 + M3-BE-02 | AUDIO 策略、时长字段、播放 access、清理 |
| M9-BE-03 | 依赖 BE-01/02 | contentRule.audio、bookId、错误码、Outbox 扩展 |
| M9-BE-04 | 依赖 BE-03 | 历史音频摘要；本人/发起人 access |

契约路径与分页默认（1/20、最大 50）可沿用预备稿；正式 OpenAPI 以实现卡为准，不得与本决策冲突。

### FE

| 卡 | 注意 |
| --- | --- |
| M9-PM-02 | 已冻结：[m9-pm-02-book-audio-ux-decisions.md](m9-pm-02-book-audio-ux-decisions.md) |
| M9-FE-01～03 | 交互/文案以 PM-02 为准；规则数值以本文件为准；未完成上传不可提交；不展示永久 URL |

### 延期与解除条件

| 延期项 | 解除条件 |
| --- | --- |
| 真机 MIME 最终白名单补全 | M9-FE-02/QA 真机清单评审后修订 §五 |
| 真实 COS 云联调 | 用户恢复 COS 联调环境（沿用 M3 延期） |
| M5 全量签收 | 反向对账 + 真机证据补齐后重开 M5-QA |
| 圈主播放他人录音 | M11-PM / M11-BE |

---

## 十、签收与影响

**本卡签收建议：有条件通过（规则冻结，可开发）。**

- 允许：`M9-BE-01` 进入 Ready/Developing；`M9-PM-02` 已有条件签收；`M9-FE-01` 可在 BE-01 + PM-02 后排期。
- 不允许：宣称 `M9-QA-01` 或里程碑 Accepted；不允许因本卡放开 M6。
- P0/P1：本卡为规则卡，无运行时缺陷项。

残留问题（非阻塞本卡冻结）：无。若用户希望「零绑定也禁止传 bookId」或「绑书上限改为其它数字」，可单条修订本文件并注明迁移影响。

下一张产品卡：`M9-PM-02`（依赖本卡已满足）。
