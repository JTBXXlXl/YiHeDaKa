# OSS-BE-02 签名下载 400 修复


日期：2026-11-23。状态：Review（有条件），本机技术验证完成，服务器尚未部署修复，待实际图片/下载回归，非 Accepted。

## 复现与根因

用户在 Ubuntu 服务器对文件 `f2860e06-839f-44e4-b1af-483da90a102c` 提供真实结果：GetBucketAcl、AssumeRole、文件 bucket、HEAD 大小/MIME/ETag、GetObjectPrefix 全部 PASS；带 response 覆盖参数的普通 GET / Range GET / V4 GET 均 400 `InvalidRequest` / `0017-00000902`；无覆盖参数的签名 GET 返回 206 且 MIME 匹配。

阿里云[错误码说明](https://help.aliyun.com/zh/oss/user-guide/0017-00000902)明确：GET 请求不支持 `response-content-type`，应移除。此问题源于本轮初始 OSS 适配生成下载 URL 时添加了该参数，不是权限缺失、上传失败或 V1/V4 版本问题。另一文件 `45ec7d20-f40a-452b-aad8-17948f026529` 为 NoSuchKey / 404，是独立缺对象问题，需重新上传/绑定，不能由此修复恢复。

## 修改

- `src/modules/file/oss.storage.ts`：不再覆盖下载 Content-Type；使用对象上传时保存、业务访问前校验的 MIME。保留 content-disposition 的 inline/attachment 区分、HTTPS、短期签名和既有对象鉴权。
- `src/modules/file/storage.gateway.ts`：内部调用适配，外部方法签名和 API 信封不变，local/COS 路径不变。
- 实际 SDK URL 回归暴露 SDK 秒级时钟使用四舍五入，原 TTL 参数偶尔使 Expires 超过约定上限 1 秒；按绝对截止时间计算秒数，接近到期时拒绝签发，不延长授权。
- `scripts/oss-access-diagnose.cjs`：普通/Range/V4 下载诊断同步移除该参数，保留无覆盖参数对照。无需继续执行含旧参数的故障请求。
- 无依赖/schema/Prisma 迁移/小程序代码变更。回退代码会恢复已确认的 400 故障，优先前向修复；未修改实际云对象或数据库。

## 验证

新增真实 SDK 签名 URL 回归先 FAIL：旧 URL 含 `response-content-type`。移除后测试又捕获 1 秒 TTL 舍入问题，修正绝对截止时间后最终 PASS。没有删除/跳过有效用例。

- `npx jest test/oss.storage.spec.ts test/storage.gateway.spec.ts test/environment.spec.ts test/redaction.spec.ts --runInBand`：PASS，4 套 / 35 项。
- `node --test scripts/oss-access-diagnose.test.cjs`：PASS，诊断模拟场景与秘密不输出回归。
- 触达 TypeScript ESLint / Prettier：PASS；`npx tsc -p tsconfig.build.json`：PASS。
- `npm run build`：PASS；Prisma generate 和编译成功（存在 Prisma 配置弃用提示）。
- 人工自查：未开放匿名桶；未修改鉴权/日志脱敏；未把原始 SDK/XML 体或签名 URL 写日志；MIME 来自对象真实元数据及原校验，未通过移除校验掩盖错误。安全扫描未配置，不宣称 SAST PASS。

以上为本机及用户提供的修复前云证据；修复后真实下载尚未验证。

## Ubuntu 更新与验收

将两个 src 文件覆盖服务器同路径，另可更新诊断脚本。在 `/home/ubuntu/easyhe-backend`：

```bash
npm run build
# 上一步成功后再执行：
pm2 restart easyhe-api --update-env
pm2 restart easyhe-worker --update-env
```

重新进入小程序页面申请新链接；第一张已存在的图片不必重传。若更新诊断脚本，可再次运行同 fileId，期待 SignedGet / SignedGetRange 通过。不要手工修改已签名旧链接；参数变化必须重新签名。

此卡不需要清库、重新授权或迁移对象；先前用户授权的数据库重置脚本仍仅为准备产物，未由本会话连接服务器执行。
