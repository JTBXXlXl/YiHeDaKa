# M5-BE-06 本地验收记录（2026-11-16）


当时状态（2026-11-16）：**待联调**。已实现导出任务、权限与脱敏确认、数据库幂等、BullMQ Worker、流式 XLSX、本地私有存储/COS 适配、取消、重试、失败状态、进度、24 小时过期与短期下载地址。前端受影响的 DTO、状态和错误码见 [export-contract.md](../snapshots/export-contract.md)。本卡没有新增 Outbox 事件；数据库任务与审计同事务，提交后入队失败由每分钟调和任务恢复。

本机验证：最终 `npm test -- --runInBand` 54 套、196 项通过；导出专属 PostgreSQL 集成用例验证四类导出、幂等、对象权限、敏感字段确认与脱敏、取消、暂态存储失败重试、50 行分批、私有 XLSX 内容与公式转义，并通过真实 Redis/BullMQ 投递；API 协议用例覆盖未登录、参数错误及五个路由；COS 替身覆盖私有 objectKey/ACL。`npm --ignore-scripts run lint`、`npm run format:check`、`npx tsc -p tsconfig.build.json --noEmit`、`npx prisma validate` 通过。主库迁移 32/32；`npm run verify:m5-be-06:migrations` 在独立空 schema 部署 32 条迁移并验证本卡 down/重建成功，已清理隔离 schema。

故障用例覆盖死信状态与审计、取消和暂态存储失败重试；COS 上传适配使用分片 `uploadFile`，替身契约用例通过。逐记录导出按稳定 ID 分批读取当前版本的 200 字摘要；群组跨活动导出通过群组管理员权限检查。

未通过的门禁：`npm run build` 因正在运行的本机 API 进程占用 Prisma Windows 引擎 DLL，`prisma generate` 返回 EPERM；隔离目录生成的 Prisma Client、TypeScript 编译和测试均成功。未执行真实腾讯云 COS 凭证/私有桶联调、云端大文件上传、生产规模压测、前端页面联调。`npm audit --omit=dev` 因 npm 审计端点超时未得到有效安全报告；安装日志显示依赖树有 23 条漏洞，尚不能判断是否由本卡新增。M5-BE-05 的 FE/里程碑签收仍待完成。

已知性能边界：默认成员和逐记录导出按 50 行分批读取；显式按统计值排序的成员导出、日期与群组活动导出复用 M5-BE-05 的整范围聚合，在生产大群组规模下尚未验证内存和耗时。生产规模压测前不将本卡标记为完全验收。

需求差异：`error_message` 未落库，仅保留错误码以避免敏感信息泄露。前端配置页需按四类导出字段与权限组合收敛；真实云联调和生产规模验证仍待完成。
