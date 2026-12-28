# M2-FE-02～06 本机接口联调套件（2026-11-16）


前置：后端 `npm run start:dev`，Postgres/Redis 健康，`local:` 登录可用。

## 命令

```bash
cd wechat-miniprogram
npm run integrate:m2-fe-02          # 圈子管理
npm run integrate:m2-fe-03          # 活动
npm run integrate:m2-fe-04          # 邀请（URL Link soft）
npm run integrate:m2-fe-05          # 海报素材（真机相册 soft）
npm run integrate:m2-fe-06          # 模板
npm run integrate:m2-fe-02-to-06    # 顺序全跑
```

## 本次结果

| 脚本 | 结果 |
| --- | --- |
| FE-02 | 16/16 PASS |
| FE-03 | 17/17 PASS |
| FE-04 | 12/13 PASS（1 SOFT：URL Link 本机延期） |
| FE-05 | 6/7 PASS（1 SOFT：真机相册） |
| FE-06 | 16/16 PASS |
| 套件 | **5/5 scripts passed** |

SOFT 项不导致退出码失败，但不得据此宣称 M2-QA-01 或真机签收完成。
