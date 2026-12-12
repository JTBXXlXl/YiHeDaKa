# 生产域名部署：`https://yhdk.yihetiancheng.top/api/v1`

小程序正式版已指向该基址（`wechat-miniprogram/config/env.ts` → `production.apiBaseUrl`）。本目录只配置**服务端**入口。

## 架构

```text
微信小程序 / 运维 curl
        │ HTTPS
        ▼
yhdk.yihetiancheng.top (Nginx TLS)
        │ HTTP 127.0.0.1:3000
        ▼
Docker Compose api（Nest `/api/v1`）+ worker + postgres + redis
```

## 服务器步骤

1. **DNS**  
   `yhdk.yihetiancheng.top` A 记录指向服务器公网 IP（当前解析见运维核对）。

2. **只把 API 绑本机**（推荐）  
   在服务器 `.env`：
   ```bash
   NODE_ENV=production
   PUBLIC_API_BASE_URL=https://yhdk.yihetiancheng.top/api/v1
   API_PUBLISH=127.0.0.1:3000
   API_CORS_ORIGINS=
   # 另配 DATABASE_URL / Redis / 微信 / pepper / PHONE_* 等，见 .env.example
   ```

3. **起栈**
   ```bash
   docker compose build api worker migrate
   docker compose --profile deploy run --rm migrate
   docker compose up -d postgres redis worker api
   curl -sS http://127.0.0.1:3000/api/v1/health/live
   curl -sS http://127.0.0.1:3000/api/v1/health/ready
   ```

4. **Nginx**  
   安装证书后启用 [`nginx-yhdk.yihetiancheng.top.conf`](nginx-yhdk.yihetiancheng.top.conf)，`nginx -t && systemctl reload nginx`。

5. **公网烟测**
   ```bash
   curl -sS https://yhdk.yihetiancheng.top/api/v1/health/live
   curl -sS https://yhdk.yihetiancheng.top/api/v1/health/ready
   ```
   期望 HTTP 200、`code=OK`；若 **504**，几乎总是上游 `127.0.0.1:3000` 未监听或 compose 未把 API 发布到本机。

6. **微信公众平台**（小程序后台 → 开发 → 开发管理 → 开发设置 → 服务器域名）  
   - request 合法域名：`https://yhdk.yihetiancheng.top`  
   - socket 合法域名：`wss://yhdk.yihetiancheng.top`  
   - uploadFile / downloadFile：同上  

   勿带路径 `/api/v1`。

## 注意

- 反代 **不要** 改写掉 `/api` 前缀。  
- 本地 `COS_MODE=local` 时附件 URL 多为相对路径 `/api/v1/...`，由小程序用 `apiBaseUrl` 拼 origin；公网必须 HTTPS。  
- 密钥只进服务器环境 / 密钥系统，**不要**写入本仓库或镜像层。  
- 更完整的发布与告警见 [docs/m8-be-06-ops-runbook-20261120.md](../docs/m8-be-06-ops-runbook-20261120.md)。
