# OSS-BE-01 / OSS-FE-01 本机交付记录


签名 400 进一步排查：用户在服务器确认第一张对象 HEAD/元数据/前缀读取全部 PASS，签名 Range GET 400；另一张对象 404。当前没有 OSS XML 错误码，不能确定签名下载被拒绝的具体原因。诊断增加普通 GET、无响应覆盖参数、V4 对照和有界安全错误字段提取。诊断脚本单测 PASS（7 个场景，新增 HTTP 400/InvalidArgument 安全提取及 V4 成功对照），无业务代码修改，真实对照结果待用户运行。图片原件存在与签名下载失败分开记录。

图片不显示日志补充（2026-11-23）：用户提供 PM2 尾部日志；`f2860e06-839f-44e4-b1af-483da90a102c`、`03323fa7-6b3b-4bcb-a324-850d0edb46ea` 的 access 返回 200，另三项 409，文件审核 backlog 增至 12。日志没有本次 uploads 创建/complete 或 OSS PUT，不能认定新上传失败；200 也不是微信下载成功的证据。诊断补公网签名 Range GET，只输出 HTTP 状态与 MIME 匹配标志。`node --test scripts/oss-access-diagnose.test.cjs` PASS（6 场景含签名下载 403，验证无签名/凭证/正文泄露）；脚本语法检查 PASS，无业务代码改动。服务器结果待用户运行最新脚本，实际问题未宣称修复。

409 / 上传 503 后续：用户截图仅显示 OSS FullAccess / ReadOnlyAccess，无法证明已有 sts:AssumeRole。诊断增加独立 STS 检查、匹配布尔值及受控 STS 错误码；仅发临时凭证，不返回凭证、不写对象/数据库。`node --test scripts/oss-access-diagnose.test.cjs` PASS（1 项，覆盖成功、STS 拒绝、缺对象、ETag 不符、无文件记录 5 场景及敏感信息不输出）；触达 ESLint / 直接 tsc 验证。真实服务器尚无诊断输出，根因待确认。

503 排查补充（2026-11-23）：用户确认只给 RAM 角色授予 OSS 权限，报错文件为启用 OSS 后新上传。后端 Head/GetObject 使用 RAM 用户长期 AccessKey，需要另给该用户当前桶的 OSS 权限。补充受控错误码日志及只读 `scripts/oss-access-diagnose.cjs`，不输出 SDK 原始错误、对象 key、凭证或正文。补充后的四套单测 34 项 PASS，最终 OSS 套件 7 项 PASS；触达 ESLint 和直接 tsc PASS，诊断脚本语法检查 PASS。最初测试 unbound-method 告警已修正。真实服务器/云权限仍未访问验证，权限缺口是当前排查方向而非已观测到的 OSS AccessDenied 证据。此前清库 SQL 6 项隔离验证再次 PASS，专用测试容器已移除，服务器未执行删除。

日期：2026-11-23（Asia/Shanghai）。状态：Review（有条件），非 Accepted，未发布。

## 目标和改动

用户确认 Bucket `yh-yhdk-wechatpm`、杭州地域、RAM 角色 `acs:ram::1629178417931081:role/yhdk`，要求保留并迁移本地历史文件，并明确授权修改同级小程序上传适配。

新增 OSS SDK 适配、配置校验/示例、Docker API/Worker 变量透传、STS 单对象临时权限、私有条件复制封存、短期 HTTPS 访问、封面/预览/导出存储、OSS 切换前数据库/租约检查。小程序新增普通文件直传和视频 5 MiB 分片、取消及安全失败；更新 OpenAPI `grant.mode` 枚举。

新增停写 plan/copy/apply/rollback 工具，按原 key 复制，完整 SHA-256 校验，条件禁止覆盖，事务同步 bucket/ETag、审计、快照冲突拒绝和回退。原件不删除。契约及运维步骤见 [oss-storage-contract.md](../snapshots/oss-storage-contract.md)。

工作区开始时已有大量 tracked/untracked 改动，后端 file 模块多为未跟踪文件；小程序也已有媒体缓存等改动。本轮仅扩展必要文件，未回滚/暂存/提交用户成果，未读写 `.env`、真实密钥或业务对象，未操作实际云桶。

## 验收和实际证据

- A1：OSS 单对象凭证、原会话截止时间、HTTPS、公开 ACL 拒绝策略、封存 key 不可签发、缺参数/user ARN 拒绝：OSS 单测 PASS。真实云权限执行仍 BLOCKED，不能以 Mock 代替。
- A2：私有条件封存、对象缺失/云异常、If-Match 前缀读取、60 秒下载地址、超长范围拒绝、旧 local/COS 回归：相关单测 PASS。
- A3：小程序签名标准串、域名/过期校验、普通直传/403、分片顺序/有界读取/原 MIME、分片失败 Abort：11 项相关用例 PASS；真机 NOT_RUN。
- A4：本地元数据与字节损坏拒绝、活跃导出引用缺失拒绝、物理删除记录允许、同 key 云端内容/ACL 不同拒绝：3 项文件级检查 PASS。
- A5：真实 PostgreSQL 独立容器内迁移应用、files/session ETag 一致更新、原件仍在、回退恢复 SHA-256/bucket、2 条迁移审计、数据库快照变动时拒绝应用：隔离演练 PASS。OSS SDK 在该演练使用独立进程的文件系统替身，未访问真实云；不是历史业务数据迁移证据。
- A6：原上传/清理/合规权限 API 回归：17 项真实 PostgreSQL 用例 PASS。

