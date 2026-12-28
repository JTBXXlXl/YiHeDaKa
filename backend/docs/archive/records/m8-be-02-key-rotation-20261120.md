# M8-BE-02 密钥轮换 Runbook（2026-11-20）


依据：任务卡「密钥轮换检查」缺口；敏感数据矩阵见 [m8-be-02-sensitive-data-20261119.md](m8-be-02-sensitive-data-20261119.md)。

当时状态（2026-11-20）：**Self Test（有条件）**。本机双钥解密 + 重加密工具已交付；不宣称 KMS/生产轮换 Accepted。

---

## 1. 范围

| 密钥 | 用途 | 轮换策略 |
| --- | --- | --- |
| `PHONE_ENCRYPTION_KEY` | AES-256-GCM 绑定/工单联系电话密文 | 新钥写入当前；旧钥放 `PHONE_ENCRYPTION_KEY_PREVIOUS`；跑重加密后清空 previous |
| `PHONE_HASH_PEPPER` | HMAC 唯一性 `phone_hash` | 可选同步轮换；previous 仅用于查重窗；重哈希后清空 |

密文格式不变：`v1.<iv>.<tag>.<data>`（密钥身份不写入密文）。

---

## 2. 运行时行为

- **加密**：只用当前 `PHONE_ENCRYPTION_KEY`。  
- **解密**（客服查看联系电话）：当前钥 → previous 钥依次尝试。  
- **绑定查重**：`phone_hash IN (currentPepper, previousPepper)` 候选。  
- 实现：`src/common/crypto/phone-crypto.ts`；绑定/反馈服务已接入。

---

## 3. 操作步骤（生产）

1. 备份 Postgres（M8-BE-05 口径）。  
2. 生成新钥：`openssl rand -base64 32`。  
3. 配置：
   - `PHONE_ENCRYPTION_KEY=<新>`
   - `PHONE_ENCRYPTION_KEY_PREVIOUS=<旧>`
   - （可选）`PHONE_HASH_PEPPER=<新>` + `PHONE_HASH_PEPPER_PREVIOUS=<旧>`
4. 滚动 API/Worker（先 worker 后 api 亦可；须同时看到 previous）。  
5. 低峰执行：

```bash
npm run phone:reencrypt:dry   # 统计
npm run phone:reencrypt       # 实写；证据 docs/m8-be-02-reencrypt-latest.json（无明文）
```

6. 抽检：绑定状态接口、客服工单解密、`integrate:m8-be-02`。  
7. 清空 `*_PREVIOUS` 并再次滚动。  
8. 记审计/变更单：时间、操作人、扫描/重写计数；**禁止**粘贴密钥或明文号码。

失败：保留 previous，勿清空；从快照恢复后复盘。

---

## 4. 验证

```bash
npx jest test/phone-crypto.spec.ts --runInBand
npm run integrate:m8-be-02
```

本机轮换窗自检（可选）：设置 previous=旧、current=新后对夹具密文解密；再 `phone:reencrypt`。

---

## 5. 非目标

- 云 KMS / 自动年度轮换调度  
历史实现说明：- `AUTH_TOKEN_PEPPER` / `SIGNIN_QR_SECRET` 轮换（另案；会影响会话与签到码）

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- 历史审计日志中的脱敏字段回写
