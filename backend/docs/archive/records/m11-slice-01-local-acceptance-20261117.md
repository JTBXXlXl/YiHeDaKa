# M11-SLICE-01 圈主查看成员图文打卡：本地验收（2026-11-17）


当时状态（2026-11-17）：**本机联调通过**（`npm run integrate:m11-slice-01` → 7/7）。已实现 OWNER/ADMIN 查看成员本群打卡列表与详情（图文）；不返回 AUDIO 元数据与播放能力。无新增迁移、Outbox 或环境变量。

## 交付

- `group-member-checkin.service.ts` / controller / DTO
- 契约：[group-member-checkin-contract.md](../snapshots/group-member-checkin-contract.md)
- FE：`pages/member-checkins`、`pages/member-checkin-detail`；群详情成员行入口

## 未覆盖

- 真机 UAT、`M11-PM-01` 正式签收、音频 access/审计（`M11-BE-02`）
- `M11-QA-01` 里程碑签收

## 建议联调

```bash
# wechat-miniprogram
npm run integrate:m11-slice-01
```
