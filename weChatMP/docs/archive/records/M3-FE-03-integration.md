# M3-FE-03 位置采集联调与手工验收


当时状态（对应开发阶段）：待联调。已交付位置 UI：授权引导、地图选点、当前位置、可选拒绝/跳过、快照脱敏展示、精确权限下 `wx.openLocation` 入口。无写/读 API（等 M4-BE-01）；强制规则与隐私文案正式口径等 M3-PM-02。联调页：`pages/location-lab/index`。

## 依赖与风险

- 依赖契约：`backend/docs/location-contract.md`、`M3-BE-05` 领域策略（`normalizeLocation` / `presentLocation`）。
- **无对外位置 API**：快照仅留在组件本地；`change` 事件带 `pendingApi: true`，禁止假装已落库。
- M3-PM-02 未冻结：强制/可选默认、精度策略、保留期限与最终隐私文案仍为设计默认；联调页可切换「启用/强制」模拟。
- 微信侧：`app.json` 已声明 `permission.scope.userLocation` 与 `requiredPrivateInfos: getLocation, chooseLocation`；真机需在小程序后台配置隐私协议。
- 普通成员视图不得含 `address` / `latitude` / `longitude` / `accuracyMeters`；地图入口仅在精确视图出现。

## 当时实现与现行差异

- `services/locations.ts`：与 BE 对齐的规范化、脱敏、`locationReady`、坐标七位小数。
- `utils/location-auth.ts` / `utils/location-capture.ts`：用户点击后授权 → `chooseLocation` / `getLocation(gcj02)` → 规范化快照；精确权限下 `openLocation`。
- `components/location-picker`：启用时展示；强制无快照 `ready=false`；可选可跳过/拒绝仍 `ready=true`。
- 入口：已发布 CHECKIN 活动详情 →「打开位置联调」；或直接打开 `/pages/location-lab/index`。

## 手工测试（未执行）

- [ ] 可选活动：拒绝授权或点「暂不提供位置」后 ready=true，可继续其他内容。
- [ ] 强制活动：无快照时 ready=false；选点或当前位置成功后 ready=true。
- [ ] 地图选点与当前位置均写入来源 `CHOOSE_LOCATION` / `CURRENT_LOCATION`，坐标不超过七位小数。
- [ ] 切换查看角色为普通成员：只见名称/来源/时间，无地图按钮；本人/发起人可见坐标并可打开地图。
- [ ] 清除重选后可再次采集；取消选点不误标失败。
- [ ] 真机首次授权弹窗文案符合 `app.json`；去设置开启后可重试。

自动化：`npm run check` 覆盖规范化、脱敏、非法输入拒绝与就绪态。
