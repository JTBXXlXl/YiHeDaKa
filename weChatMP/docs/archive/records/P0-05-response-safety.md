# P0-05 异常响应与请求结束修复


状态：本机 mock 验证通过，待真实弱网与真机验收；未提交、未部署。

## 原始问题与事实核查

已核对本机会话历史 `rollout-2026-12-21T10-19-46-01a29665-d5bd-7d93-8e15-2081242c9eb7.jsonl` 第 1182 行的原始去重清单：

> P0-05：前端，异常响应导致请求不正确结束；V12。校验2xx响应是否为合法信封；处理null、字符串、空响应及解析异常；保证Promise必定resolve/reject。关联 X10、B14-FE04/15。

- 当前 `services/http.ts` 在 SDK `success` 回调内直接读取 `envelope.code`；`null`、缺失 header 或其他回调异常可能逃出异步回调，既不 resolve 也不 reject。同步调用 success 的测试桩会被 Promise executor 捕获，不能复现真正的异步悬挂。
- 原实现未校验成功信封是否有 data；异常结构可能被当成 undefined 成功返回。fail 回调也直接调用 `error.errMsg.includes`。
- 后端事实来源为 `src/common/http/api-response.interceptor.ts`、`api-exception.filter.ts` 和 `docs/api-contract.md`：JSON 成功信封为 `code=OK`、message、data、requestId；错误信封保留业务码、message、requestId、可选 details。
- Controller 静态检查未发现需要空 204 兼容的 JSON 入口；没有 return 的路由为书封面、签到素材、导出下载、本地文件、邀请素材等原始流响应，不走通用 JSON request。

## 改动与兼容边界

- 仅修改 `services/http.ts`，保留此前 P0-01 的会话版本、刷新合并及退出撤销逻辑。
- 响应按运行时未知数据校验，兼容直接 JSON 对象和可解析为对象的 JSON 字符串；空文本、HTML、截断 JSON、数组及其他非对象响应不视为信封。
- 2xx 成功码继续兼容 `OK`、数值 0、字符串 `0`；必须有非 undefined 的自有 data 字段。`null`、false、0、空字符串、空数组等合法业务值不被误判。
- 保留已有省略 message/requestId 的客户端兼容；提供 message 时须为字符串。requestId 只接受非空字符串、最长保留 80 字符，支持大小写不同的响应头；错误 details 原样传递，不写日志。
- 不合法的 2xx 信封、解析/访问异常及无结果的 complete 回调拒绝为前端本地错误码 `INVALID_RESPONSE`，提示“服务响应异常，请稍后重试”。该码不是新增后端业务码。
- 非 2xx 保留 HTTP 状态及可用业务码；网关 HTML、空体、异常 message 使用安全兜底，不把原响应体或异常堆栈展示/记录。401 仍执行既有刷新/失效处理，skipAuthRefresh 规则不变。
- success/fail/complete 共同受一次性结束标记保护；回调处理异常不会逃出，重复回调不再产生重复提示或后续 401 副作用。SDK 同步启动失败统一拒绝为 NETWORK_ERROR。
- 日志和 toast 为尽力执行，失败不阻断请求或改变成功结果。fail 回调缺失/非法 errMsg 也能正确结束。
- INVALID_RESPONSE 不视为会话失效，不清凭证、不自动重放写请求。P0-04 保留原操作键与请求快照，人工重试继续使用同键同参。

## 回归证据

- 新增 `tests/http-response-safety.spec.cjs`，使用异步时序：先创建请求，再从 Promise executor 外投递 SDK 回调。对异常回调既断言不向事件循环抛错，也以有界等待断言 resolve/reject，检查 caller finally 能清除 loading。
- 首批 73 条在修复前运行：24 通过、49 失败；修复后通过。之后补充 SDK 启动异常、请求日志失败、迟到 401 和 header/requestId 边界，共 77 条。
- 新增回归 77/77 通过；与 HTTP、P0-01 会话隔离、P0-04 未知结果重试组合回归，共 151/151 通过。
- `npm run typecheck`、`npm run test:compile`、触达文件 `git diff --check` 通过。前端仓库没有 lint 脚本，未声称执行 lint。
- 全量前端测试 403 条：396 通过、7 条历史失败，未全绿。历史失败涉及音频/书本文案、客服/反馈/帮助及提醒订阅断言，与 P0-04 全量基线的 7 条一致。
- 测试使用内存 wx/request/storage 桩，未调用真实 API、微信或对象存储，未读写业务数据库；未改后端代码、业务数据，未提交或部署。

## 剩余风险

- 真机、基础库版本、真实代理异常响应、弱网与后台切换仍需隔离环境验证；mock 结果不等于实际联调通过。
- 此处验证统一信封，不为各业务 data 做完整 schema 校验；显式 data=null 在传输层合法，业务是否允许仍由服务/页面契约决定。
- 依赖 SDK 既有 timeout 触发回调；未新增独立于 SDK 的看门狗。若 SDK 完全不触发 success/fail/complete，仍需单独验证和处理基础库层故障。
- 服务端可能已执行写操作，只是响应不合法；不能因 INVALID_RESPONSE 自动换键重做，也不能据此判定业务未成功。
