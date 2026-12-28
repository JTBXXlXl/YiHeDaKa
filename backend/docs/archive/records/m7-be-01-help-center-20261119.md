# M7-BE-01 帮助中心后端（2026-11-19）


依据：`docx/EasyHe-任务卡.md` M7-BE-01、`m7-pm-01-help-guide-decisions-20261119.md`、`m7-pm-02-feedback-platform-roles-decisions-20261119.md`。状态：**Integrated（本机有条件）**（2026-11-19 再领复跑，见 [m7-be-01-integration-20261119.md](m7-be-01-integration-20261119.md)）。M6-QA-01 尚未签收，M7-QA-01 待汇合。

## 实现

- 迁移 `20261119080000_m7_be_01_help_center` 新建 `help_categories`、`help_articles`、`onboarding_guide_states` 和可供 M7-BE-03 扩展的 `platform_user_roles`。本地 PostgreSQL 已应用，回滚脚本已提供。种子包含固定六分类、A1–A12 文章和五条 FAQ，全部已发布。
- 登录用户可调用 `GET /api/v1/help/categories`、`GET /api/v1/help/articles?categoryCode=&q=&page=&pageSize=`、`GET /api/v1/help/articles/:id`。分类和文章按状态过滤；隐藏分类下的文章即使已发布也不可枚举，详情统一 404。搜索匹配标题、正文及完整关键词，空搜索返回空列表；排序按分类、文章 `displayOrder` 和稳定码。
- 内容维护：`GET/PATCH /api/v1/help/manage/categories[/:id]`、`GET/POST/PATCH /api/v1/help/manage/articles[/:id]`。写权限和管理查询仅绑定微信用户 `PLATFORM_SUPER`，不沿用密码 `admin_accounts` 或圈主管理权限；状态包括草稿、发布、归档，首次发布或重新发布更新时间，修改写审计。
- `GET/PUT /api/v1/me/onboarding-guide` 存储首发 `guideVersion=1` 的 `COMPLETED`/`DISMISSED`，返回 `shouldShow`；拒绝客户端提交未发布版本。FE 可按 `currentGuideVersion` 判断升级后重展。

## 验证与后续

`test/help.integration.spec.ts` 3 例通过，覆盖 6 分类/17 文章、搜索、草稿与隐藏分类不可见、普通用户写入 403、平台超管发布及审计、引导状态；TypeScript 检查通过。2026-11-19 再领：migrate up to date + jest **3/3** + `integrate:m7-fe-01` **7/7**。平台角色授予/回收、跨运营 API RBAC 仍归 M7-BE-03；真机验收归 M7-QA-01。
