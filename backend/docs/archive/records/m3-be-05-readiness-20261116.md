# M3-BE-05 准备状态（2026-11-16）


当时状态（2026-11-16）：待联调。用户确认按设计方案默认位置可见性推进；正式 M3-PM-02 文档仍缺少强制/可选规则、精度、保留期限和隐私文案。M2-BE-03 已有活动和成员，但 `submission_versions` 尚未建立，不能安全实现位置与提交版本的原子绑定。

已交付：位置快照纯领域策略与脱敏返回策略、单元测试；`submission_locations` 独立迁移、约束、唯一键、写入门禁和回滚脚本；前端与 M4-BE-01 交接契约。没有对外发布位置写/读 API，也没有宣称真实位置保存可用。

待完成：M3-PM-02 正式决定；M4-BE-01 建立提交版本表、外键与同事务写入、对象级鉴权查询、按记录删除和注销清除；真机位置权限与地图入口联调。

验证：`npx prisma validate`、主库 `npx prisma migrate deploy`、`npm run format:check`、`npm run lint`、`npm run build` 均通过；`npm test -- --forceExit` 为 31 套件/111 用例通过。隔离空库部署 18 次迁移、M3-BE-05 down/redeploy 和数据库写入门禁断言均通过，隔离库已删除。实际位置 API/E2E、删除恢复和真机授权未执行，因为提交版本及正式产品规则仍缺失。

M4-BE-01 接续：`submission_versions` 已通过 `checkin_submission_versions` 落地，位置写入门禁已替换为外键，位置由打卡事务绑定，读接口已启用；原“无写/读 API”描述仅适用于 M3-BE-05 交付当时。正式 PM 冻结和真机联调仍待完成。