执行命令与终态：

- `npx jest test/oss.storage.spec.ts test/storage.gateway.spec.ts test/environment.spec.ts test/redaction.spec.ts --runInBand`：PASS，4 套 / 33 项。首跑新增 spec 有 ConfigService 泛型错误，已修复并重跑通过。
- `node --test scripts/oss-local-migration.test.cjs`：PASS，3 项。
- `node scripts/oss-migration.integration.cjs`：PASS，输出 `OSS_MIGRATION_POSTGRES_APPLY_ROLLBACK_CONFLICT_PASS`。首跑仅最终断言误读 stdout，迁移失败原因实际在 stderr；修正断言后重跑通过。测试脚本限制 localhost / oss_test 数据库 / oss_test 用户，不用于生产。
- 独立 `easyhe-oss-migration-test-20261123` PostgreSQL 容器执行 `npm run db:migrate:deploy`：PASS，现有 77 迁移全部应用。仅新建的测试容器，不是开发/生产数据库。
- 同库串行 `npx jest test/upload.api.e2e.spec.ts test/file-cleanup.integration.spec.ts test/file-compliance.api.e2e.spec.ts --runInBand`：PASS，3 套 / 17 项。日志中的存储错误/清理重试来自预期故障用例。
- `npx tsc -p tsconfig.build.json`：PASS；触达 TS 文件的 ESLint / Prettier：PASS。
- `npm run build`：BLOCKED。Prisma generate 在 Windows 重命名 query_engine DLL 时 EPERM；当前机器有其他 API/Worker 进程，本轮未结束用户进程。首次 generate 成功后出现过新增代码头类型错误，已修正，最终直接 tsc 通过；不宣称完整 build PASS。
- `npm run lint`：FAIL。全仓首跑 52 项，其中本轮新增 spec 的 2 项 unsafe assignment 已修正并用触达 ESLint 复验；其余报错位于未触达的 phone-crypto、content-report 及旧测试夹具等文件。未放宽规则或修改无关实现。
- 小程序 `npm run check`：类型检查 PASS，全量测试 219/220，1 FAIL。未触达的 `tests/export.spec.cjs:148` 写死 `http://127.0.0.1:3000`，而已有 `config/env.ts` 使用线上 HTTPS 地址。本轮未改配置或该断言。
- 小程序最终 `npm run typecheck`、`npm run test:compile`、`node --test tests/oss-upload.spec.cjs tests/uploads.spec.cjs`：PASS，11 项；含视频 MIME 修正后的最终版本。
- `git diff --check`：全仓 FAIL，未触达 README 第 91/92 行原有尾随空格；未整仓清理格式。
- 最终触达 tracked 文件的后端/小程序 `git diff --check`：PASS。迁移脚本最终版语法检查及 PostgreSQL 应用/回退演练再次 PASS；本轮独立测试容器已移除。

## 安全、依赖与限制

手工自查：既有对象级鉴权不变；客户端 key 仅后端生成；OSS 目标域名来自校验后的配置；不开放本地静态目录；所有新云写入显式私有；客户端仅获得单 key STS，不能读/列举/写封存目录；策略在原会话到期时失效；SDK 原始异常不外传；迁移只读本地、拒绝符号链接/越界，日志不输出凭证/签名/对象正文。标准安全扫描工具未配置，未宣称 SAST PASS。

新增生产依赖 `ali-oss@6.23.0`（npm 官方 registry 指向 ali-sdk/ali-oss，MIT，精确锁定），开发类型依赖 `@types/ali-oss@6.23.4`。`npm audit --omit=dev --json` 已执行：报告的 6 个受影响包属于既有 Prisma/exceljs 依赖链，没有 ali-oss 新链告警。全仓安装审计仍有既有高危/中危，不能宣称无漏洞；原始报告位于系统临时目录 `easyhe-oss-audit-20261123.json`。未新增前端依赖。

无 schema 变更，新增 Prisma 迁移/迁移回滚 SQL 为 N/A；已提供存储元数据回退工具。未变更 package 验证入口，现有门禁仍适用。待用户安全配置长期密钥、核对 RAM 信任/权限、微信合法域名/生命周期，再执行真实云拒绝测试、真机测试和具备备份的停写迁移；这些未执行项阻止宣称迁移/上线完成。
