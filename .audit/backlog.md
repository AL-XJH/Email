# LanQin Email 深度审计 backlog

目标：不是 grep 式「看起来没问题」，每轮必须落到用户可见流程 + 可复现证据（测试、API 调用、数据库前后对比）。
一轮只做一个模块，改完过门禁、发一个补丁版本、写证据，再进下一轮。

## 轮转模块

1. 外部邮箱：账号增删改、OAuth、文件夹快照、隐藏/排序、同步游标
2. 外部邮箱：移动/删除/垃圾邮件/回收站/归档的前后端一致性（重点：菜单动作与 handler 分支一一对应）
3. 邮件列表：分页、筛选、搜索、线程、未读计数、空状态
4. 标签/星标/批量操作
5. 写信/回复/转发/草稿/附件/发送队列
6. 设置页：邮箱管理、文件夹、规则、白名单、签名
7. 认证/会话/权限/CSRF/限流
8. 移动端/响应式/键盘/右键菜单/拖拽
9. 同步引擎：UIDVALIDITY、墓碑、去重、孤儿映射、last_uid
10. 性能：N+1、索引、慢查询、轮询与缓存

## 已知疑点（优先验证）

- [x] 登录密码错误后 Turnstile token 已被后端消费，但前端 widget 仍显示「验证成功」且不重置，下一次提交必带失效 token 被人机验证拒绝 → `.207` 登录失败时清 token 并递增 `turnstileResetKey` 强制换 widget；浏览器实测第一次「邮箱或密码错误」后 token 清空并重新出 token，第二次提交仍返回「邮箱或密码错误」而不是「请先完成人机验证」。

- [x] 外部回收站里再删一次：镜像名（「外部 · Gmail · 已删除邮件」）不是字面量 Trash，单封/批量/清空路径落到「移入」分支，接口 200 但空操作 → `.161` `isTrashFolderName`。
- [x] 「所有邮件」仍显示镜像回收站/垃圾邮件里的信 → `.162` 读 folder_states 按镜像名排除；生产实测 Gmail 3 封、QQ 2 封会从列表消失。
- [x] 归档动作 `message.folder === "Archive"` 精确判断，外部「存档」镜像不显示「取消归档」→ `.163` `isArchiveFolder`；紧凑阅读器/详情按钮补 externalAccountId。
- [x] 垃圾邮件/回收站里的批量操作栏仍是「移入」语义，没有「移出」→ `.164` 后端 bulk untrash/notspam + 前端按当前文件夹切换文案。
- [x] 批量删除时同 Message-ID 的副本（twins）不再处理 → `.165` 批量快路径共用 applyMessageDeleteTwins。
- [x] 删除外部账号先清数据后校验归属（越权可清他人映射/游标）→ `.166` 先 externalIMAPAccountForUser，SQL 再加 owner 条件。
- [ ] 同步去重复用已有本地行时，若该行不在镜像文件夹，外部列表看不到（QQ 已删除案例）。根因是「一封邮件一份本地副本 + 按 folder_id 过滤」。需按远端文件夹建模（membership 表）或同步时按远端最新位置移动本地行；Gmail All Mail/labels 要保留多视图。属设计级改动，未动。
- [ ] 「移出回收站」一律还原到收件箱，未记录原文件夹。需要新增 original_folder 列/表并覆盖外部映射；未动。
- [ ] 外部列表按 folder_id 过滤 vs 按映射过滤：与上面同根，当前选择是 folder_id（.147），删除/移动后一致，但跨文件夹去重会漏视图。
- [ ] 远端移动成功但本地 moveMessageMaildir 失败时的补偿/回滚：maildir 内部已有 rename 回滚（maildir_write.go），远端没有反向 MOVE；失败时接口报错但远端已动。属灾备级，未改。
- [ ] 文件夹快照 TTL（30min）内重命名/删除远端文件夹：列表可能展示旧名；下一轮同步会更新 states，但旧镜像文件夹不会被清理。未验证影响面。
- [ ] 外部账号搜索只搜本地已导入部分：本地存储模式的既定行为，不是缺陷；远端模式仍走服务器 SEARCH。
- [ ] 未读计数：外部远端 unreadCount 与本地镜像 is_read。生产 Gmail 全邮件 67=67；All Mail 总数 71 vs 列表 72（一封本地行在 INBOX），unread 无差异；量级小，未改。
- [x] OAuth refresh token 过期后的重授权提示（外部 IMAP OAuth）→ `.167`：账号卡「重新授权」原地换 token；`invalid_grant` 标记 `last_status=reauth` 并停止 5 分钟重试；编辑 OAuth 账号改用户名/密码被 400 拒绝。
- [x] 会话 Cookie 属性、CSRF、登录限流——`.168`：同站子域 CSRF 请求按 Origin/Sec-Fetch-Site 拒绝；重复同名 Cookie 直接 401；停用用户回收会话与 API token；后台外部同步跳过停用用户与 reauth 账号。`.169` 自助改密解除 Linux.do 绑定；`.170` 开启 2FA 撤销其它会话。
- [ ] 移动端右键/长按菜单可用性——模块 8。
- [ ] `清空回收站` 只清系统 Trash，不含外部镜像回收站（设置 → 清理当前邮箱）。是否要连带远端 expunge 需产品决定，未动。

## 硬约束

- **2026-11-29 起：修复只在 DE-Bero 构建/测试，commit + push GitHub；禁止向搬瓦工推镜像、改 `/opt/lanqin-email`、部署/重启生产。** BWG 生产正在用，流量贵；`bwg-run.sh` 仅限用户明确要求的只读排障。
- 不碰用户真实邮件做破坏性实验；需要写操作时用测试实例或只写回归测试。
- 发布前 `go vet` + 全量 `go test` + `pnpm run check`；不再要求 BWG 部署/digest。
- 历史部署流程（`.env.bak-before-<ver>`、`/data/lanqin.db.before-<ver>`、digest）保留在 skill 里，仅在用户明确要求恢复部署时使用。

## 2026-11-28 本轮进展（.161–.166）

- 生产从 `.160` 连发到 `.166`，每版均 `healthy` + readyz 四项 ready + webmail 200。
- 回归证据：Go 定向用例见各版本提交信息；全量 `go test ./...` 在 VM 上 93–98s 全绿（日志 `/tmp/go-test-{1,2,3}.log`）；前端 `pnpm run check` 通过（node:26-bookworm-slim + pnpm@12.23.0）。
- 生产前端核验：`.163` 的 mail chunk `mail-Cuc4iyye.js` 含 `["archive","archives","归档","存档","已归档"]`；`.164` 的 mail chunk `mail-Cx4qGDqk.js` 与本地构建 hash 一致。
- `.162` 生产数据：Gmail 镜像回收站 2 封 + 镜像垃圾邮件 1 封、QQ 镜像回收站 2 封，这些行现在不会出现在「所有邮件」。
- `.166` 的越权路径当前无证据表明被利用；生产三个外部账号数据完整，未做修复前的事后审计。

### 版本 / digest

- .161 `sha256:cb47bfc4faf56c6c4107f14cdc595796e62840f31176b2df729d719258e8ac11`（commit ebb7eed）
- .162 `sha256:5a4cad26b63a0d21d02e0cac2cffc77cd7ac2f8d3e1c3aaa4186cf58f185f2eb`（0697c56）
- .163 `sha256:528d53f4650e8a75241db07ac215620f7bf8845a7f06a2cbcb09625d98d056fd`（4f00c65）
- .164 `sha256:1105617ef3afe0b206f0b67b2f6375221dd4cde1553b8b1bee9a43dc30425662`（1e6c7f4）
- .165 `sha256:f8387c2d99e7ddc8a02c319244c8ad89512d8328696c72f20da06cb97afe3a75`（586b56b）
- .166 `sha256:6ba2786e9ee8279777b7cc78b017d6aee3052e4f546b7c5bad9df32de02611fa`（d9786b0）

### 下次 resume

1. 模块 1：外部账号 OAuth 过期/重授权提示（先读 references/external-imap-oauth.md），以及账号更新切换 host 时的清理边界。
2. 模块 7：认证/会话/权限（会话 Cookie、CSRF、登录限流、2FA setup/enable reauth）——按 references/repo-audit-playbook.md 的硬不变量逐条对照。
3. 模块 9：跨文件夹去重的 membership 建模（上面第一条设计级疑点），需先给方案再动手。

## 2026-11-28 本轮进展（.167–.170，模块 1 收尾 + 模块 7）

- 生产从 `.166` 连发到 `.170`，每版均 `healthy` + readyz 四项 ready + webmail 200；回滚点 `.env.bak-before-{167,168,169,170}` 与 `/data/lanqin.db.before-{167,168,169,170}`。
- 全量 `go test ./...` 每版都跑，`-parallel 2` 下 94–103s 全绿；`.167` 的前端改动跑过 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过。`.168–.170` 无前端改动。
- **测试机内存坑**：8 GiB VM 上不带 `-parallel` 跑全量把宿主机 11 GiB OOM，qemu 被内核杀掉（`virsh list` 变 shut off，SSH `No route to host`）。以后全量测试用 `go test -parallel 2 ./...`，并先 `virsh list --all`；VM 关了 `virsh start Denbian`。

### .167 外部 OAuth 原地重新授权（commit ceeb53e，digest `sha256:02fb61a138cbcf73fd5c848e22c784706b6ace5c8e6c0550cbc1809d973fcd8f`）

- 根因：refresh token 过期/被撤销（`invalid_grant`）后只有「删账号再新建」一条路；删账号会清本地邮件，新建会插第二条账号并重复导入。编辑 OAuth 账号还能改用户名，旧 token 配新用户名永久登不上，填的密码被静默忽略。
- 修：start 接受 `accountId`，state 带账号并只认库里的邮箱/存储模式；callback 走原地 UPDATE token，用户名必须仍能 XOAUTH2 登录（防止授权到另一个邮箱把两箱邮件混进同一条映射）；新建账号按 user+provider+email 查重返回 409；refresh `invalid_grant` 标记 `last_status=reauth`、写「OAuth 授权已失效，请重新授权」，worker 跳过 reauth；编辑 OAuth 账号改 host/port/tls/username 或填密码返回 400。前端账号卡新增「重新授权」按钮，状态词表加 `reauth=需要重新授权`，编辑弹窗锁住 OAuth 连接字段。
- 证据：`TestExternalIMAPOAuthStateCarriesAccountID`、`TestExternalIMAPOAuthReauthorizationUpdatesTokensInPlace`、`TestExternalIMAPOAuthDuplicateAccountDetection`、`TestExternalIMAPInvalidGrantMarksAccountNeedsReauth`、`TestExternalIMAPOAuthErrorNeedsReauthClassification`、`TestExternalIMAPAccountUpdateRejectsOAuthCredentialChange`、`TestExternalIMAPOAuthStartReauthorizationUsesStoredAccount`。
- 生产实测（临时会话，已清理）：Gmail 账号 `POST /api/me/external-imap-oauth/gmail/start {"accountId":...}` → 200 且 URL 为 `https://accounts.google.com/o/oauth2/v2/auth?...`；不存在的 accountId → 404。生产前端 `profile-BTfUYOEA.js` 含「重新授权」。

### .168 CSRF / 会话 / 停用账号（commit 95721c9，digest `sha256:25de3f7927fff86e6b902c1fd675e49fcd23203ab2138cee0f5ef29affffb071`）

- 根因：全仓无 CSRF token，`SameSite=Lax` 不隔离子域（`www.alxjh.cn` 与 `mail.alxjh.cn` 同站），任意子域 XSS 可带 Cookie 发 JSON POST；`r.Cookie` 取第一条同名 Cookie，父域可种 Domain Cookie 做会话固定；管理员停用用户只改 `users.disabled`，旧会话与 90 天 token 在重新启用后复活；外部同步 worker 不 join users，停用用户的第三方邮箱仍被每 5 分钟访问。
- 修：非安全方法校验 `Sec-Fetch-Site` 必须是 `same-origin`/`none`、`Origin` 必须命中 `PublicBaseURL`（无这两个头的 curl/API token 保持可用）；`authenticateRequest` 遇到同名 session cookie 多于一条直接 401；停用用户同事务撤 sessions/login_challenges 并禁用 api_tokens；`dueExternalIMAPAccountIDs` join users 且排除 `last_status=reauth`。
- 证据：`TestCrossSiteRequestGuardRejectsSiblingSubdomain`、`TestDuplicateSessionCookieRejected`、`TestDisablingUserRevokesSessionsAndTokens`、`TestDueExternalIMAPAccountsSkipsDisabledUsersAndReauth`。
- 生产实测：`POST /api/auth/login` 带 `Origin: https://www.alxjh.cn` → 403 `cross-site request rejected`；同源 Origin → 401（进入登录逻辑）；临时会话 `GET /api/me` 200、同源 POST 400（参数校验）、坏 Origin POST 403；三个外部账号仍 `ok`。

### .169 自助改密解除 Linux.do 绑定（commit b823929，digest `sha256:05a7c7905f4d6e559c21b7cf6e8d4de7c24966c9bef17a56f5d2cdc3bd0a9f47`）

- 生产只读核对：`linuxDoSSOEnabled=true`，`oauth_identities` 有 1 条，故不是理论风险。以前自助改密只撤 sessions/login_challenges/api_tokens，攻击者事先绑定的 Linux.do 身份可在改密后直接登回。
- 修：与管理员重置一致，改密事务内删该用户 `oauth_identities` 与 `oauth_login_states`；当前会话保留。
- 证据：`TestSelfPasswordChangeRevokesLinkedSSO`。**行为变化**：下次本人改密会解除现有 Linux.do 绑定，需要重新绑定一次。

### .170 开启 2FA 撤销其它会话（commit dc8e89b，digest `sha256:3ac39247074ff7ca86568c39510c538e4ecd0293b9cd55277b6d5a26823dc778`）

- 根因：启用 2FA 只改 `users.two_factor_enabled`，启用前已存在的被盗会话继续有效，2FA 只挡新登录。
- 修：事务内开启 2FA 后 `revokeUserSessionsTx` 保留当前会话、删除其它会话与 login_challenges。
- 证据：`TestEnablingTwoFactorRevokesOtherSessions`（第二个客户端启用后 401，当前客户端 200）。

### 仍未做 / 下一轮 resume（.167–.170 时点）

1. 模块 7 剩余：API token 创建仍不要求当前密码（被盗会话可铸 90 天全权 token，且 token 绕过 2FA）；补需 UI 密码字段。会话 Cookie 未改 `__Host-` 前缀（重复 Cookie 已挡固定，只能造成 DoS 不能接管）。登录/注册 `decodeJSON` 仍 64MB 上限；注册接口无限速（生产 `openRegistration=false`、Turnstile=true、仅邀请，风险低）。
2. 模块 1 剩余：新建 OAuth 账号时用户填 A、授权 B 仍会回退到 B 建号（重复同邮箱已挡，但不同邮箱会静默建第二个；是否改为强一致需产品决定）。`external_imap_sync_runs` 无裁剪，正常账号 288 行/天；可加 30 天保留。
3. 模块 9/设计级：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿，均未动。

## 2026-11-28 本轮进展（.171–.172，模块 7 收尾 + 模块 1 存储增长）

- 生产从 `.170` 连发到 `.172`，每版均 `healthy` + readyz 四项 ready + webmail 200；回滚点 `.env.bak-before-{171,172}` 与 `/data/lanqin.db.before-{171,172}`。
- 全量 `go test -parallel 2 ./...` 在 VM 上 rc=0（日志 `/tmp/go-test-171.log`、`/tmp/go-test-172.log`）；`.171` 的前端改动跑过 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过，产物 `profile-CKi4b7xN.js` 与生产容器内文件同名。
- **宿主机 OOM 复现**：VM 跑全量 go test 的同时在 Bero 宿主跑前端 docker check，11 GiB 宿主把 qemu 杀了（`dmesg` `Out of memory: Killed process ... qemu-system-x86 anon-rss:6094636kB`，`virsh list` 变 shut off）。以后「VM 跑测试」与「宿主跑前端 check/构建」不能并行，串行执行。

### .171 API Token 签发再认证 + 认证端点请求体上限（commit 52a0e00，digest `sha256:a7ceeee213c9a834d7e8cdf374fbfecf39d9f6c85945b582b67061afab5780ca`）

- 根因：`POST /api/me/api-tokens` 只认会话，`currentPassword` 不存在。被盗会话（同站子域 XSS、未锁屏浏览器）可以铸一个默认 90 天、可含 `*` 全权的 token，它绕过 2FA、且在用户改密前一直有效——比会话本身更长寿。
- 修：签发前 `beginReauth` + `verifyCurrentPassword`（与改密/2FA 共用限速与失败计数清理）；前端创建表单加「当前密码」必填字段。
- 顺带收窄请求体：登录/注册/改密/2FA/token 端点由 64 MB 通用上限改为 `maxAuthRequestBodyBytes = 16 KB`（`decodeAuthJSON`），匿名请求不能再用超大 body 打内存。
- 证据：`TestAPITokenCreationRequiresCurrentPassword`（无密码/错密码均 401 且 `api_tokens` 行数不变；正确密码 201；连续错 5 次后 429）、`TestAuthEndpointsRejectOversizedBody`（20 KB 登录 body → 400，正常错口令仍 401）。测试助手 `createTestAPITokenWithScopes` 已带密码候选（ChangeMe123! / Password123!），5 处直接调用点同步补 `currentPassword`。
- 生产实测（临时会话，已删除）：无 `currentPassword` → 401 `当前密码错误`、`api_tokens` 新增 0 行；错口令 → 401；20 KB 登录 body → 400 `http: request body too large`。**未验证**：用真实口令从网页成功创建一次 token（不想在生产留 token 行）；该路径由 `TestAPITokenCreationRequiresCurrentPassword` 的 201 断言覆盖。

### .172 清理外部同步历史（digest `sha256:ff180848ea09639f468baa590d7d3c7bf564ed63dbd3226ac4f73cded92dc6fb`）

- 根因：`external_imap_sync_runs` 每个账号每文件夹每轮同步插一行，唯一读路径 `LIMIT 20`；生产实测 303 行 / 10.3 小时 ≈ 706 行/天（原估 288/天偏低），一年 25 万行且永不删除。
- 修：`cleanupExpiredRows` 加 `externalIMAPSyncRunRetention = 30 天` 的 `DELETE`，与 sessions/login_challenges/send_queue 同一轮（每小时）。
- 证据：`TestExternalIMAPSyncRunsArePruned`（保留期外删、1 小时前保留）。生产 `.172` 上线后表 306 行，尚无 30 天前的行，故本轮没有实际删行。

### 仍未做 / 下一轮 resume

1. 模块 7 剩余：会话 Cookie 未改 `__Host-` 前缀（重复 Cookie 已挡固定，只剩 DoS）；`external_imap_sync_runs` 之外的备份/审计表未见无界增长。
2. 模块 1 剩余：新建 OAuth 账号时用户填 A、授权 B 仍会回退到 B 建号（不同邮箱会静默建第二个账号），是否强一致需产品决定。
3. 模块 3/5/6/8（邮件列表、写信/队列、设置页、移动端菜单）本轮未动。
4. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿，均未动。

### .173 部分成功的同步写明失败封数（commit c7f84ab，digest `sha256:ca14db95fe52bd0433c92cbaff5747326be90597c02721beac36a0eb1d2cdb90`）

- 现场证据：生产 `external_imap_sync_runs` 里 QQ 在 17:29–18:05 CST 连续 9 轮 `partial`、每轮 `failed=2`、`error` 为空，Gmail 09:02Z 一轮 `partial failed=1` 同样为空。这些行早于 `.153`（诊断文案是 a920406 才加的），但手工「同步此文件夹」走的 `syncExternalIMAPAccountFolder` 到今天仍会在「单封失败、文件夹整体没报错」时把 `nil` 写进 `run.error`：界面只显示「部分成功」，没有任何线索。
- 修：新增 `externalIMAPRunFailureReason(status, failed, err)`，`partial` 且 `failed>0` 时固定给出「N 封邮件导入失败，详见日志」；文件夹级错误优先原样透出。
- 证据：`TestExternalIMAPRunFailureReasonForPartialFolderSync`（5 个分支：partial+失败、partial 无失败、ok、folder error、folder error 优先）。生产容器内 `grep -ac 封邮件导入失败 /usr/local/bin/lanqin-api` = 1，证明新代码在跑的二进制里（同命令查 `尝试次数过多` 也命中，顺带坐实 `.171`）。
- **未验证**：没有在真实账号上人为制造「单封导入失败」去看 UI 文案（那需要构造坏信或改远端）；该分支只有单测覆盖。

### 本轮观察（未改）

- `partial` 期间的失败邮件不会重试：`syncExternalIMAPFolder` 对单封取信/解析/入库失败一律 `lastUID = item.UID` 前进（不能一封坏信卡死整个文件夹），所以那几封会永久留在远端、本地看不到；`.153` 修好 QQ 头部解析后 QQ 已恢复 `ok`，但 17:29–18:05 期间最多十几封可能漏收，无远端比对手段就此作罢（不拿真实账号做 destructive 验证）。
- QQ 20:29 CST 一轮整账号 `failed`（`use of closed network connection`），下一轮自动恢复 `ok`；属瞬时连接断开，未处理。

## 2026-11-29 本轮进展（.174–.177，模块 3/5/6 子代理审计后修复）

- 生产从 `.173` 连发到 `.177`，每版均 `healthy` + readyz 四项 ready + web 200；回滚点 `.env.bak-before-{174..177}` 与 `/data/lanqin.db.before-{174..177}`。
- 全量门禁：`.174` 后端 `go vet` + 全量 `go test -parallel 2 ./...` 全绿 + 前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化本次 1 个前端文件）；`.175`/`.176` 只有 Go 改动，每版发布前都重跑全量 Go 测试；`.177` 后端全量 + 前端 `check` 全绿。
- 子代理只读审计了模块 3（邮件列表）、5（写信/草稿/队列）、6（设置页），结论由主线程按 file:line 复核，生产数据用只读 SQL 交叉验证。

### .174 Reply-To 显示名导致回复收件人被丢弃（commit 743d2d5，digest `sha256:34bc674eb5e90993c40b00329a95cb0f064e46aab55b76b062e1251beed7a6f7`）

- 根因：`messages.reply_to` 存原始头部；`openReply/openReplyAll` 直接把整串塞进 To，后端 `dedupeEmails` 先 `normalizeEmail` 再校验，`"Support" <support@x>` 变成非法地址被丢。生产只读统计：`reply_to LIKE '%<%'` 有 **67/196 封**，即回复这些邮件会 400「at least one recipient is required」，全部回复则静默漏掉主收件人。
- 修：前端 `extractAddress()` 取尖括号内地址；后端 `recipientAddress()` 先用 `net/mail.ParseAddress` 解析显示名再 `normalizeEmail`，同时覆盖手工粘贴 `张三 <a@b>`。
- 证据：`TestDedupeEmailsAcceptsDisplayNameRecipients`、`TestSendAcceptsDisplayNameRecipient`（201 且 Sent 副本 `to_addrs=[support@example.test]`）。生产容器内 `grep -ac recipientAddress /usr/local/bin/lanqin-api` = 3。

### .175 外部邮件到达时间带 +08:00 导致翻页跳过邮件（commit dfd1d46，digest `sha256:05d2caba4a97053a12840a239d6e23f2626cca017ab0bcb78624ed7240a634bc`）

- 根因：外部 IMAP `INTERNALDATE` 保留原时区，旧代码原样写 `received_at`；分页游标与 after/before 都是字符串比较，`+08:00` 行排序错位且第二页会跳过一段时间。生产只读：15 行非 UTC。
- 修：`external_imap.go` 写库前 `.UTC()`；`insertMessageWithDB` 统一 `SentAt/ReceivedAt.UTC()`；启动迁移 `migrateMessageReceivedAtUTC`（marker `system_settings.messageReceivedAtUTC=v1`）重写存量行。
- 证据：`TestInsertMessageStoresReceivedAtUTC`、`TestMailMessageListPaginatesAfterLegacyOffsetMigration`（35 封 +08 行，迁移后第一页 30、第二页 5）。生产 `.175` 启动后 `received_at NOT LIKE '%Z'` = **0**，marker 已写。
- 未验证：生产没有构造人为翻页；翻页路径由上面测试与既有 cursor 测试覆盖。

### .176 publicBaseUrl 带尾斜杠会把全站写请求锁死（commit 26ba5ac，digest `sha256:76ea6092d26d39940eda07fd8877b1f8c4deee35e1c4a546863872fe6f5944c5`）

- 根因：设置只做 `url.Parse`，保存 `https://host/` 后 CSRF 守卫用原始字符串与浏览器 Origin（永远无尾斜杠）全等比较，之后登录/发信/保存设置全部 403。
- 修：保存时归一化为 `scheme://host` 并拒绝 path/query/fragment；`allowedCORSOrigin` 增加按 scheme+host 的兼容比较（老配置也不会被锁）。
- 证据：`TestSettingsNormalizesPublicBaseURL`、`TestCrossSiteGuardAcceptsPublicBaseURLWithTrailingSlash`。生产 `.176`：同源 Origin 登录 → 401（进入登录逻辑），`https://www.alxjh.cn` → 403。

### .177 回复不写 In-Reply-To/References，会话必然断裂（commit bc98f03，digest `sha256:1130b0ecb1a70af830c17584add002b45b8cea0b368873df39eda482dfe9b1da`）

- 根因：出站 MIME 只有 Message-ID，没有 In-Reply-To/References；`resolveThreadID` 拿不到引用就按自身 Message-ID 起新会话，本地列表和收件端都不并入原线程。100% 的回复必现。
- 修：`mailComposeInput/mailDraftInput/scheduledSendPayload` 增加 `inReplyTo/references`；`BuildMIME` 写两个头；`storedMessage` 带上并持久化到新列 `messages.in_reply_to/msg_references`（启动迁移补列，列名避开 SQL 关键字）；草稿保存/更新与定时发送全链路透传；前端 `openReply/openReplyAll` 传原 Message-ID 与 References，`openDraft` 恢复线索。
- 证据：`TestReplySendCarriesInReplyToAndJoinsThread`（队列 MIME 头含两个 ID、Sent 副本 thread_id == 原邮件）、`TestDraftPersistsInReplyTo`。生产 `.177` 启动后 `pragma_table_info` 有 `in_reply_to`/`msg_references`，二进制含 `In-Reply-To`。
- 未验证：没有在生产用真实收发验证一次「回复后并回原会话」（需要动真实邮箱）；单测覆盖了 MIME 头、线程归属与草稿往返。

### .178 外部视图筛选下推 + 右键移动带账号（commit 637f0e5，digest `sha256:28dce7bdda5718ccf33ea6491cbbb75aaa40ca55f91372000879b29cc2f777f6`）

- 根因：`externalMessages` 请求不带 `filter`，Gmail/QQ 视图点「未读/星标/附件」只过滤当前 30 封，页脚总数仍是全量；右键「移动到」漏 `externalAccountId`，Spam/Trash/Archive 落到普通文件夹后从外部视图消失。
- 修：API 客户端增加 `filter` 参数，queryKey/probeFirstPage/placeholderData 全部带上 `mailFilter`；右键 move 带上 `message.externalAccountId`（回退当前外部账号）。
- 证据：`pnpm run check` 通过；生产 `mail-Cfu1ov7k.js` 与本地构建同名（容器内文件一致），live 200。筛选下推由服务端既有 `filter` 分支承接（`.175` 前后的 `respondMailMessageListInternal`）。
- 未验证：没有在真实 Gmail/QQ 账号上点一次筛选做端到端；服务端 filter 语义已由既有列表测试覆盖。

### .179 拒绝把外部导入件移到非镜像文件夹（commit 0393800，digest `sha256:bafee79a0c1007b36a7f09385633654f332e0c99bb3aee7ef4f6995a59186824`）

- 根因：`.178` 只修了右键入口；任何调用方仍可把有 `external_imap_messages` 映射的邮件移到自建文件夹，外部视图按 `folder_id` 过滤立刻看不到，映射还在、同步不会重导 → 静默丢信。
- 修：`handleMove` 在角色解析后检查目标是否属于该账号的镜像文件夹（`externalIMAPFolderIsMirror`），不是就 400「外部邮箱邮件只能移到该账号的镜像文件夹」，邮件保持原位。
- 证据：`TestMovingExternalImportToPlainFolderIsRejected`（400 且 folder_id 不变）。生产临时会话实测（已删除 session）：对映射件 POST move 到 `LocalOnly` → **400** 该文案，`folder_id` 前后一致。
- 行为变化：外部导入件不能再移到普通本地文件夹；这是有意收紧，避免静默消失。

### 子代理审计确认但本轮未落代码的项（下一轮 resume）

1. ~~外部邮箱视图的「未读/星标/附件」筛选只在当前页客户端过滤~~ → `.178` 已把 `filter` 下推到服务端。
2. ~~外部视图右键「移动到」不带 `externalAccountId`~~ → `.178` 带账号，`.179` 后端拒绝非镜像目标。
3. 文件夹计数 `ec` 子查询缺 `DISTINCT`，一封多映射（Gmail INBOX+所有邮件）搬出镜像后会把计数扣成负数（P2，生产有 1 组多映射）。
4. `threadCount` 子查询未排除外部导入件，与线程接口口径不一致（P2）。
5. 搜索无结果时空状态误报「收件箱暂时为空」（P2，纯前端文案）。
6. 管理端 `handleUpdateMailbox` 不是部分更新：只改显示名会把 `disabled` 重置成 `active`、`quota_mb` 重置成 1024（P2，仅管理 API；OpenAPI 路径已正确）。
7. 删除邮箱/用户遗留 `mail_signatures/mail_rules/blocked_senders/allowed_senders` 与 `system_settings` 偏好、头像文件（P2）。
8. 收件规则/黑名单会把外部镜像邮件搬出镜像文件夹；「应用于现有邮件」不排除 Trash/Spam（P2）。
9. 拦截与白名单两个表单共用 `blockedMailboxId`（P2，多邮箱用户会写错邮箱）。
10. 空 `maildirRoot` 保存后停收信但 `/readyz` 仍绿（P2）。
11. 取消队列项不清 `mime_base64`；定时发送无幂等键；`errDeliveryUnknown` 重试不二次确认（P2）。
12. Telegram 设置文案写 1300 字、后端实际 200 字（P2 文案）→ `.182` 改为 200 字。

## 2026-11-29 本轮进展（.180–.183，模块 3/6/8）

- 生产从 `.179` 连发到 `.183`，每版 `healthy` + readyz 200 + web 200；回滚点 `.env.bak-before-{180,181,182,183}` 与 `/data/lanqin.db.before-{180,181,182,183}`。
- 子代理只读审计模块 8（移动端/右键/键盘）与模块 6（设置页），结论由主线程复核。

### .180 文件夹计数去重 + 会话数与线程接口同口径（commit aef891d，digest `sha256:8621dcec09f2edc169088f2a0a3df3890ab00e957b9040db42fe07fbb735fd53`）

- 根因：`loadMailFolderCounts`/`loadFolderBreakdown` 的 `ec` 子查询按映射行计数。同一封本地行被两条映射引用（Gmail INBOX+所有邮件，或同步去重复用已有行）时 `mc-ec` 会多扣甚至为负；`respondMailMessageListInternal` 的 `threadCount` 无条件数全部 messages，本地会话混入导入件时行上「会话 N 封」比 `/thread` 多。
- 修：`ec` 改成 `SELECT DISTINCT m.id,m.folder_id,m.is_read[,m.size_bytes]` 再分组；threadCount 按视图取口径（本地排除导入件 / 外部视图只数同账号副本）。
- 证据：`TestFolderCountsDeduplicateRepeatedExternalMappings`、`TestMessageListThreadCountMatchesThreadEndpoint`。全量 `go test -parallel 2 ./...` rc=0（`/tmp/go-test-181.log`）。

### .181 规则与入站控制不再把导入件搬出镜像文件夹（commit 04f6ada，digest `sha256:79d77d7a134334f7dd9175739288e5dc9a7f1b3ba7e2fa3a7a26bf78bef10271`）

- 根因：`applyRuleActions` 的 archive/trash/move 与 `moveAllowedMessageToInbox`/`moveBlockedMessageToSpam` 直接 `ensureFolder` 建普通文件夹并搬过去。外部列表按 `folder_id` 过滤 → 邮件从外部视图消失，映射还在、同步不会重导。
- 修：新增 `externalIMAPMoveTargetForMessage`（角色→该账号镜像文件夹；解析不到就原位不动），三处动作统一走它。
- 证据：`TestRuleFolderMoveKeepsExternalImportInMirrorFolder`、`TestRuleFolderMoveStillMovesLocalMessages`、`TestInboundControlsMoveMappedMessagesIntoMirrorFolders`。生产容器二进制含该函数（grep 3 处）。
- 未验证：没有在真实 Gmail/QQ 账号上触发一次规则搬信；白名单把镜像垃圾邮件里的信拉回镜像收件箱只由单测覆盖。

### .182 触屏「更多操作」入口（commit a762d6d，digest `sha256:e738089a5d32f648c9201ebd26d8d19a8456069e69c817707fc9a0bf6c0e73e2`）

- 根因：单封邮件的操作菜单只有右键一条路，触屏/窄屏没有入口，「移动到文件夹」在手机上完全不可达。
- 修：`MessageRow`/`CompactMessageRow` 增加常显「更多操作」按钮（密度行在日期右侧、紧凑行在星标旁），打开同一个上下文菜单；走 `openMessageActionsMenu` 不改变选中项（选中会把列表换成详情，菜单立刻被滚动关闭）。顺带：`runMessageContextAction` 去掉「兜底 = 删除」（未知 action 不再静默确认删除）；隐藏复选框/星标加 `focus-visible:opacity-100`；设置页拦截/白名单拆成两个邮箱作用域；Telegram 说明 1300→200 字。
- 证据：新增 `apps/web/scripts/mail-mobile-actions-regression.cjs`（390×844、mock API）：在 `.181` 镜像上红（找不到「更多操作」），在 `.182` 构建上绿（点开菜单→移动到 Receipts 发出一次 move）。`pnpm run check` 全绿。生产 `mail-TIfKTzgA.js` 含「更多操作」。

### .183 管理端邮箱部分更新 + 删邮箱/用户遗留清理（commit e08fcb6，digest `sha256:8c58cd3cd378fc5142a04f33aa322c0c69fe2aa4d1bb14c829646154535471e8`）

- 根因：`handleUpdateMailbox` 覆盖式更新，省略 `quotaMb`/`status` 会被写回 1024/active；`deleteMailboxWithFiles` 只删 `mailboxes`，`mail_signatures/mail_rules/blocked_senders/allowed_senders`（`mailbox_id` 裸 TEXT 无外键）全部遗留；`purgeUserMailData` 不清 `system_settings` 的 `userPreference:<id>:` / `forwardAddress:<id>:` 键与头像文件。
- 修：部分更新（指针字段，省略即保留；显式空 displayName 仍 400）；删邮箱事务内清四张表；删用户事务内清两类偏好键、提交后删头像。
- 证据：`TestAdminUpdateMailboxKeepsOmittedFields`、`TestDeleteMailboxRemovesOwnedSettingsRows`、`TestPurgeUserRemovesPreferencesAndAvatar`。生产二进制含新日志串 `failed to remove purged avatar`。
- 生产只读核对（.183 上线后）：`external_imap_messages` 里有 1 组「同一 local_message_id 两条映射」，0 封映射件落在非镜像文件夹，1 个 thread 同时含导入件与本地件——`.180` 修的两个口径在生产数据上都是真实存在的（量小，未造成明显现象）。

### 仍未做 / resume（下一轮）

1. 模块 8 剩余：右键菜单键盘不可操作（Shift+F10 打开后菜单定位到左上角、无 roving focus/Arrow 键、按钮不是 `menuitem`）；标签排序只有拖拽（触屏/键盘无替代）；移动端侧栏菜单渲染在 Sheet portal 之外，Android 长按可能可见但点不动（需真机）。
2. 模块 6 剩余：`maildirRoot` 存空串后停同步但 `/readyz` storage 仍 ready（`health.go:104-123` 空 root 直接 return nil）；建议保存时 stat+写探测，readyz 是否 503 需产品决定。
3. `applyRuleToExistingMessages` 不排除 Trash/Spam（archive/move 会把回收站里的信搬出来）——行为变更，需产品决定。
4. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿，均未动。

## 2026-11-29 本轮进展（.184–.187，模块 8 键盘 + 批量归档 + 全部已读 + MIME 头）

- 生产从 `.183` 连发到 `.187`，每版均 `healthy` + readyz 四项 ready + web 200；回滚点 `.env.bak-before-{184,185,186,187}` 与 `/data/lanqin.db.before-{184,185,186,187}`。
- `.184`/`.186` 只改前端，各跑 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）；`.185` 后端全量 + 前端 check；`.187` 后端全量 `go test -parallel 2 ./...` 199s 全绿（`/root/.hermes/cache/scratch/golog/full187.log`）。
- 子代理只读审计模块 4（标签/星标/批量）与模块 5（写信/草稿/队列），结论由主线程按 file:line 复核后再动手。

### .184 上下文菜单键盘可达 + 标签排序按钮（commit 66d083b，digest `sha256:9a36b95d3d8d91a83ddd5a8e56c93e0300d262fdec590e462af5f7ca0fe2030f`）

- 根因：两个自绘菜单只有 `role=menu`，菜单项是普通 button；打开后焦点留在列表行，没有 Arrow/Esc 处理，Tab 要穿过整页才到菜单；Enter 激活「更多操作」时 click 的 clientX/Y=0，菜单被钉在 (8,8)（实测 .183：按钮 x=453，菜单 x=8）。
- 修：`useContextMenuA11y` 打开后聚焦第一项、ArrowUp/Down/Home/End 循环、Tab/Esc 关闭并按条件归还焦点；菜单项 `role=menuitem`/`tabIndex=-1`，分隔线 `role=separator`，分组 `role=group`；`contextMenuAnchorPoint` 在坐标为 0 时按触发元素矩形定位；标签编辑模式补上移/下移按钮（触屏/键盘替代 HTML5 拖拽）。
- 证据：`apps/web/scripts/mail-menu-keyboard-regression.cjs` 在 .183 镜像上红 5/6（焦点仍是 button、Arrow 无效），新构建 6/6 绿；旧脚本里菜单项查询同步改成 menuitem 后，mobile/compose-lifecycle/compose-async/failure-injection 回归全绿。
- 未验证：Android 真机长按侧栏菜单是否可点（portal 结构未改）。

### .185 批量归档不再把外部导入件搬出镜像文件夹（commit a203054，digest `sha256:ac5b60f30dd2dfca90890e61115602ca9700f608ec4432b9af37eb7acf8d1c62`）

- 根因：批量路径只在 `externalIMAPMirrorFolderNameForRole` 命中时才记录映射；Gmail/QQ 没有 Archive 角色 → `mirrorFolder==""`、`externalMapped` 为空 → 整批 `ensureFolder("Archive")`+`moveMessageMaildir`，返回 200。外部视图按 folder_id 过滤立刻看不到，同步不重导（映射还在）。单封路径 .179 有守卫，批量没有。
- 修：按 `local_message_id→account_id` 记录全部映射，移动类动作逐条解析该账号镜像；解析不到就原位不动、计入 failed，全部失败时返回 error 文案；远端批量 MOVE 按「账号镜像名 + 邮箱」分组。
- 证据：`TestBulkArchiveExternalImportWithoutArchiveMirrorIsRejected`（200、updated=0、failed=[id]、error 文案、folder_id 不变）。
- 未验证：没有在真实 Gmail/QQ 上点一次批量归档（生产只读确认三账号数据完好）。

### .186 搜索态禁用「全部已读」（commit dc6d586，digest `sha256:d9b5713699cd41bff32e074654e35359978273c0702ed9c2ce21024ebcf36761`）

- 根因：文件夹视图有搜索词时按钮仍调 `POST /mail/read-all`（整文件夹），把搜索结果之外的未读全部清掉且不可撤销；星标/标签/外部视图实际只处理当前页，标题却写「全部已读」。
- 修：文件夹+搜索词时禁用并提示「清空搜索后才能全部已读」；非文件夹视图标题改「当前页标为已读」；补 aria-label。
- 证据：`apps/web/scripts/mail-read-all-scope-regression.cjs` 在 .185 上红 2/3（搜索态仍发 read-all、星标视图标题仍是全部已读），新构建 3/3 绿。

### .187 重建 maildir MIME 保留 Reply-To/In-Reply-To/References（commit 14b4a58，digest `sha256:e4513b35ff7351ede292c85cd4d90f49fd29d8a8b1b7e5afa50b2f2dd84bc9c6`）

- 根因：`buildStoredMessageMIME` 不传 InReplyTo/References（.177 只改了出站 MIME 和 DB），`MIMEMessage` 没有 Reply-To；草稿保存、`rewriteMessageMaildir`、备份重建的 raw 都丢这三个头，IMAP 客户端看不到线索。
- 修：`MIMEMessage` 增加 `ReplyTo` 并写头；重建时带上三个字段；三个头单独查询且允许失败——`storedMessageByIDWithQuery` 也被原生备份用旧 schema 冻结库调用，把新列塞进公共 SELECT 会让旧库草稿重建报 invalid（第一轮全量测试就是这么红的，已改为容错查询）。
- 证据：`TestStoredMaildirMIMEPreservesReplyAndThreadHeaders`；全量 `go test ./...` 199s 全绿；生产二进制 grep `Reply-To`=2。

### 子代理只读审计发现但本轮未落代码（按优先级）

1. 外部视图批量删除逐封新建 IMAP 连接（`applyMessageDeleteOne`→`externalIMAPMoveOnServer`）；前端 15s 超时后用户重试，已进镜像回收站的信会走 `externalIMAPDeleteManyOnServer` 直接 EXPUNGE（移入回收站升级为彻底删除）。修法：批量按账号+源文件夹一条连接 MOVE 到镜像回收站，并给该请求更长超时。
2. `sync_read_state` 开关对本地存储模式无效：`/mail/messages/{id}/mark-read` 不写远端 `\Seen`；同步对已有 UID 直接 skip，远端读过的信本地永远未读。需要读路径异步 STORE 与同步回写。
3. 标签/星标给外部导入件打上后，本地标签/星标视图按 `NOT EXISTS external_imap_messages` 过滤看不到，而标签计数包含它们。生产当前 0 实例；需产品决定「包含导入件」还是「禁止给导入件打标」。
4. 定时发送：`POST /mail/schedule-send` 无幂等键（响应丢失后重发会两份 pending、到点两封）；删草稿不撤定时；成功发信后 `payload_json` 保留 30 天（附件 base64 进备份）；排期不校验收件人上限（>100 到点才 failed 且无法原地重试）；带确认弹窗时 `draftId` 用 state 可能为空。
5. 模块 6：`maildirRoot` 存空串后停同步但 `/readyz` storage 仍 ready（保存时无 stat/写探测）。
6. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿。

### 下一轮 resume

- 先做第 1 条（外部批量删除合并连接 + 超时），再做第 4 条（定时发送幂等/清 payload）；第 2/3 条需要产品语义确认。

## 2026-11-29 本轮进展（.188–.189，模块 4/5）

- 生产从 `.187` 连到 `.189`，每版 `healthy` + readyz 四项 ready + web 200；回滚点 `.env.bak-before-{188,189}` 与 `/data/lanqin.db.before-{188,189}`。
- 两版都跑了后端 `go vet ./...` + 全量 `go test -parallel 2 ./...`（`.188` rc=0，`.189` rc=0，日志 `golog/full188.log`、`full189.log`）与前端 `pnpm run check`。

### .188 外部批量删除按账号合并 IMAP 连接（commit 111c0b8，digest `sha256:a41282e3f75f91aed855a9bea9603e5d8f29f25e3b0b8882b7fe11ceb6eef678`）

- 根因：`action=delete` 对外部导入件逐封走 `applyMessageDeleteOne → externalIMAPMoveOnServer`，每封新开一次 IMAP（DialTLS+LOGIN+LOGOUT）；几十封就超过前端 15s 超时，用户重试时这些信已经在镜像回收站，再删会被 `externalIMAPDeleteManyOnServer` 直接 `UID EXPUNGE` ——「移入回收站」被重试升级成「彻底删除」。
- 修：非回收站导入件按账号分组，一条连接 `externalIMAPMoveManyOnServer` 移到该账号镜像回收站，本地只做 maildir/行收尾；失败的逐条回退到原单封逻辑。前端批量 `timeoutMs=120_000`。
- 顺带修的测试注入缺陷：`external_imap_remote_ops.go` 直接调 `a.openExternalIMAPClient`（真实拨号），绕过了 `a.externalIMAP` 工厂字段，导致 remote move/delete 无法注入测试客户端、连接次数也无法断言；改为走工厂字段（生产等价，`a.externalIMAP = a`）。
- 证据：`TestBulkDeleteExternalMessagesMovesWithOneConnection` —— 3 封映射件、`factory.opens==1`、`MoveMessages` 一次带 3 个 UID、三封 `folder_id` 都落到镜像回收站；旧路径下这个断言会红（每封一次 open、没有批量 MOVE）。生产二进制 grep `externalIMAPMoveManyOnServer`=3。
- 未验证：没有在真实 Gmail/QQ 上群删 30+ 封（不做破坏性实验）。

### .189 定时发送补收件人上限、重复排期去重、发送后清 payload（commit c03ce4b，digest `sha256:c5c4042aae0f8d4aeebe21bb865c2422856beb9de9f6250d9b06d5348cb3d626`）

- 根因：`handleScheduleSend` 只在 30 秒后到点才由 `sendMailNow` 校验 `maxRecipientsPerMessage`，排程当时不挡；接口没有幂等键，响应丢失后重试插两条一模一样的 pending，到点发两封；`status='sent'` 时不清 `payload_json`，附件 base64 在库里再留 30 天（cleanup 才删行）；前端定时发送用 `draftId` state，附件编码期间自动保存换了草稿 ID 会带进作废的 draftId。
- 修：排程时校验收件人上限（400，不落库）；相同 `(user, mailbox, send_at, payload_json)` 且状态 pending/sending 时返回已有行（200）而不是插新行；发送成功 `payload_json=''`；前端改用 `draftIdRef.current`。
- 证据：`TestScheduleSendDedupesIdenticalRetry`（第一次 201、重试 200 且同 ID、pending 行数=1）、`TestScheduleSendRejectsTooManyRecipients`（101 个收件人 400、scheduled_sends 行数 0）、`TestOutboundTwoTwelveMiBAttachmentsAndSchedule` 增加「sent 后 payload 为空」断言。生产二进制 grep `errTooManyRecipients`=1。
- 残留：两个完全相同请求并发到达时仍可能各插一条（SELECT 与 INSERT 不在同一事务/唯一索引上）；真实场景是「响应丢失后串行重试」，已覆盖。彻底修需要 `scheduled_sends` 加幂等 key 列与唯一索引，涉及 schema 变更，暂不做。
- 未验证：没有在浏览器里连点两次「定时发送」看实际只生成一条（后端单测已锁）。

### 仍未做 / resume（下一轮）

1. `sync_read_state` 对本地存储模式无效：`mark-read` 不写远端 `\Seen`，同步对已有 UID 直接 skip。需要读路径异步 STORE + 同步回写。
2. 标签/星标给外部导入件打上后，本地标签/星标视图按 `NOT EXISTS external_imap_messages` 过滤看不到，而计数包含；需产品决定语义。
3. `maildirRoot` 存空串后停同步但 `/readyz` storage 仍 ready；建议保存时 stat+写探测。
4. 删草稿不撤定时发送（payload 自带全文，删了草稿到点照发）；需产品决定是否联动取消。
5. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿。

## 2026-11-29 本轮进展（.190–.192，模块 9/3）

- 生产从 `.189` 连发到 `.192`，每版均 `healthy` + readyz 四项 ready + web 200；回滚点 `.env.bak-before-{190,191,192}` 与 `/data/lanqin.db.before-{190,191,192}`。
- `.190`/`.191` 后端 `go vet` + 全量 `go test -parallel 2 ./...` rc=0（`golog/full190.log`、`full191.log`）；`.192` 前端 `pnpm run check` 通过，另加 Playwright 红绿对照。

### .190 本地存储模式的「同步已读状态」双向生效（commit e8f0d98，digest `sha256:33b2c1f2fc3b7b85c7de6849a192d2bbb584a63170daf27a8e0db84f9ded4a92`）

- 根因：三个生产账号都是 `storage_mode=local`。网页标记已读走 `/mail/messages/{id}/mark-read → applyMessageRead`，只改本地；`handleExternalIMAPMarkRead` 只在 remote 模式被前端调用。同步侧 `FetchNew` 只取 `last_uid` 之后的新邮件，已有 UID 直接 skip，远端已读状态永远不回来。设置项「同步已读状态」在 local 模式下从未真正生效。
- 修：新增 `externalIMAPSyncReadStateOnServer`（单封 / 批量 / 全部已读都调用；按账号+远端文件夹合并成一条连接、一条 STORE；6s 预算，失败只记日志；成功后回写映射 `is_read`）；`reconcileExternalIMAPReadState` 在每轮文件夹同步后用一条 `SEARCH UNSEEN` 回写远端 `\Seen`（只处理当前位于该镜像文件夹的行；本地 10 分钟内改过的不覆盖，避免刚点已读又被翻回去）。
- 证据：`TestMarkReadSyncsSeenToExternalMailbox`、`TestBulkReadSyncsSeenWithOneConnection`、`TestReadAllSyncsSeenToExternalMailbox`、`TestMarkReadSkipsRemoteWhenSyncReadStateDisabled`、`TestExternalIMAPSyncAdoptsRemoteReadState`、`TestExternalIMAPSyncSkipsReadReconcileWhenDisabled`。生产 `.190` 上线后首轮同步（04:23 CST）：Gmail INBOX `changed=1`、`[Gmail]/垃圾邮件 changed=1`、`[Gmail]/已删除邮件 changed=2`，映射不一致行 **6 → 1**（这 4 封远端本来就是未读，本地按远端翻回未读）。
- 行为变化：部署前只在网页读过、手机没同步过的信会按远端状态翻回未读一次；此后网页标记已读会推回远端。

### .191 同步回写时校正过期的映射行（commit 2d6a96b，digest `sha256:5ae408ff41d6ab1e37aba38c489aaf2a3a8c368e332d22f1a1bb233c009572ed`）

- 根因：`.190` 的 reconcile 只在本地/远端状态不一致时更新映射。本地与远端一致、映射仍是旧值时永远不校正（生产 QQ `Deleted Messages` uid 1793 就是：远端已读、本地已读、映射 0）。
- 修：`remoteRead == localRead` 但 `mappingRead` 不同时只更新映射；`TestExternalIMAPSyncAdoptsRemoteReadState` 增加第 4 封（mapping 陈旧但两边已一致）的断言。
- 生产：`.191` 后首轮同步（20:42Z）应把不一致行清到 0；resume 时复核。

### .192 搜索/筛选无结果不再显示「收件箱暂时为空」（commit a894456，digest `sha256:8e5135b7b8503ee4eb1730aec969fec754731c19e7e4727155b7e766c1168dd8`）

- 根因：`getEmptyMessage` 只拿到筛选后的条数，搜索/筛选无结果时落到 `folder === "Inbox"` 分支，报「收件箱暂时为空」，用户会以为整箱被清空。
- 修：传入 `searching`/`filtered`，分别给「当前搜索没有匹配的邮件」「当前筛选条件下没有邮件」；外部视图同样区分搜索。
- 证据：`apps/web/scripts/mail-empty-state-regression.cjs` 在 `.191` 镜像上红 2/2（文案「收件箱暂时为空」），新构建绿 2/2。生产 `mail-By_gKrOF.js` 含「当前搜索没有匹配的邮件」。

### .193 外部附件下载路径校验 + Range（commit ffbd766，digest `sha256:6479da906cb8a24da3cca3e5ca2c256b3a1cacd01cdb31479c3130ccb06309df`）

- 根因：`handleExternalIMAPAttachment` 本地模式直接 `os.ReadFile(storage_path)` / `os.ReadFile(raw_path)`，没有 `pathIsUnderRoot`——常规附件接口有，外部导入件这边漏了；DB 路径写脏就是任意文件读取。`attachmentInputsForMessage` / `...Raw`（maildir 重写、规则转发拿原附件）同样直接读 `attachments.storage_path`。另外两处 `os.ReadFile` 把整份附件读进内存，前端 Range 无效。
- 修：四处路径都先过 `pathIsUnderRoot(DataDir/attachments, …)` / `pathIsUnderRoot(MaildirRoot, …)`；外部附件与 raw 改走 `http.ServeContent`（Range + 不整份读内存）。
- 证据：`TestExternalIMAPAttachmentRejectsPathOutsideAttachmentsDir`、`TestExternalIMAPRawDownloadRejectsPathOutsideMaildirRoot`、`TestExternalIMAPAttachmentSupportsRange`、`TestExternalIMAPRawDownloadSupportsRange`、`TestAttachmentInputsRejectPathOutsideAttachmentsRoot`；全量 `go test -parallel 2 ./...` rc=0（`golog/full193b.log`）。生产只读核对：51 个附件 storage_path 全在 `/data/attachments/`、196 封 raw_path 全在 `/var/mail/vhosts/`，守卫不会误伤历史数据。生产临时会话实测（已删 session）：1,062,341 字节的外部附件 `Range: bytes=0-9` → **206 / 10 字节**；`raw` 同样 206 / 10 字节。

### 仍未做 / resume（下一轮）

1. ~~复核 `.191` 后生产 `m.is_read <> em.is_read` 是否归零~~ → 已复核：04:42 CST 首轮同步后 **0 行**，三个账号 sync_runs 均 `ok`。
2. `maildirRoot` 保存无校验：空串会停掉 maildir 同步但 `/readyz` storage 仍 ready（`health.go:109` 空值直接 return nil）；管理端存储卡会显示 `configured=false`。是否让 readyz 503 需产品决定；可先加保存时 stat + 写探测。
3. `applyRuleToExistingMessages` 不排除 Trash/Spam（archive/move 会把回收站里的信搬出来）——行为变更，需产品决定。
4. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿。

### 只读审计：邮箱共享链路（2026-11-29，未发现越权）

- 创建/更新/撤销：`handleCreateMailboxShare` 用 `mailboxForCurrentUserWithID`（owner），目标用户必须启用且有 `mail.access`/`mail.read`；更新/撤销走 `mailboxShareByID(id, ownerUserID)`，SQL 额外要求 `ms.owner_user_id=mb.user_id`，邮箱换主人后旧 owner 无法继续操作。
- 读取：`mailboxReadAccessWithID` 要求 `owner_user_id=当前邮箱主人`、`revoked_at/left_at IS NULL`、未过期、邮箱与域名 active；`scope=custom` 时线程列表用 `mailShareVisibilitySQL` 逐条过滤文件夹/标签/星标，单封用 `mailboxShareCanReadMessage`，标签列表还会剔除未共享标签。
- 写入：所有改状态接口走 `loadMessageForRequest`，SQL 要求 `mb.user_id=当前用户`，共享接收人只能读。
- 边界（产品语义，未改）：外部镜像文件夹不进入 `/mail/folders`（`NOT EXISTS external_imap_folder_states`），共享对话框无法勾选；外部导入件的附件在常规附件接口一律 404（`external>0`），共享接收人也拿不到——安全侧默认拒绝。


## 2026-11-29 本轮进展（.194–.196，模块 1/2/7/3 子代理只读审计后修复）

- 生产从 `.193` 连发到 `.196`，每版 `healthy` + readyz 四项 ready + web 200；回滚点 `.env.bak-before-{194,195,196}` 与 `/data/lanqin.db.before-{194,195,196}`。
- 三个只读子代理分别审了「外部文件夹管理」「列表/统计/搜索性能」「设置页与规则」，结论逐条由主线程复核；只有能写出红/绿对照或有生产数据的才落代码。
- `.194` 前端跑了 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 profile.tsx）；三版后端都跑 `gofmt -l .` + `go vet ./...` + 全量 `go test -parallel 2 ./...`（日志 `/tmp/full194c.log`、`full195.log`、`full196c.log`，末版 rc=0）。

### .194 重连清墓碑、禁隐藏收件箱、访问地址留空、SQLite 连接级 PRAGMA（commit ab1b588，digest `sha256:7766593a49aa23261e247cb887c9c7ec30da373f5a66b25c6e4fc0a96ae1c0bd`）

- 根因①（P1，数据消失）：换服务器/换账号/切存储模式走 `deleteExternalIMAPLocalData`，逐封 `deleteMessage` 会给每封已导入邮件写远端 UID 墓碑；随后 `external_imap_folder_states` 清空、last_uid 归零，重扫时墓碑把每一封都按「用户删过」跳过 → 邮箱被清空、同步状态仍 `ok`。旧代码全仓没有清墓碑的地方。
- 根因②（P1）：隐藏文件夹不是「只隐藏」——`syncExternalIMAPAccount` 对 hidden 直接 continue，隐藏收件箱后新邮件不再入库；前端文案还写「关掉只是隐藏，不会删邮件」。
- 根因③（P1）：`publicBaseUrl` 留空保存会把空串落库，`crossSiteRequestGuard` 之后对所有带 Origin 的写请求（含 `/api/auth/login`）403，且 DB 值启动覆盖 env 不自愈。
- 根因④（P0 级隐患，实测复现）：PRAGMA 只在 `configureSQLite` 的启动连接上执行；池因驱动错误重开连接时 foreign_keys/cache 全回默认。全量测试里出现过一次 `TestDomainCollectionSQLiteContract` 「外键没拦住删除」。探针确认裸路径 DSN 下 `foreign_keys=0`。
- 修：清理路径同时删 `external_imap_deleted_messages` 与 `external_imap_folder_snapshots`；隐藏接口拒绝 inbox 角色（INBOX/inbox/收件箱）并把上限收到 500，前端禁用收件箱开关并改写说明；publicBaseUrl 留空按「不修改」处理 + `allowedCORSOrigin` 在 base 为空时回退 `publicHostname`；PRAGMA 写进 DSN（`sqliteDSN`），每条新连接都带。
- 证据：`TestExternalIMAPReconnectCleanupClearsTombstonesAndSnapshot`（旧码红：`left 3 tombstones`；新码绿）、`TestHidingInboxFolderIsRejected`（旧码红 200；新码 400×3）、`TestClearingPublicBaseURLKeepsExistingOrigin`、`TestCrossSiteGuardFallsBackToPublicHostnameWhenBaseURLEmpty`、`TestSQLiteDSNAppliesPragmasToEveryConnection`（探针证明裸 DSN `foreign_keys=0`）。
- 生产实测：临时会话（用后即删）POST hidden-folders `INBOX/inbox/收件箱` → 400「收件箱不能隐藏…」，`external_imap_hidden_folders` 行数 3→3 未变；三个外部账号随后两轮同步均 `ok`（Outlook 的 xoauth2 错误已自行恢复）。

### .195 列表会话数与统计口径统一（commit b1fbba6，digest `sha256:03d5ad534e3aed53f582eb7496a720b24ad638af1483776d6a88839075682c8d`）

- 根因①：OpenAPI 列表 `threadCount` 是无条件 `COUNT(*) ... thread_id=m.thread_id`：`thread_id=''` 的行会把整箱无会话邮件算成「会话 N 封」，还混入外部导入件。现在复用 `localThreadCountSQL`（空归零 + 排除导入件）。
- 根因②：OpenAPI 搜索 LIKE 回退未 `escapeLike`，1–2 字符查询 `q=%` 命中全库。
- 根因③：不带 mailboxId 的 `/me/stats` 对 LEFT JOIN 产生的 `m.*=NULL` 行 `NOT EXISTS` 恒真，每个空邮箱白算 1 封，与 `/me/stats/summary` 的 `COUNT(m.id)` 对不上。
- 根因④：`/thread` 与 `/threads` 锚点查询只有 `(mailbox_id,thread_id)` 两列索引，ORDER BY 逼计划器按 mailbox 单列整箱扫（6000 封实测 0.488ms→0.015ms，/threads 41ms→1.1ms）。
- 证据：`TestOpenAPIMessageListThreadCountMatchesWebmailRule`（旧码红：空 thread_id 报 1）、`TestMailStatsMultiMailboxIgnoresEmptyMailboxPlaceholder`（旧码红：多算 1）、`TestPerformanceIndexesCoverHotMailboxQueries/conversation_detail`。生产 `.195`：索引存在，`EXPLAIN QUERY PLAN` 为 `SEARCH ... USING COVERING INDEX idx_messages_mailbox_thread_received_id`。

### .196 FTS 索引纳入 Cc/Bcc（commit ce3a3a4，digest `sha256:54ef3cf25ca4ecbfd7f7c15b5128bca21e3d64b2dbc18dc0295ed6431ab6cc69`）

- 根因：FTS 列集没有 cc_addrs/bcc_addrs，而 ≥3 字查询全走 FTS → 按抄送地址搜索永远不命中；webmail LIKE 有 cc/bcc，两条路结果不一致。三处列常量各自为政（webmail 有 recipient_addr，OpenAPI 连 cc 都没有）。
- 修：统一 `messageSearchColumnList`；启动时若旧 `messages_fts` 定义不含 cc_addrs 就 DROP 重建并 rebuild；触发器先 DROP 再按新列集重建；`install/materialize.go` 的 `knownTriggers` 同步（恢复校验逐条比对触发器 SQL，漏改会让所有备份恢复 `restore_verification_failed`——本轮全量测试先红了 20 条，已修）。
- 证据：`TestMessageSearchFindsCCRecipient`（HTTP 搜索抄送地址命中）、`TestEnsureMessageSearchFTSUpgradesLegacyColumnSet`（旧列集 → 重建后含 cc/bcc 且 MATCH 命中）。生产 `.196`：`messages_fts` 定义含 cc/bcc、`COUNT(messages_fts)=197=COUNT(messages)`、`integrity-check` 通过、subject token 的 FTS 命中数 == LIKE 命中数（1==1）。
- 未验证/观察：生产 `cc_addrs` 实际值只有 `[]`(2) 与字符串 `null`(195)，没有真实抄送，所以这是预防式修复；`cc_addrs='null'` 属历史编码残留（前端 JSON.parse 为 null，不影响显示），未做数据清洗。

### 子代理审计发现但本轮未落代码（按生产可达性分级）

1. 规则 `forward` 对首同步的历史外部邮件也生效（Telegram 有 60 分钟年龄门，forward 没有）。生产 `mail_rules` 里 forward 规则 0 条 → 暂不可达，未改；真要修就复用 `TelegramNotifyMaxAgeMinutes` 同口径。
2. 规则动作目标写 `Sent`/`Drafts` 会被 `ruleTargetFolder` 静默改成 `Archive`（写 `已发送` 则会新建同名自定义文件夹）。生产无此类规则，未改。
3. `detachMailboxOwnerArtifactsTx`（邮箱换主人）不清 `mail_signatures/mail_rules/blocked_senders/allowed_senders`，旧主人残留规则行；运行时按新主人 user_id 取规则，不会触发。单用户实例不可达，未改。
4. `reservedMailboxPrefixes` 只在自助申请路径校验，`admin.settings.update` 可清空它并打开自助申请 → 委派管理员可给自己开 `postmaster@`。当前只有单一超管，不可达，未改。
5. `/mail/external-accounts/{id}/folders` 对停用账号 404，而设置页照常渲染「文件夹显示」按钮（写接口只查归属，放行）。生产无停用账号，未改。
6. 外部视图读路径不校验 mailbox/domain 是否 active（`externalIMAPAccountForMailRequest` 只查 user_id + enabled），管理员停用邮箱后主人仍能读、worker 仍同步。需要停用邮箱才可达，未改。
7. 外部「所有邮件」计数按 `folder_id` 过滤，跨文件夹去重后计数≤列表；生产 Gmail/QQ 都把「所有邮件」隐藏了，不可见，未改。
8. `maildirRoot` 保存无校验：空串会停 maildir 同步而 `/readyz` storage 仍 ready；写错成另一个可读目录同一后果。建议保存时 stat + 写探测，readyz 是否 503 需产品决定。
9. `maildirScanSeconds`/`externalImapSyncSeconds` 保存后要重启才生效且无上限；`{"twoFactorEnabled":null}` 会被当成「已提交」从而把安全开关写成 false（部分更新只认 key 是否存在）。
10. 全量测试偶发：`TestDomainCollectionSQLiteContract` 在 `.194` 之前的树上跑出过一次「外键没拦住删除」，复跑不复现；`.194` 的 DSN PRAGMA 修掉了这类连接级丢失的根因，仍未 100% 证明就是它。

### 下一轮 resume

- 先做 1（forward 年龄门）与 8/9（设置校验 + null 语义）：都是小改动，需先把「空 maildirRoot 是否合法」「forward 只对新到邮件」定成明确规则。
- 模块 9 设计级（membership / 移出回收站还原原文件夹 / 远端成功本地失败补偿）仍不碰。

## 2026-11-29 本轮进展（.197–.198，设置/转发/投递链）

- 生产从 `.196` 连发到 `.198`，每版 `healthy` + readyz 200 + web 200；三个外部账号 `ok`，同步游标 `ok`。
- `.197`/`.198` 后端都跑 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./...`（`golog/full197b.log`、`full198b.log`，rc=0）；两版都没有前端改动，未跑 `pnpm check`。
- 子代理只读审计了「发信队列/投递 worker」与「设置页前后端契约」，结论由主线程逐条读代码复核；只有能写红/绿对照的才落代码。

### .197 JSON null 语义 + maildirRoot 校验 + 转发年龄门 + 取消清 payload（commit c4a6dc9，digest `sha256:29186db66a71a3694e952e64a62d06c7fb52e699936d657fc9b16f37e1ba44d4`）

- 根因①：`systemSettingsUpdate.UnmarshalJSON` 只记 key 是否存在，`{"twoFactorEnabled":null}` 落成 Go 零值 → 安全开关被静默写成 false、`maildirRoot` 被清空。修：显式 `null` 按「没提交」处理。
- 根因②：`maildirRoot` 存空串或不可写目录后 maildir 同步静默停摆，而 `/readyz` 的 storage 在空值分支直接 `return nil` 照样绿。修：提交该字段时，已有目录不许清空；换成新目录要先 `stat` + 写探测。
- 根因③：规则 `forward` 没有年龄门（Telegram 推送有）：外部 IMAP 首同步/补扫的历史邮件会被整批转发到外部地址。修：`ruleDeliveryTooOld` 与推送共用 `LANQIN_TELEGRAM_NOTIFY_MAX_AGE_MINUTES`，0 = 不限；`telegramNotificationTooOld` 改为委托同一函数。
- 根因④：webmail「取消发送」只改状态，`mime_base64`（整封含附件）留到 30 天清理窗口。修：取消时一并清 `mime_base64`/lease（取消不可再重试，安全）。
- 证据：`TestSettingsNullValuesAreTreatedAsOmitted`、`TestSettingsRejectsUnusableMaildirRoot`、`TestRuleForwardSkipsBackfilledOldMail`（旧邮件 0 条队列、新邮件 1 条、阈值 0 时旧邮件也转发）、`TestCancelSendQueueClearsStoredPayload`；旧码四个用例全红。
- **中途踩坑**：第一版把「maildirRoot 为空」无条件拒绝，打红 18 条用 `systemSettingsPayload` 整表提交（root 为空）的既有测试；改为「只挡把已有目录改坏」后全绿。生产 `maildirRoot=/var/mail/vhosts`、`smtpHost=127.0.0.1`，两轮保存都不会触发新校验。

### .198 空 Sent-ID 不再串回执 + 结果未知不许重试 + 禁止清空中继/写错投递根（commit 20c05fb，digest `sha256:cee0ce640d77dafd49ad1202822e4a76efa8b48ba56762146b697e43648dd250`）

- 根因①（越权泄漏，当前库 0 行故未发生）：转发/转发验证入队的行 `sent_message_id=''`；`applyDeliveryStatus`/`deliveryEvents` 按空串查 `delivery_events` 会把库里所有同类行的收件地址与 MTA 拒收原因混进这条状态。修：没有 Sent-ID 直接不查（`open_api_handlers.go`、`open_api_extended.go`）。
- 根因②：`errDeliveryUnknown`（正文写完、没读到最终 250）的失败行可被 webmail「重试」、OpenAPI retry 与 SMTP 同 Message-ID 重投再次发出 → 重复邮件。修：`sendQueueFailureOutcomeUnknown` 统一判定，两个 retry 入口 409，`smtpResubmitNeedsRequeue` 对这类行返回「不需要重投」。
- 根因③：设置页可把 `smtpHost` 清空 → `enqueueSend` 直接返回，webmail/OpenAPI 仍 201 并留 Sent 副本，外域邮件永远发不出去。修：已有中继不许清空（纯本地投递走 `LANQIN_SMTP_HOST`）。原方案是在 `sendMailWithSource` 直接 400，打红 18 条把外域地址当常规收件人的测试，改为设置面拦截。
- 根因④：`maildirRoot` 只验「存在且可写」，`/tmp`、`/data` 都能存进去；Postfix 仍投旧根、API 改扫新根 → 新邮件全部不入库。修：换新目录时要求能找到至少一台现有邮箱的 `<domain>/<localpart>/Maildir`。
- 证据：`TestDeliveryStatusIgnoresEmptySentMessageID`、`TestRetrySendQueueRejectsUnknownDeliveryOutcome`、`TestSettingsRejectsClearingSMTPHost`、`TestSettingsRejectsUnusableMaildirRoot`（新增「可写但非投递树」分支）；旧码四个用例全红（201/200/200/200）。生产二进制 marker：`delivery outcome unknown`×3、`看起来不是邮件实际落盘的根目录`×1、`清空后外域邮件无法投递`×1。
- 未验证：没有在生产真实保存一次设置去验证 400 文案（任一误判都会把生产 `maildirRoot`/`smtpHost` 写坏，风险大于收益）；两条守卫由单测与红绿对照覆盖。

### .199 空报文不发空信 + 一周后清失败报文 + 重试拒绝已清报文（commit ed29783，digest `sha256:34f3d92ca50d47457326e186a08e485bafebb750c22cefbc203e1b4542f88bfc`）

- 根因①：`claimSendQueueItem` 对 `mime_base64=''` 的行照常解码（得到 0 字节）并走 SMTP。红绿对照里旧码把这行标成 **delivered** —— 收件人实际收到一封空信。修：空报文直接 `failSendQueueRow("stored message payload is missing")`。
- 根因②：永久失败行为了「重试」保留整封 base64（含附件）到 30 天清理窗口，还随原生备份走。修：`cleanupExpiredRows` 对 `status='failed'` 且 `updated_at` 超过 7 天的行清 `mime_base64`；刚失败的行与 queued 行不动。
- 根因③：报文被清后重试会重新入队一封空信。修：webmail/OpenAPI 两个 retry 入口报文为空 → 409「原始报文已清理，请重新发送」。
- 证据：`TestSendQueueClaimWithoutPayloadFails`（旧码红：`status="delivered"`）、`TestRetrySendQueueRejectsPrunedPayload`（旧码 200 → 新码 409）、`TestCleanupPrunesOldFailedPayload`（旧码仍留 12 字节）。既有夹具 `queue_leases_test` 的队列行原本用空 payload，已补真实 base64（空 payload 现在会被判坏行）。
- 生产 `.199`：healthy、readyz 200、web 200；`send_queue` 131 行全是 delivered（payload 早已清空），无 failed 行，新清理与守卫当前不会动任何数据。

### 只读审计发现但本轮未落代码（下一轮按此顺序）

1. Webmail 发件箱/投递状态只显示整封 `delivered`：部分收件人被 5xx 拒收时 `delivery_events(status=rejected)` 已入库，但只有 OpenAPI 暴露（`applyDeliveryStatus`），webmail 没有任何入口看到「哪个地址被拒」。修法：`SendQueueEntry`/`/mail/send-queue` 带上 rejected 收件人，前端在队列行显示。
2. 本地投递失败（收件人配额满）对发件人完全不可见：`local_delivery_jobs` 重试 8 次后置 `failed`，只有 superadmin 诊断页能看到，无 DSN/通知。属产品语义，需决定是否生成退信。
3. ~~永久失败（5xx）的队列行不清 `mime_base64`~~ → `.199` 已修（7 天后清 + 重试 409 + claim 空报文守卫）。
4. `sendMailWithSource` 吞掉 `messageByID` 错误（`msg, _ :=`）：入队后若请求 ctx 被取消，webmail 可能 201+null、OpenAPI 解引用 nil panic；信已发出，客户端重发会重复。
5. `enqueueSend` 重入队只看 `err` 不看 `RowsAffected`（读-改-写之间被 worker claim 时，新载荷没落库但返回成功）。
6. 队列角标 `activeCount` 把终态 `failed` 也算进去；队列页标题 `total` 永远 N/N（`mail.tsx`）。
7. `maildirScanSeconds`/`externalImapSyncSeconds` 保存后要重启才生效，UI 无提示，maildir 健康卡还把配置值当运行值显示（自相矛盾）。
8. `linuxDoRegistrationEnabled` 可在 SSO 关闭时保存为 true，之后完全空转；`twoFactorEnabled` 全局关闭时用户侧仍显示「启用 2FA」按钮（点开 400），PublicSettings 缺该字段。
9. `publicHostname` 双写：设置页只改 DB，Postfix `myhostname` 来自 `.env` 启动时生成，两边会长期不一致。
10. 设计级（未动）：membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿。

### 下一轮 resume

- 先做第 1 条（webmail 展示每个收件人的拒收状态，纯前后端小改动 + 前端 check）与第 4 条（`sendMailWithSource` 的 `messageByID` 错误处理）；第 2 条要产品决定是否发退信。第 5/6/7/8/9 条按生产可达性排后。

## 2026-11-29 本轮进展（.200–.202，模块 5 发信队列可见性/一致性）

- 生产从 `.199` 连发到 `.202`，每版 `healthy` + readyz 200 + webmail 200；回滚点 `.env.bak-before-{200,201,202}` 与 `/data/lanqin.db.before-{200,201,202}`。
- 门禁：`.200`（198s）与 `.202`（192s）各跑 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0，并各自跑前端 `pnpm run check`；`.201` 同样后端全量 + 前端 check。每条修复都做了红绿：新用例先在旧代码上跑红，再在修复后跑绿（输出见下）。

### .200 发信路径：重投静默丢失载荷 + 响应 nil + 拒收地址不可见（commit bfd8086，digest `sha256:6c192ddc0223e07fd00ee70e1fff46e9edbd50322d4e951119f7390170e91b58`）

- 根因①：`enqueueSend` 对同 Message-ID 重投时，若队列行已被 worker claim 成 `sending`（或读到的状态在 UPDATE 前变了），旧码落到 `return existingID, nil` —— 新正文/新收件人没落库，客户端却收到成功。
- 根因②：`sendMailWithSource` 用 `msg, _ := a.messageByID(...)`；入队后请求 ctx 被取消时读回失败，返回 `nil, nil`（webmail 201+null，OpenAPI 解引用 panic）。
- 根因③：5xx 拒收只写 `delivery_events`，`/api/mail/send-queue` 不返回；整封仍显示「已投递」，用户不知道哪个地址被永久拒收。
- 修：`errSendQueueInFlight`（状态=`sending` 或 UPDATE `RowsAffected()==0`），webmail/OpenAPI 映射 409「同一封邮件正在投递中」；读回改用 `context.WithoutCancel`，失败时 `sentMessageFallback` 用刚写下的字段兜底；队列列表/单条读取带 `rejectedRecipients`（按 queue_id 一次查询，避免 N+1 与空 `sent_message_id` 串行），前端队列行显示「N 个收件人被拒收」+ 地址/原因。
- 证据：`TestEnqueueSendRejectsResubmitWhileInFlight`（旧码红：`resubmit while sending returned <nil>`）、`TestSentMessageFallbackCarriesStoredFields`、`TestSendQueueListsRejectedRecipients`（旧码红：`rejected recipients=[]`）。生产 `.200`：`/usr/share/nginx/html/assets/mail-BxY5CQID.js` 含「个收件人被拒收」，二进制含 `failed to load send queue receipts`；临时会话 GET `/api/mail/send-queue` 200（当前库 `delivery_events` 0 行，故 `rows_with_rejections 0`）。
- 未验证：生产没有真实的 5xx 拒收行（`delivery_events` 为 0），UI 只在单测与 mock 下验过；`sending` 竞争窗口在生产也极小。

### .201 站点关闭双因素时不再渲染必失败的启用按钮（commit de86f1b，digest `sha256:9f2441078d3b302e3723e20d7cf471ed582e81d2f9aa7d013581fdd86200d8f6`）

- 生产实况：`system_settings.twoFactorEnabled=false`，`/api/me/2fa/setup` 返回 400「双因素认证已关闭」，但个人设置页照常渲染「启用双因素认证」表单——点了必然报错。
- 修：`PublicSettings` / `/api/public/settings` 增加 `twoFactorEnabled`；`ProfileOverview` 读同一 query key，关闭时改显示「站点未启用双因素认证，暂时无法开启」，不再渲染表单。
- 证据：`TestPublicSettingsReportsTwoFactorSwitch`（旧码红：`public settings still reports 2FA off after enabling`；同时断言开关关闭时 setup=400、打开后 setup=200）。生产 `.201`：`/api/public/settings` 返回 `twoFactorEnabled=False`（与库一致），`profile-BNHI3eXA.js` 含新文案。

### .202 发送队列头部显示真实总数（commit e0a3d55，digest `sha256:f99b4de1bd13143d12650e20e376fef2cce9122af3dcb0c2c91548a65154bfac`）

- 根因：前端 `total={sendQueueItems.length}`，服务端也没有总数；生产队列 131 行，页面永远显示「30 / 30」，看不出还有更早的发送记录。
- 修：`handleSendQueue` 用「只含筛选条件」的 WHERE 另跑 `COUNT(*)` 返回 `total`；前端 `total>items.length` 时显示「已显示最近 30 条，共 131 条；用筛选定位更早的任务」。
- 证据：`TestSendQueueReportsFilteredTotal`（旧码红：`total=30, want the 32 filtered rows`；含 `status` 筛选下 total 归零、`nextCursor` 非空两条断言）。生产 `.202`：临时会话 GET `/api/mail/send-queue` → `items 30 total 131`，库内 `SELECT COUNT(*) FROM send_queue` = 131；`?status=failed` → `items 0 total 0`；`mail-CyPwem1z.js` 含「已显示最近」。

### 仍未做 / 下一轮 resume

1. 队列页只有第一页 30 条，没有「加载更多」；补 cursor 分页属功能开发（服务端 `nextCursor` 已具备）。
2. `maildir_sync.go:72` 与 `external_imap.go:153` 在 worker 启动时快照扫描间隔：设置页改了 `maildirScanSeconds`/`externalImapSyncSeconds` 不重启不生效，健康卡还把配置值当运行值显示。修法是每轮重读间隔（改动小，但没有不 flaky 的自动化用例，需人工验）。
3. 本地投递失败（`local_delivery_jobs` failed）对发件人不可见：生产 `smtpHost=127.0.0.1` 走 Postfix，该表为空，当前不可达，未动。
4. 队列角标 `activeCount` 把终态 `failed` 计入：`failed` 是「需要人工处理」还是「已结束」需产品定义，未改。
5. 设计级老项（membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿）仍未动。

## 2026-11-29 本轮进展（.203–.204，模块 6/5）

- 生产 `.202` → `.204`，每版 `healthy` + readyz 200 + web 200；回滚点 `.env.bak-before-{203,204}` 与 `/data/lanqin.db.before-{203,204}`。
- `.203` 后端 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`golog/full203.log`）；`.204` 无后端改动，前端 `pnpm run check` 通过（node:26-bookworm-slim + pnpm@12.23.0，`golog/web204a.log`）。

### .203 扫描/同步间隔改完不用重启（commit d085bc2，digest `sha256:9692d7c4d37737b49621f2d52d0e00429f883c7f4eeddeaea6b8c1ea2d6114d5`）

- 根因：`maildirWorker` / `externalIMAPWorker` 启动时把配置间隔固化进 `time.Ticker`，设置页保存「Maildir 扫描秒数」或「后台同步间隔秒数」后必须重启容器；健康卡却按 `cfg` 显示新值，前后矛盾（外部同步默认 300s，改成 60 也要等重启）。
- 修：新增 `worker_schedule.go`：`workerWakeInterval=1s` + `workerRunDue(lastRun, interval, now)`；两个 worker 每轮从 `a.config()` 重新取间隔。启动行为不变（maildir 立即跑一次，外部 IMAP 仍先等一个间隔）。
- 证据：`TestMaildirScanIntervalFollowsLiveConfig`、`TestExternalIMAPSyncIntervalFollowsLiveConfig`、`TestWorkerRunDueUsesFreshInterval`（含「改短立即到点 / 改长不提前跑」两条）；全量 rc=0。生产 `.203` 二进制 `grep workerRunDue`=2、`maildirScanInterval`=2；启动日志 `maildir sync worker started ... interval=5s`。
- 未验证：没有在生产实际保存一次新间隔观察下一轮调度（会改变生产 worker 节奏），行为由单测锁定。

### .204 发送队列「加载更多」（commit 5ea24f9，digest `sha256:c9982732e58982384c2116acc30d84907b0cbac9e288e78cb4ade1edf7318759`）

- 根因：服务端 `/mail/send-queue` 早已返回 `nextCursor`，前端仍用单页 `useQuery`；生产 131 条队列只能看到最近 30 条，页头只提示「用筛选定位更早的任务」。
- 修：改 `useInfiniteQuery` 累加 `pages`，列表底部加「加载更多」；页头未加载完时显示「已显示最近 N 条，共 M 条」，加载完显示「M 个发送任务」。旧的 `invalidateQueries(["send-queue"])` 前缀失效对新查询仍然有效。
- 证据：`apps/web/scripts/mail-send-queue-pagination-regression.cjs`（mock 两页 30+5）——`.202` 镜像红（找不到「加载更多」，30s 超时），`.204` 构建绿（30→35 条、请求 cursor `""`→`cursor-2`、按钮消失）。生产 bundle `mail-CAqlHf0d.js` 含「加载更多」；临时会话（已删除，`sessions` 残留 0）实测 page1 `items 30 total 131 has_next true`、page2（带 cursor）`items 30 total 131 has_next true`。
- 未验证：没有在真实浏览器里点生产队列页（Playwright 走 mock，但 mock 的响应形状与生产 API 实测一致）。

### 仍未做 / 下一轮 resume

1. 队列页只有「加载更多」，没有跳页/跳到最早；一次只取 30 条属设计选择，可再评估。
2. `maildirRoot` 空值时 `/readyz` storage 仍 ready（`health.go` 空值直接 return nil）；保存时空值已被 `.197` 拦，剩首次安装/手工改库两种场景，是否 503 需产品决定。
3. `applyRuleToExistingMessages` 不排除 Trash/Spam（archive/move 会把回收站里的信搬出来）——行为变更，需产品决定。
4. 队列角标 `activeCount` 含 `failed`：代码注释语义是「排队 + 失败都算待处理」，确认不是缺陷，不再改。
5. 设计级老项（membership 建模、移出回收站还原原文件夹、远端移动成功但本地 maildir 失败的补偿）仍未动。
6. 本轮另派两个只读子代理审「管理端鉴权」与「OpenAPI scope」，结论见下一节（若有）。

## 2026-11-29 只读审计：管理端鉴权 + OpenAPI（子代理报告，主线程已逐条复核关键代码）

- 生产数据现状（只读）：`users` 2 个（xjh 超管、alxjh 普通用户）、`aliases` 0、`user_permission_groups` 0、`mailbox_shares` 0、非 active 邮箱 0、地址与登录邮箱冲突 0。**下面全部发现都需要「委派管理员 / 别名 / 共享 / 停用邮箱」之一才可达，当前实例一个都不存在**，按「生产可达性三问」全部归为已知项，本轮不落代码。
- 已复核（我读过 handler 与 SQL，不是只看子代理结论）：下面的 file:line 与行为都成立；未复核的条目已标注。

### 需要未来多用户/委派场景前修掉的安全边界（按危害排序）

> 2026-11-29 复核：下面第 1/2/3 条已在当前代码中存在（`createMailboxWithPasswordHashTx` 的 `errMailboxAddressIsLogin`、`validateAliasSource`、`settings_handlers.go` 对注册 / Turnstile 开关的 `role=admin` 校验），本节仅作背景，不要重复实现。

1. **OpenAPI 建邮箱只校验 ownerEmail，不校验 address 是否别人的登录邮箱**（P1，需委派 `admin.mailboxes.create`）：`open_api_handlers.go:241-259` 用 ownerEmail（缺省回退 address）做 `existingOwner`/`canAdministerTarget`；`resolveMailboxOwnerTx`（:902-928）也只按 ownerEmail 找用户。调用方传 `ownerEmail=自己` + `localPart=受害者本地部分`，就能把「别人登录邮箱地址」建成自己的邮箱（`authorizedSender` 对 `From==mb.Address` 直接放行，可冒名发信；地址唯一约束还会永久占位）。面板路径 `admin_handlers.go:736` 同样不检查 address 与他人登录邮箱冲突，只过 `adminTargetGuard(userId)`。**修法**：在 `createMailboxWithPasswordHashTx` 前加一条「address 不得等于其他启用用户的 email」的不变量（生产当前 0 冲突，可安全加）。
2. **别名 source 可以等于现有邮箱地址**（P1 条件）：`handleCreateAlias`/`handleUpdateAlias`（`admin_handlers.go:1198-1287`）只校验域名后缀 + `collectionAliasAllowed`；而入站解析 `localRecipientTargets` 命中邮箱后仍会展开别名（`local_delivery.go:67-93`），Postfix 的 `sqlite-aliases.cf` 也是 alias destination 与 mailbox address UNION。结果：一封入站信投两份；有 `admin.aliases.*` 委派时还可 `From=source` 冒充该地址（`send_queue.go:559-567`）。**修法**：source 命中现有邮箱时要求超管或该邮箱主人的 dominance，或直接拒绝。
3. **委派 `admin.settings.update` 可打开开放注册并关闭 Turnstile**（P1 条件）：`settings_handlers.go:405-408` 对 `openRegistration`/`inviteRegistrationEnabled`/`turnstileEnabled` 无角色校验（同函数对 `linuxDoRegistrationGroupIds` 已要求超管，说明作者识别过同类风险）。匿名注册会走 `auth_handlers.go:305/320-354`，自动建用户+邮箱并继承 regular 组权限。**修法**：这三个开关改动要求 `role=admin`。
4. **管理端重置口令/重置 2FA 不排除操作者本人、也无再认证**（P2，当前超管也可达但需会话被盗）：`handleResetUserPassword`（`admin_handlers.go:308-350`）与 `handleAdminResetTwoFactor`（`two_factor.go:522-540`）只有 `adminTargetGuard`；超级管理员对自己恒真。被盗会话可无口令改自己密码、清自己 2FA，形成持久化（`/me` 路径都要求 currentPassword）。**注意**：同一被盗会话也能直接建新 admin 或重置任意普通用户，单修自助重置不完整，需先定「哪些管理端动作必须再认证」的产品口径。
5. **附件下载不校验共享范围**（P2，需 `mailbox_shares` 且 scope=custom）：`handleAttachment`（`mail_handlers.go:2691-2711`）只判 owner/`AllowAttachments`，没有 `mailboxShareCanReadMessage`；正文读取（`mailbox_sharing.go:583-591`）有范围校验。共享 Inbox 时可用附件 id 直接取 Sent/私有文件夹附件。附件 id 随机且无跨范围枚举接口。
6. **停用邮箱仍可按 message id 读正文**（P2）：`loadMessageForRequest`（`mail_handlers.go:2997-3005`）只 `mb.user_id`，无 `mb.status='active'`/`d.status='active'`；列表与附件路径都要求 active。**修法**：同 `mailboxForCurrentUserWithID` 加 status 条件。
7. **投递队列查看/重试挂在 settings.* 上**（P2）：`router_auth.go:243-245` + `delivery_queue_handlers.go` 无邮箱归属校验，`admin.settings.view` 可看全站队列、`settings.update` 可取消别人外发。
8. **`adminPlanePermissionsForUser` 忽略 regular 组**（P2，需超管把 admin.* 写进 regular 组）：`admin_handlers.go:1481-1514` 无显式组直接返回 nil，而 `authorizationForUser` 会把 regular 组权限并入（`permissions.go:708-719`），dominance 看不见目标真实管理面权限。
9. **`handleUpdateUser` 只在停用时做 dominance**（P2）：`admin_handlers.go:206-213` 对 `disabled=false` 不校验，低权 `admin.users.update` 可把被停用的高权账号恢复。
10. **SMTP 口令可被间接外带**（P2，需 settings.update+test_smtp）：改 `smtpHost` 保留旧口令，再点「测试 SMTP」即把口令 AUTH 给该主机；TLS 证书仍校验。
11. **`admin.mailboxes.view` 能读全站用户权限矩阵**（P2）：`/api/admin/users` 同时接受 `users.view|mailboxes.view`（`router_auth.go:174`），响应带 permissions/limits/2FA。
12. **OpenAPI `/send` 不传 mailboxId 静默用最早邮箱**（P2）：`open_api_handlers.go:526` → `mailboxForCurrentUserWithID("")` 回退 `mailboxForUser`（`created_at` 第一条），与 `docs/API.md:574`「必填」冲突；多邮箱会从错误身份发出。
13. **文档漂移**（P2 文档）：`docs/API.md:279/420` 写 `/domains`、`/mailboxes` 不分页，实际默认 50 + `nextCursor`（`open_api_handlers.go:21/151`）；`API.md:228` 写「role must be admin」，实际 `requireAdminAccess` 只要求任意 admin.* 权限（委派管理员可用）。

### 本轮复核为非缺陷（不再重复排查）

- `/api/open/v1` 31 条路由全部同时挂 `requireAPITokenScope` + RBAC，无裸奔写接口；`users:reset-password` 是独立 scope；超管目标保护在用户/邮箱 CRUD 上完整（`admin_dominance_test.go`、`admin_mailbox_ownership_test.go` 等已锁）。
- admin 响应不含 `password_hash`/token/密钥，设置只回 `*Set` 布尔；SQL 参数化、FTS 已转义。
- 全局 `twoFactorEnabled` 关闭不会让已开 2FA 的用户只凭口令登录（`auth_handlers.go:163-171` 只看用户级开关）。
- 队列角标 `activeCount` 含 `failed` 是注释写明的「排队+失败都算待处理」，非缺陷。

### 下一轮 resume（多用户/委派启用之前）

- 先做第 1/2/3 条的守卫（都是「加一条不变量 + 单测」级别），再做第 5/6 条（共享范围、停用邮箱读路径）。
- 第 4 条要先定「管理端哪些动作必须再认证」的产品口径，不要只堵自助重置。
- 生产当前 2 用户、0 委派/别名/共享/停用邮箱，以上均不可达；不因审计报告直接发版。

## 2026-11-29 本轮进展（commit 539de56 / b3fac92 / e193b7f；草稿、外部导入、备份草稿）

- 本轮起不再打 `.N` 生产 tag，也不构建/推送镜像或部署 BWG；修复只在 DE-Bero 宿主 Docker 验证后 push GitHub。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（日志 `/tmp/full240.out`，`internal/app` 210.9s）。本轮无前端改动，未跑 `pnpm check`。
- 架构：两个只读子代理分别审计「原生加密备份/恢复」与「附件/共享邮箱读路径」，主线程逐条读代码复核；只对能写出红/绿对照的三条（加一条备份草稿）落代码。

### 539de56 草稿自动保存重试写入新内容 + 超长附件名截断

- 根因①（P2，静默丢数据）：`handleSaveDraft` 命中同 `clientToken` 时直接 `respondJSON(200, 旧草稿)`。首次保存响应丢失/超时后，前端继续用创建接口自动保存，新正文与新附件被静默丢弃，客户端还把新内容标成已保存（`lastSavedPayloadRef` 更新、`attachmentsTouched=false`）。现在命中 token 后把 `draftID` 设为已有草稿、落到更新分支写入本次内容；同内容重试仍是同一份草稿。
- 根因②（P2，来信不可见）：`sanitizeAttachmentFilename` 只处理分隔符/NUL，240 字节的附件名让 `os.WriteFile` 报 `ENAMETOOLONG`，`insertMessage` 回滚整封邮件；任意发件人都能让那封信在 webmail 里消失（IMAP 里还在）。现在按 200 字节截断、保留扩展名、保证 UTF-8 合法（`truncateAttachmentFilename`）。
- 证据：`TestCreateDraftClientTokenRetryAppliesNewContent`（旧码红：`retry dropped the new content: subject="draft before timeout" body="first body"`；新码绿且附件 1 条、草稿行 1 条）、`TestSanitizeAttachmentFilenameCapsFilesystemLength`（旧码红：长度 244）、`TestDraftAttachmentWithLongFilenameIsStored`（端到端 201 且文件落盘）。

### b3fac92 外部导入事务回滚时回收附件文件

- 根因（P2，永久孤儿文件）：`insertMessageWithDB` 在事务里已把附件写入 `DataDir/attachments/<id>`；随后映射 `UPDATE` 或 `COMMIT` 失败只回滚数据库，文件没有任何行引用，也没有孤儿清扫任务。现在用本次生成的 message id 在回滚分支 `RemoveAll` 该目录（不能走 `deleteMessageFiles`：行已回滚、且 SQLite 单连接下事务内查库会自锁）。三个去重提前提交分支同步置 `committed=true`。
- 证据：`TestExternalIMAPImportRollbackRemovesAttachmentFiles`（触发器让映射 UPDATE 失败；旧码红：`rollback left attachment directory with no rows: mail_…`；新码绿，messages/attachments 行与磁盘目录都为空）。

### e193b7f 恢复的草稿保留密送与线程头

- 根因（P2，备份保真）：`rebuildBackupDraft` 用 `storedMessageByIDWithQuery`（旧 schema 公共查询，不带 `.177` 的 `reply_to/in_reply_to/msg_references`）+ `BuildMIME`（不写 Bcc，收件人副本不能带）。从备份恢复的草稿丢密送收件人与会话线索；之后从 IMAP 打开再发送时 Bcc 静默不投递。现在单独容错查询三个头（旧冻结库缺列时不判无效），再用 `privateMIMECopy` 补 Bcc。
- 证据：`TestBackupDraftRebuildPreservesBccAndThreadHeaders`（旧码红：`rebuilt draft lost "Bcc: hidden@example.test"`；新码绿，Reply-To/In-Reply-To/References 同时命中）。

### 只读审计发现、本轮未落代码（按生产可达性）

1. **备份恢复暂存目录只增不减（P1 可用性）**：`backup_restore.go` 用 `ReadDir(9)` 判定上限；`len(entries)>=8` 直接 413，目录只在恢复失败时删除。成功的恢复刻意保留（注释：留给维护安装），但没有任何删除接口/任务（`router_auth.go` 恢复路由无 delete，`cmd/backup` 无 prune）。第 9 次恢复起永久 413，且每份留存含全量明文 DB+Maildir。要修需先定保留策略（管理端清理入口 / 按时间或数量），属产品决定，未改。
2. **远端恢复索引 sidecar 永不删除（P2，子代理报告，未逐条复核）**：`.index.json` 随每次备份发布，S3/WebDAV/Drive 超过 128 个即 `errRecoveryRemote`；retention 只删 `.age`。默认 daily + KeepLast14 约 4 个月后恢复发现永久失败。
3. **本地 artifacts 只增不减（P2，子代理报告）**：catalog 只有 Publish/Open/List，没有 Delete；retention 只删远端。每日净增一份完整密文，`/backups` 卷满后所有备份失败。
4. **草稿可存但永远发不出去（P2）**：草稿保存只校验单文件/数量，不校验编码后整封大小；2×22MB 附件草稿 201，同内容 `/mail/send` 413。前端总额硬编码 25MB，权限组把 `maxAttachmentMb` 调大也无效。需要先定「草稿是否允许存不可发送内容」。
5. **草稿更新失败路径的孤儿文件（P3）**：`rewriteMessageMaildir` 失败时旧附件行已删、旧文件仍在盘；`storeAttachment` DB 失败时草稿更新路径不收集已写路径。
6. **三处 DB 路径未过 `pathIsUnderRoot`（P4 防御纵深）**：`deleteAttachmentsExcept`、`external_imap.go` 的 `os.Stat(rawPath)` 探针、`maildir_sync.go` 内容比对。
7. **已复核为非缺陷**：共享邮箱附件越权（`handleAttachment` 已有 `mailboxReadAccessWithID` + `mailboxShareCanReadMessage`，`scope=custom` 读未共享文件夹 404）；外部/离线附件路径校验；预览与下载同源授权；HTML/SVG 附件不会被同源渲染；对象 URL 释放；上传前配额校验。生产 `mailbox_shares` 0 行，该链路整体不可达。

### 下一轮 resume

1. 先定备份保留策略（restore 暂存 / 远端 `.index.json` / 本地 artifacts），再落代码——这是目前唯一能确定把功能顶死的缺陷。
2. 草稿保存加一次编码后整封大小预检，复用 `/mail/send` 的 `validateOutboundMessageSize` 口径。
3. 旧项仍在：`applyRuleToExistingMessages` 不排除 Trash/Spam（需产品决定）、membership 建模、移出回收站还原原文件夹、远端移动成功本地 maildir 失败的补偿。

## 2026-11-29 UI 修复：外部 IMAP 卡片排版 + 设置页误报未保存

用户截图反馈两处：① 外部 IMAP 账号卡在 Outlook 长信息 + 8 个按钮时把按钮组挤到下一行并左对齐，三张卡结构不一致；② 后台设置切标签时，明明没改基础参数也弹「未保存修改」。

### 根因

- 卡片：外层 `flex flex-wrap items-center justify-between` 把「名称 + 全部明细 + 操作按钮」放在同一行竞争；Outlook 的 `outlook.office365.com:993 · TLS · Microsoft 365 / Outlook OAuth` 加上多一个「重新授权」按钮超过容器宽度，按钮组换行后按默认 `justify-start` 落在左侧，其余卡片仍是右侧单行。
- 设置页：`<form onChange={() => setSettingsDirty(true)}>` 把任何 change 都当用户编辑。设置页大量开关/下拉是 Radix 受控组件，挂载或 `settings` 加载后同步隐藏 input 时也会触发 change；脏标记在用户没输入时已被置 true，切标签就弹确认。

### 修法

- `apps/web/src/pages/profile.tsx`：卡片头部只放名称/状态徽章 + 右对齐操作组（`sm:max-w-[70%] sm:justify-end`），账号/服务器/归属/同步状态下移到独立明细区并占满整行；窄屏操作组在名称下方、仍保持右对齐。加 `data-external-account-id` / `data-external-account-actions` 供布局回归定位。
- `apps/web/src/lib/form-dirty.ts`（新）+ `admin.tsx`：删掉 form 级 `onChange` 脏标记；切标签时只比较当前可见、有 `name` 的控件与首次渲染值（`defaultValue`/`defaultChecked`，select 用 `option.defaultSelected`），隐藏/禁用/只读/无 name 控件忽略。Radix 隐藏 input 的同步不再算编辑；真正改了文本框仍会弹确认。

### 证据

- `node --test apps/web/scripts/form-dirty.test.mjs`：5/5 通过（未改动、文本框变更、隐藏/禁用/无 name、勾选框、文件选择）。
- `pnpm run check`：lint + prettier + `tsc -b` + vite build 全过。
- Playwright（mock `/api/me` + 三外部账号，1440/1180/760 三档）：
  - 三张卡 `actionsRight` 均距卡片右内边距 13px，`overflow=0`；按钮组底边在明细区上方（4/4 passed）。
  - 后台设置页加载后直接点「SMTP」「安全」均无 dialog；把 `siteTitle` 改成「改过的标题」再点「SMTP」弹出 1 次「未保存的修改」。
- 截图：`/root/.hermes/cache/scratch/external-imap-{1440,1180,760}.png`。



## 2026-11-29 本轮进展（2a628ee / 45c5cec；草稿大小预检 + DB 路径守卫）

- 本轮不动生产：只在 DE-Bero 宿主 Docker 跑门禁并 push GitHub。门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 199.7s，其余包全绿）。无前端改动，未跑 `pnpm check`。
- 红绿方法：新用例先放进 `git worktree add --detach /tmp/lq-red HEAD` 在修复前代码上跑，5 条全部失败；修复后同用例全绿。worktree 已删除。

### 2a628ee 草稿保存预检编码后整封大小（上一节第 4 条）

- 根因：草稿保存只校验单附件权限与数量，不校验编码后整封大小；2×22 MiB 附件草稿 201，同内容 `/mail/send` 413，草稿永久发不出去。前端 25MB 总额是 UI 自保，OpenAPI/脚本没有这层。
- 修：`outbound_size.go` 新增 `base64WrappedLength`（与 `base64LineWriter` 的 76 列 + CRLF 逐字节一致）、`draftMIMESizeEstimate`、`validateDraftMIMESize`。创建草稿落库前预检；更新时若草稿本就超限但这次没有变大则放行（避免存量草稿连正文都保存不了），继续变大才 413。
- 证据：`TestDraftSaveRejectsUnsendableAttachments`（1 MiB 上限、900 KiB 附件 → 413 且草稿行数不变；100 KiB → 201；更新换超限附件 → 413，正文与附件保持）、`TestDraftUpdateAllowsNonGrowingSaveOfLegacyOversizedDraft`、`TestBase64WrappedLengthMatchesWriter`（11 个长度边界与真实 writer 完全一致）、`TestDraftMIMESizeEstimateBoundsRealMessage`（估算 ≥ 真实 MIME 且不超过 16 KiB 窗口）。
- **行为变化**：超过发送上限的草稿现在保存时直接 413；前端只显示「草稿保存失败」，具体原因在点发送时由 413 文案给出。

### 45c5cec 三处 DB 路径先校验根目录（上一节第 6 条）

- `deleteAttachmentsExcept` 回滚时直接 `os.Remove(DB storage_path)`，写脏一行就是任意文件删除；现在只在 `DataDir/attachments` 下才 unlink，行照删。
- 外部邮件详情补「原文」附件前用 `os.Stat(raw_path)` 取大小，未校验 Maildir 根；根外路径不再探测存在性/大小。
- maildir 同步处理自身崩溃副本时 `os.ReadFile(tracked raw_path)`，根外路径会被读入比对；现在视为「已不存在」，并让 `syncExistingMaildirMessageState` 接受根外脏行，把 `raw_path` 修回根内实际文件，而不是再插一条重复行。
- 证据（HEAD 全红）：`TestDeleteAttachmentsExceptSkipsPathsOutsideAttachmentsRoot`（根外文件被删）、`TestExternalIMAPMessageSkipsRawAttachmentOutsideMaildirRoot`（泄漏虚拟 raw 附件条目）、`TestMaildirSyncAdoptsOrphanWhenTrackedPathOutsideRoot`（raw_path 留在根外）；修复后三条绿。生产只读核对的「51 个 storage_path / 196 个 raw_path 全在根内」仍由上一轮 `.193` 记录，本轮未再连生产。

### 仍未做 / 下一轮 resume

1. 备份保留策略仍是唯一「能把功能顶死」的待决项：restore 暂存目录 8 个上限、远端 `.index.json` 不随 `.age` 删除、本地 artifacts 只增不减。需要先定策略（保留 N 份 / 管理端清理入口），未动。
2. ~~草稿更新失败路径的孤儿文件（P3）~~ → df7a3a4 已修：`removeUnreferencedAttachmentPaths` 在 rewrite 失败与附件入库失败两处清理「无行引用且在附件根内」的文件；回归 `TestDraftRewriteFailureRemovesReplacedAttachmentFiles`（MaildirRoot 指向普通文件强制失败，旧附件文件消失、新行保留）。
3. `applyRuleToExistingMessages` 不排除 Trash/Spam（需产品决定）。
4. 设计级老项：membership 建模、移出回收站还原原文件夹、远端移动成功而本地 maildir 失败的补偿。
5. 本轮并发注意：同一工作树有另一条前端修复线（175b7b9 / c0043a1）在提交，本轮的 commit 只显式暂存了 7 个 `apps/api` 文件，未卷入前端改动。

## 2026-11-29 本轮进展（9cee036 / dc02d7e / c173d54 / e658076 / 01ea4e7；阅读器隐私 + 规则匹配 + 定时发送 + 外部镜像）

- 只在 DE-Bero 构建/测试并 push GitHub，未构建/推送镜像、未碰生产。门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过；后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 216.4s，日志 `/tmp/full-backend-20261129-2.log`）。
- 三个只读子代理分别审「详情/附件渲染」「写信/队列」「规则/白名单/签名」，主线程逐条读码复核后只落能写红绿对照的项。红绿都在 `git worktree add --detach /tmp/lq-red HEAD` 的旧树上跑过。

### 9cee036 打开邮件即向发件人发请求（阅读回执）

- 根因①：`lib/mail-format.ts` 的 `stripHtml` 把 `DOMPurify.sanitize(bodyHtml)` 写进 **detached div** 再读 textContent。Chrome 会为 detached div 里的 `<svg><image href>`、`<video poster>`、`<picture><source srcset>` 发真实网络请求（DOMParser / template / createHTMLDocument 不会，detached div 会）。邮件详情页的翻译检测 useMemo 就在打开时调用它，用户从未点「显示远程图片」也照样泄露 IP/打开时间。
- 根因②：`MailHtmlFrame` 只在 `stripRemoteContent` 数到 blocked>0 时才注入 frame CSP；上述标签不在计数集合里 → 整封无 CSP。`<area href>` 也未像 `<a>` 一样改写，点击可把邮件 iframe 自身导航到外站（无地址栏的站内钓鱼页）。
- 修：`stripHtml` 两处改用惰性 `DOMParser` 文档；`stripRemoteContent` 覆盖 svg image/use/feImage、video/audio/track/source、input[type=image]、object/embed/iframe 与 srcset 混合候选，CSS 检测先解码 `\72` 转义；未允许远程内容时**无条件**注入 CSP；`a[href], area[href]` 统一改写为 `_blank`/`noopener noreferrer`。
- 证据：新脚本 `apps/web/scripts/mail-remote-blocked-regression.cjs`（https 探针 + mock 邮件）。旧 `.207` 镜像红：打开即收到 `/svg.png /poster.png /source.png /css.png`；新构建绿：点击「显示远程图片」前 0 请求，点击后 >0（证明不是全禁），`area` 的 target/rel 正确。`pnpm run check` 全绿。
- 未验证：没有在真实浏览器里逐封打开生产邮件核对（回归脚本已覆盖四个矢量 + 按钮）。

### dc02d7e 规则地址运算符 + 定时发送账号/草稿闸门 + OpenAPI 413

- 根因①：`ruleMessageByID` 把 `from_addr` 与 `from_name` 拼成 `From`，`ruleConditionMatches` 的 equals/not-equals/starts-with/ends-with 都拿整串比较。实测 `from equals alice@example.test` 恒 false（规则静默失效），`from not-equals` 对任何带显示名的来信恒 true——配 trash/move 会清空收件箱。To/Cc 多收件人同样 equals 永不命中。
- 根因②：`processScheduledSend` 只查邮箱 active 与权限，不查 `user.Disabled`；停用账号排的「定时炸弹」仍会外发。排期/删除草稿链路也不看草稿是否还在：`handleDeleteDraft`、`deleteMessage`、`applyMessageDeleteLocal`、maildir 清理都只删 messages 行，FK `draft_id ON DELETE SET NULL` 让排期继续到点发送；列表里删草稿实际是移进 Trash，draft_id 还在，同样照发。
- 根因③：OpenAPI `respondSendError` 缺 `errMessageTooLarge` 分支，超限发信返回 500（webmail 同请求 413），API 客户端会当服务端故障带整份附件重试。
- 修：`ruleMessage` 增加 `FromAddress/FromName/ToAddrs/CCAddrs`（`ruleAddressList` 同时保留原始串与解析出的地址）；精确运算符逐地址比较，contains 仍用原拼接串保持兼容。`processScheduledSend` 增加 `user.Disabled` 与「草稿仍在 drafts」闸门，失效时 `markScheduledSendCanceled` 并清 payload；四处删除路径在 DELETE 前取消 pending 排期（maildir 清理先记 id、条件删除成功后再取消）。`respondSendError` 映射 413。
- 证据（旧树 5 条全红 → 新树全绿）：`TestRuleFromExactOperatorsUseAddressNotCombinedText`（旧：equals false/not-equals true；新：9 个分支通过）、`TestRuleMessageByIDPopulatesAddressFields`、`TestScheduledSendSkipsDisabledUser`（旧 `status=sent`，新 failed+无队列行）、`TestDeletingDraftCancelsScheduledSend`（旧 pending/282B payload，新 canceled/0B）、`TestScheduledSendCancelsWhenDraftMovedOutOfDrafts`（旧 sent，新 canceled）、`TestOpenAPIOversizeSendReturns413`（旧 500，新 413）。全量 `go test` rc=0。
- 行为变化：删除/移出草稿会取消对应定时发送；停用账号的排期标记 failed 且不再外发。
- 未验证：没有在生产真实排队一封再删草稿（不做破坏性实验）；逻辑由上面的 HTTP 用例覆盖。

### c173d54 规则「移动到自定义文件夹」输入框可清空

- 根因：`normalizeDraftAction` 每次 onChange 把 move 的空值写成 Archive；选自定义后输入框清不空，直接输入得到 `Archive账单`，后端 `ensureFolder` 会真的建出这个文件夹。
- 修：编辑期保留空值，只有切换动作类型到 move 时才给 `Archive` 默认值；空值仍被 `canCreate` 拦下，规则摘要显示「未选择」。
- 证据：`node --test apps/web/scripts/rule-action-move.test.mjs`（旧 `mail-rule-utils.ts` 红：value 变 Archive；新绿）；`pnpm run check` 全绿。

### 折叠抄送/密送不再丢地址

- 根因：`mail-compose-dialog.tsx` 的发送、定时、自动保存三处 payload 都写 `cc: showCc ? ... : []`、`bcc: showBcc ? ... : []`，而「抄送/密送」按钮只是切换输入框显示。用户填好地址后收起该行，发送/定时/存草稿都会静默丢掉这些收件人。
- 修：payload 始终使用 `ccValue`/`bccValue`；折叠只影响渲染，不再影响收件人集合。
- 证据：`compose-lifecycle-regression.cjs` 新增 `collapsed-cc-is-still-sent`。旧 `.207` 镜像红（`actual [] / expected [cc@example.test]`），新构建绿（`cc: ["cc@example.test"]`，其余场景全绿）；`pnpm run check` 通过。

### 停用邮箱切断外部镜像

- 根因：本地邮件读取走 `mailboxForCurrentUserWithID`，要求 `mailboxes.status='active'` 且域名 active；外部账号读路径 `externalIMAPAccountForMailRequest` 只查 `user_id + account.enabled`，后台同步 `dueExternalIMAPAccountIDs` 也只过滤 `users.disabled`。管理员停用邮箱（或域名）后，外部镜像的正文/附件/eml 仍可读，worker 还继续拿该邮箱的第三方凭据同步。
- 修：外部账号读取复用 `mailboxForCurrentUserWithID`；同步候选查询 join `mailboxes`/`domains` 并过滤两者 active。停用邮箱即停止同步且返回 404，与本地读取口径一致。
- 证据：新增 `external_imap_inactive_mailbox_test.go`。旧树两红（`disabled mailbox still served external message`、`sync still scheduled for disabled mailbox`），新树两绿；全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 216.4s），`gofmt -l` 空，`go vet` 通过。

### 子代理审计发现、本轮未落代码（按优先级）

1. **删除自定义文件夹不清规则引用**：`handleDeleteMailFolder` 只搬邮件+删行；规则里的 `move=Receipts` 仍在，下一封入站 `ensureFolder` 重建同名文件夹并继续吞信。标签删除同理（labelId 查不到按名字重建）。需决定「删文件夹时删规则 / 改规则动作 / 保留」。
2. ~~外部邮箱读路径不校验 mailbox/domain active~~（已修，见下方「停用邮箱切断外部镜像」）。
3. **`applyRuleToExistingMessages` 吞错**：`applyErr` 只写日志仍返回 201 +「已应用 N 封」；`applyRuleActions` 首个动作失败会 `return err`，后面的 forward/telegram 与后续循环全跳过。计数在动作后无条件 `count++`，外部导入件 no-op 也计数。
4. **定时发送失败即销毁 payload**（`markScheduledSendFailed` 清空）且无重试入口；`status=sent` 只代表已入 send_queue，投递失败在排期列表完全不可见。需决定是否保留 payload 7 天 + 关联 queue id。
5. ~~写信页收起「抄送/密送」栏会把已填地址静默丢弃~~（已修，见下方「折叠抄送」）。
6. **规则日期按 UTC 日界**：CST 00:00–08:00 的来信在 `date on 某日` 判错一天，`before` 会提前吃掉当天邮件。需要时区配置或按浏览器本地日。
7. 签名更新不是部分更新：省略 `isDefault` 会清掉该邮箱默认签名（仅 API/脚本可达）。
8. 规则列表按 created_at DESC 展示、引擎按 ASC 执行，`stop_processing` 的优先级与界面顺序相反。
9. 阅读器 `cid:` 内联图无 Content-ID 映射，永远是碎图（功能缺口，需后端解析 + 映射）。
10. 附件下载无 `Cache-Control: private, no-store`；下载路由 HEAD 返回 405（chi 只注册 GET）。
11. 翻译按钮默认把正文发往 Google/MyMemory，共享邮箱接收者也能触发；`translateCache` 是进程级 (target,text) 键、跨用户共用。属隐私/产品决定。
12. 备份保留策略仍是老待决项：restore 暂存 8 个上限、远端 `.index.json` 不随 `.age` 删除（128 个后 DiscoverRecoveryIndexes 永久 `errRecoveryRemote`）、本地 artifacts 只增不减。

### 下一轮 resume

1. 先做第 1 条（删文件夹清规则）——加不变量 + 单测，但要先定规则联动语义。
2. 第 3/4 条是明确的静默失败/丢数据，可各自独立修。
3. 设计级老项（membership、移出回收站还原原文件夹、远端成功本地失败补偿）与备份保留策略仍不碰，等产品决定。

## 2026-11-29 本轮进展（规则引擎批处理 + 附件缓存/HEAD，5 个 commit）

- 只在 DE-Bero 构建/测试并 push GitHub，未构建镜像、未碰生产。门禁：每个 commit 前跑 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（日志 `golog/full-rule-batch.log`、`full-rule-fail.log`、`full-rule-target.log`、`full-attachment-cache.log`、`full-rule-order.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）在 9ffc143 前通过。
- 红绿方法：新用例先复制到 `git worktree add --detach /tmp/lq-red HEAD` 的旧树上跑红，再到主树跑绿；旧树只补了 `AppliedExistingFailed` 字段声明以便编译，没有行为改动。

### 18311eb 规则「应用到已有邮件」批量路径不填地址字段（P0）

- 根因：`ruleMessagesByIDs` 只把 from_addr 拼进 `From`，`FromAddress/FromName/ToAddrs/CCAddrs` 全零值；精确运算符 `ruleAddressMatches` 把空候选当「没有匹配」：`from equals` 永远 0 命中，`from not-equals` 对每一封返回 true。一条「发件人不等于 X → 移入回收站」勾上「应用于现有邮件」会把整个邮箱搬进回收站；入站单封路径（`ruleMessageByID`）在 dc02d7e 已修，批量路径漏了。
- 修：抽出 `ruleMessageWithAddressFields`，两个读路径共用。
- 证据：`TestApplyRuleToExistingHonorsAddressOperators` 旧码红（not-equals applied=4，want 3；alice 也被星标），新码绿（applied=3、alice 未动、equals/to-equals 正确）。

### 9ffc143 动作失败不中止 + 批量失败计数（P1）

- 根因①：`applyRuleActions` 第一个动作失败即 return，同一封规则里的 star/label/forward 全部静默跳过。拆出 `applyRuleAction`，逐个执行并 `errors.Join`。
- 根因②：`applyRuleToExistingMessages` 第一封失败即中止整批，接口仍 201，只报已应用数量；失败只在日志可见。现在继续处理剩余邮件，响应新增 `appliedExistingFailed`，前端 toast 显示「N 封处理失败」。
- 证据：`TestApplyRuleActionsContinueAfterOneActionFails`（旧码 star=0）、`TestApplyRuleToExistingContinuesAfterMessageFailureAndReportsFailures`（旧码 applied=0、无失败计数；新码 applied=1/failed=1，好邮件进 Receipts、坏邮件留在 Inbox）。失败注入方式：在目标 maildir 路径预建同名目录让 `os.Rename` 失败。

### 93db637 拒绝会被静默改写成 Archive 的移动目标（P1）

- 根因：`ruleTargetFolder` 对非法名（`/`、`\`、`:`、`..`、点开头、>48 字）和 Sent/Drafts 一律回退 Archive，建规则接口返回 201；用户填「2026/账单」或选「已发送」，摘要显示他填的名字，邮件实际全进 Archive。
- 修：`validateRuleMoveTargets` 在建规则时用 `normalizeFolderNameForUser` 校验 move 目标，非法名与不能作为规则目标的系统文件夹 400。
- 证据：`TestCreateRuleRejectsSilentlyRewrittenMoveTargets` 旧码 5 个拒绝子用例全部 201，新码 8/8（含 Receipts/Archive/Inbox 放行）。

### 216a979 附件下载 private/no-store + HEAD（P2）

- 四个下载端点（webmail、admin、外部本地、OpenAPI）都缺 `Cache-Control`；前置共享缓存没有拒缓存依据，浏览器也会启发式缓存私有附件。统一加 `private, no-store`（`writeAttachmentHeaders` 覆盖远端模式）。
- 四条路由只注册 GET，chi 对 HEAD 返 405 且绕过路由级鉴权；补 `Head` 复用同一 handler。
- 证据：`TestAttachmentDownloadIsPrivateAndSupportsHead` 旧码红（Cache-Control 空），新码 GET/HEAD 均 200 + 头齐全 + HEAD 空体。

### aeb3fd6 规则列表按引擎执行顺序（P1 语义）

- 根因：入站引擎 `ORDER BY created_at`（ASC）并用 `stop_processing` 截断，列表接口是 DESC：界面最上面的规则最后执行，新加的「停止处理」规则永远拦不住下面的旧规则。
- 修：列表与引擎统一 `ORDER BY created_at, id`。
- 证据：`TestListRulesFollowsExecutionOrder` 旧码红（顺序反了），新码绿。

### 复核为误报 / 不改

- 「邮件正文条件对纯 HTML 邮件永不命中」：误报。`maildir_sync.go:1183-1191` 在 bodyText 为空时先 `htmlToPlainText(bodyHTML)` 再 `stripTags(bodyHTML)`，外部导入复用同一解析结果；`ruleMessageByID`/`ruleMessagesByIDs` 都读 `body_text`。
- 「Spam 里的信永不跑规则」：导入路径只在 Inbox 跑规则；Spam 只有在发件人在白名单时才先搬回 Inbox 再跑（`maildir_sync.go:720-731`）。这是「不拿垃圾邮件触发转发/打标」的有意语义，白名单后不回填历史 Spam 属产品取舍，暂不改。

### 仍未做 / 下一轮 resume

1. **cid: 内联图三重断裂**（P1 功能缺口，需要设计）：bluemonday UGCPolicy 在入库时就把 `src="cid:..."` 整条删掉（`maildir_sync.go:1182` + `util.go` 策略），attachments 表没有 content_id，也没有 inline 服务端点。修复要同时改入库 sanitizer（保留 cid）、加 content_id 映射、加按 message+content-id 取图的端点，前端再把 cid 改写为该端点。
2. **外部远端模式附件整份进内存 + 无 Range**（`external_imap.go` 远端分支 `w.Write(data)`，峰值约 3–4× 附件大小，无每用户并发闸门）；当前生产三个账号都是 `storage_mode=local`，不可达。要修就把远端附件改流式/临时文件。
3. **删除规则不撤销已入队的 forward / Telegram**（`send_queue` 的 rule source、`telegram_notification_outbox.rule_id`）；窗口只有几秒，删除队列项是否算数据丢失需产品决定。
4. **apply-to-existing 同步跑在请求里**：客户端超时/断开会 partial apply 且无游标续跑，用户重试会重复建规则；大邮箱需要异步任务或幂等键。
5. **签名更新不是部分更新**（省略 `isDefault` 会清默认签名，仅 API/脚本可达）。
6. **黑/白名单查询错误被吞**（`senderBlocked`/`senderAllowed` 的 `_ = QueryRow.Scan`，DB 错误等价于未拉黑，无日志）。
7. **apply-to-existing 不排除 Trash/Spam**、`stop_processing` 在批量应用里不生效（只应用单条规则，语义上可接受）。
8. 设计级老项：membership 建模、移出回收站还原原文件夹、远端移动成功本地 maildir 失败的补偿、备份保留策略，仍未动。

## 2026-11-29 本轮进展（4 个 commit；列表/详情、邮箱数据边界、草稿与定时、外部计数）

- 只在 DE-Bero 构建/测试并 push GitHub，未构建镜像、未碰生产。门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 194s，日志 `/tmp/full-backend-2.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）两次通过；`node --test` 4 条纯逻辑用例全绿。
- 红绿都在 `git worktree add --detach /tmp/lq-red-* HEAD` 的旧树上跑过；前端另用旧构建起 nginx 容器跑同一套 Playwright 做对照。
- 三个只读子代理分别审「列表/搜索/线程」「设置/邮箱/签名」「写信/队列」，主线程逐条读码复核，只落能写红绿对照的项。

### 745df28 搜索附件名/详情 mailboxAddress/catch-all 本地名/换主人文件清理

- 搜索的 FTS 分支对附件名 `LIKE` 没有 `ESCAPE '\'`：`escapeLike` 加的反斜杠被 SQLite 当普通字符，`report_2026.pdf`、`发票_2026.pdf`、含 `%` 的文件名永远搜不到（<3 字的 LIKE 分支本来就有 ESCAPE）。修：补 `ESCAPE`。证据：`TestMailSearchMatchesAttachmentFilenameWithEscapedCharacters` 旧树红（0 条），新树绿（`report_2026` 与 `100%` 都命中）。
- `messageByID` 不返回 `mailboxAddress`（只填了 `recipientAddress`），前端「回复/全部回复」用 `full.mailboxAddress` 判自己恒为空：全部回复把自己留在收件人里，回复自己 Sent 里的信会发给自己。修：详情查询 `LEFT JOIN mailboxes` 并扫描 `mb.address`。证据：`TestMessageDetailIncludesMailboxAddress` 旧树红（空串），新树绿。
- `__unregistered__` 是 catch-all 的固定目录名，但建邮箱漏斗没有拦：真实邮箱可与之共用目录，主人能读该域所有未注册地址来信，删邮箱时 `os.RemoveAll` 会把整个目录删掉。修：`createMailboxWithPasswordHashTx` 直接拒绝（注册/自助申请/管理端/OpenAPI 共用这一漏斗）。证据：`TestMailboxCreationRejectsInternalCatchAllLocalPart` 旧树 201，新树 400 且无行。
- 邮箱换主人只删外部导入邮件的 `messages` 行，MIME 文件留在 maildir；下一轮扫描会按仍存在的文件夹把旧主人的外部邮件重新导入给新主人，附件也还在。修：事务内先收集 `raw_path` 与附件 `storage_path`，提交后 `removeDetachedMailboxFiles` 逐个过根目录校验再删。证据：`TestAdminMailboxOwnershipChangeRemovesExternalMaildirAndAttachmentFiles` 旧树红（文件仍在），新树绿（文件与行都消失）。

### 79d005a 回复自己地址/外部账号编辑绑定/统计失效/队列终态

- 外部账号的远端读取不带 `mailboxAddress`，前端回退到当前选中邮箱地址，保证「自己」判定不落空。
- 外部账号编辑弹窗收的是 `selectedMailboxId`：在选中邮箱 A 时编辑邮箱 B 的账号，保存会把账号改绑到 A 并触发 `deleteExternalIMAPLocalData` 清空已同步邮件。改为提交 `account.mailboxId`。证据：读码确认 `profile.tsx:2032` 与 payload；无浏览器回归（需要多邮箱 + 外部账号的 mock）。
- 清理/应用到已有邮件只失效 `["mail-stats"]`，资料页卡片用的是 `["mail-stats-full"]`，清理后数字不刷新。两处补失效。
- 队列 `failed` 行仍显示「尝试 1/5」「下次 2027-…」，看起来还会自动重试；实际 `processDueSendQueue` 只挑 `attempt_count<max`。终态改为显示「已停止自动重试」。

### 22750fe 草稿打开即重写 / 取消生成草稿 / 定时 + 分别发送

- 自动保存的基线 key 与当前 payload 形状不同（初始化 8 字段 vs 带 `clientToken/inReplyTo/references`），新打开草稿/预填收件人的回信第一帧就被判脏：5 秒后重写一次草稿，点取消也先落一份。修：统一 `draftPayloadKey()`；用户没动过输入前，payload 变化只刷新基线（编辑器会把空 `<p><br></p>` 规范化，不是编辑），`flushDraft` 也用同一 key。证据：`compose-lifecycle-regression.cjs` 新增 `reply-open-close-without-edits-saves-no-draft`：旧构建红（6 秒内 1 份草稿），新构建绿；全套 8/8 通过（旧构建仅这一条红）。
- 「分别发送」只在立即发送路径拆收件人；定时发送复用整封 payload，到点是一封把所有人放在 To/Cc 的群发。修：抽出 `separateRecipientPayloads()`，两条路径共用；每条排期只带一个收件人，`draftId` 只挂第一条（第一条发送会移走草稿，其余若也引用会被「草稿已不在」闸门取消）。证据：`compose-recipients.test.mjs` 4 条用例（拆分/不拆分/幂等键）。

### 68301bb 外部文件夹计数去重 + 「所有邮件」计数

- 计数按映射行 `COUNT(m.id)`：UIDVALIDITY 重建后同一封留两条映射，文件夹 total/unread 翻倍而列表只有一行。改 `COUNT(DISTINCT m.id)` / `COUNT(DISTINCT CASE WHEN m.is_read=0 THEN m.id END)`。
- 「所有邮件」计数仍要求 `m.folder_id=镜像文件夹`，跨文件夹去重把邮件留在 INBOX，徽标恒 0 而点进去有信。新增 `externalIMAPAllMailCounts`，复用列表口径（本账号映射 + 排除系统/镜像 Trash、Spam）。
- 证据：扩展 `TestExternalIMAPAllMailHidesMirrorTrashAndSpam`，旧树红（INBOX [2 2]、所有邮件 [0 0]），新树四个文件夹均 [1 1]。

### 仍未做 / 下一轮 resume

1. **远端直连模式（`storageMode=remote`）忽略 `filter`**：`FetchSummaries` 不接 filter，列表项 `HasAttachments=false` 且不填 `IsStarred`，前端只在当前页过滤；默认新建是 local，生产三个账号均 local，但 UI 提供该选项。要修就补远端查询映射或在前端禁用这两个筛选。
2. **草稿并发更新无版本校验**：两个标签页交替自动保存，后写整封覆盖先写且都显示「已保存」；需 `updated_at`/`imap_modseq` 做 If-Match + 409。
3. **SMTP 同 Message-ID 重投**：队列报文会刷新，`insertSentMessageOnce` 命中已有 Message-ID 直接返回旧 id，Sent 副本仍是第一次的收件人/正文。仅 `LANQIN_SUBMISSION_ADDR` 开启时可达。
4. **发送队列租约 15 分钟不续租**：35 MB 报文在慢链路上超过租约会被第二个 worker 重投；生产 `smtpHost=127.0.0.1` 不可达。
5. **转发 21+ 附件前端不预检**：`openForward` 直接塞 `draft.files`，点发送才 400（后端上限 20）；`addFiles` 手动添加有提示。
6. 统计接口「未读」含 Spam/Trash/草稿，与侧栏口径不一致；需产品决定是否排除。
7. `after/before` 日期过滤用字符串比较 + UTC 日界，`after` 漏当天 00:00:00.xxxZ，仅 API 可达。
8. 共享邮箱 `scope=custom` 时列表 `threadCount` 未按共享范围过滤（详情接口有），当前生产 0 个共享。
9. `senderBlocked`/`senderAllowed` 的 `_ = QueryRow.Scan` 吞 DB 错误（等价未拉黑、无日志）。
10. 签名更新不是部分更新（省略 `isDefault` 会清默认签名，仅 API/脚本可达）。
11. 换主人后外部镜像 `folders` 行仍在（文件已删，列表会出现空的「外部 · 旧账号 · X」文件夹），是否需要一并清属产品取舍。
12. cid: 内联图三重断裂、membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿、备份保留策略，仍未动。


## 2026-11-29 本轮进展（模块 8 触屏侧栏、模块 5 附件预检、模块 6 名单查询）

- 只在 DE-Bero 构建/测试并 push GitHub，未构建镜像、未碰生产。
- 门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 3 个改动文件）通过；后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 210.0s，日志 `/tmp/gofull-c3.log`）。红绿都在 `git worktree add --detach /tmp/lq-red-c3 HEAD` 的旧树上跑过。

### b203aae 移动端（触屏）自定义文件夹可删除/排序（模块 8）

- 根因：文件夹管理只有 `onContextMenu`；手机没有右键，移动端 Sheet 里的自定义文件夹无法删除/排序（新建还有分组头的 + 按钮，删除/排序完全没有入口）。
- 修：自定义文件夹行加 `SidebarMenuAction`（桌面 hover 显示，<md 常显）→ Radix `DropdownMenu`。**没有复用 fixed 定位的右键菜单**：移动端侧栏在 Radix Sheet（dialog）里，外部渲染的菜单会被 `aria-hidden`——实测菜单画在屏幕上但 `getByRole("menuitem")` 查不到、读屏也不可达；DropdownMenu 是 Radix 的嵌套层，不受影响。
- 菜单项抽成 `sidebarMenuEntries()`，桌面右键菜单与触屏 Dropdown 共用，避免「右键有删除、⋯里没有」这类两套菜单走偏。
- 附带修：`SidebarContextMenu` 的 scroll-close 延后 250ms 生效。点击行内按钮时浏览器可能把它滚进可视区，那个 scroll 事件晚一帧到达，原来会立刻关掉刚打开的菜单（表现是「点了⋯什么都没发生」，实测日志 `close scroll DIV...SidebarContent`）。
- 证据：`apps/web/scripts/mail-mobile-folder-actions-regression.cjs`（mock API）——新构建 mobile pass + desktop 右键 pass；`.207` 镜像 mobile 红（`button[aria-label="文件夹操作"]` 等待超时）、desktop 绿（对照）。既有 `mail-mobile-actions-regression.cjs`（行内更多操作→移动）与 `mail-menu-keyboard-regression.cjs`（Shift+F10/方向键/Esc/sidebar 键盘）6 条全绿。
- 未验证：真实 iOS/Android 触屏与安全区；长按手势没有做（入口是显式按钮）。

### 89b9ea8 转发 21+ 附件在发送前拦下（模块 5）

- 根因：`addFiles` 有 20 个上限，但 `openForward` 把原邮件附件直接塞进写作窗口，`attachmentsWithinLimit()` 只查单文件/总大小、不查数量 → 21 个附件的转发一路走到 `/mail/send` 才 400（英文 `too many attachments: max 20`）。
- 修：`lib/mail-size.ts` 新增 `MAX_ATTACHMENT_COUNT=20` 与 `attachmentLimitProblem()`（count → file-size → total-size），composer 的 `addFiles` 与发送闸门共用，数量超限给中文提示且不发请求。
- 证据：`apps/web/scripts/mail-attachment-limit.test.mjs` 6/6（20 个放行、21 个拒绝、单文件上限、总额、优先级、前端常量 == 后端 `maxAttachmentsPerMessage` 的跨语言断言）。
- 未验证：没有浏览器端「转发 21 附件→点发送」的端到端用例（要 mock 21 个附件下载），只覆盖纯函数与调用点；发送路径本身由 `.171` 的 400 断言兜底。

### 1b60306 黑/白名单查询失败不再静默（模块 6）

- 根因：`senderBlocked`/`senderAllowed` 用 `_ = QueryRow.Scan` 吞错，数据库故障等价于「没拉黑 / 没白名单」，邮件直接进收件箱且无日志。
- 修：查询失败记 `failed to check blocked/allowed senders` 告警；仍按未命中处理（不能因为 DB 抖动把正常邮件全搬进垃圾箱）。
- 证据：`TestSenderListsLogDatabaseErrors`（cancel 掉 context 强制查询报错）——旧树红（日志 `""`），新树绿。

### 仍未做 / 下一轮 resume

1. 模块 8 剩余：移动端详情页 ⋯ 菜单已补「移动到/移入垃圾邮件/移出回收站/移出垃圾邮件/加入白名单」，紧凑列表头已补「全部已读」（见本轮进展）；仍未做真实触屏设备与长按手势验证。
2. 上一轮列表仍有效：远端直连模式忽略 filter（生产全 local）、草稿并发无版本校验、SMTP 同 Message-ID 重投 Sent 副本、队列租约不续租、统计「未读」口径含 Trash/Spam/草稿、共享邮箱 threadCount。（after/before 日期边界、换主人后镜像 folders 残留均已修复，见下文）
3. cid: 内联图三重断裂、membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿、备份保留策略：设计级，仍未动。

## 2026-11-29 本轮进展（b534f63 / 6bcc887；紧凑详情整理入口 + 签名部分更新）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 3 个改动文件）通过；后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 216.5s）。

### b534f63 紧凑/触屏详情补齐整理动作 + 紧凑列表头「全部已读」

- 根因：触屏布局用全屏详情替换列表，详情⋯菜单只有回复/归档/已读/星标/删除；「移动到文件夹 / 移入垃圾邮件 / 移出垃圾邮件 / 移出回收站 / 加入白名单」只能退回列表点行内⋯。紧凑（移动端与窄桌面）列表头也没有「全部已读」，手机端唯一完全不可达的邮件路由是 `POST /api/mail/read-all`。
- 修：抽出 `MessageOrganizeMenuItems`（回收站/垃圾邮件切换、加入白名单、移动到子菜单）同时用于触屏⋯菜单与紧凑桌面工具栏；移动/白名单动作复用列表右键的 `moveMessageToFolder`/`allowSender`（外部视图带 `externalAccountId`）。外部导入件的移动目标只列 Inbox/Archive/Spam/Trash 角色，避免后端 `.179` 的 400。紧凑列表头补与桌面工具栏同条件的「全部已读」，`isSpamFolder/isTrashFolder` 移到 `lib/mail-format` 并只看末段名，供两处共用。
- 证据：新增 `apps/web/scripts/mail-compact-detail-actions-regression.cjs`（390×844、mock API，3 条用例）。`.207` 镜像红 3/3（找不到「全部已读」、详情菜单无「移入垃圾邮件」、无「移出回收站」）；新构建绿 3/3（read-all 带 `folder=Inbox`、移动到 Receipts 发出一次 move、回收站详情移出到 Inbox）。既有 `mail-mobile-actions-regression.cjs`、`mail-menu-keyboard-regression.cjs`（6 条）、`mail-mobile-folder-actions-regression.cjs` 在新构建上全绿。
- 未验证：真实 iOS/Android 触屏与安全区；长按手势未做（入口仍是显式按钮）。

### 6bcc887 签名更新改为部分更新

- 根因：`handleUpdateSignature` 用非指针字段解码；只改名字的请求因 content 缺失被 400，而带全字段但省略 `isDefault` 的请求会把默认签名静默清成 0（省略 `mailboxId` 则把邮箱签名改成全局签名）。UI 每次都回填四个字段，所以只有 API/脚本可达。
- 修：省略字段保留原值；显式空 `mailboxId` 仍表示全局，显式空 `name`/`content` 仍 400。`isDefault` 为真时仍先清同范围默认再写本行。
- 证据：`TestUpdateSignatureIsPartialUpdate` 在 HEAD 旧树上红（只传 name → 400），修复后绿（改名保留 content/mailbox/default、只改 content 保留 name、显式 false 清默认、显式空 mailboxId 转全局、空 name 400）；既有 `TestUserMailSignaturesDefaultResolution` 仍绿。
- 未验证：没有用真实 API token/脚本调用一次生产 `/api/me/signatures/{id}`（不做写操作）。

### 下一轮 resume

1. 先做模块 8 的真实触屏验证或长按手势；其余可做项按生产可达性排序。
2. 仍未决：规则删除文件夹联动、stats「未读」口径、`after/before` UTC 日界、共享 `threadCount`、队列租约续租、SMTP 重投 Sent 副本。
3. 设计级：cid: 内联图、membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略。

## 2026-11-29 本轮进展（内嵌图 cid: 全链路，1 个 commit）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 212.5s，其余包全绿）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 6 个改动文件）通过。
- 红绿：旧构建用 `.207` 镜像起 nginx，新构建挂 `apps/web/dist`；`mail-inline-images-regression.cjs` 旧 1/4 绿、新 4/4 绿。

### cid: 内嵌图三重断裂（P1 功能缺口，本轮补齐）

- 根因①：`NewHTMLPolicy` 用 bluemonday UGCPolicy，`<img src="cid:…">` 的 src 在入库时被整条删除。实测探针输出：输入 `<p>hi</p><img src="cid:logo@example.test">` → 输出 `<p>hi</p>`；带 alt 时留下 `<img alt="logo">`，永远碎图。
- 根因②：`attachments` 表没有 Content-ID 列，正文里的 cid 无法映射回具体附件。
- 根因③：前端没有 cid→URL 改写，iframe 里的 `cid:` 也根本解析不到任何资源。
- 修：
  - `HTMLPolicy` 增加 `AllowURLSchemeWithCustomPolicy("cid", …)`（只放行 cid scheme，长度 ≤512，拒绝控制字符）；`<a href="cid:…">` 仍由前端链接分类逻辑摘掉。
  - `parseMailPart` 读取并规范化 `Content-ID`（去尖括号/空白、限长）；`attachments.content_id` 新列（启动 `ALTER TABLE` + `(message_id,content_id)` 索引）；`storeAttachmentBytesWithDB` 落库、`attachmentsForMessage` 与 `Attachment` JSON 带 `contentId`。
  - 新增 `GET 附件?inline=1`（webmail / admin / 外部邮箱本地模式三个端点共用 `serveAttachmentFile`）：只允许 jpeg/png/gif/webp/bmp/avif，SVG/HTML 等一律 404；响应 `Content-Disposition: inline` + `X-Content-Type-Options: nosniff` + `Content-Security-Policy: default-src 'none'; sandbox`，即使直接打开 URL 也不会执行附件内容。
  - 前端 `inlineImageSources()` 按 `message.attachments[].contentId` 建 cid→附件地址映射（含小写别名），`buildMailFrameSrcDoc` 在 iframe 文档里把 `img[src^=cid:]` 改成 `?inline=1` 地址；`blockRemoteCSP` 的 `img-src` 增加 `'self'`。没有对应附件的 cid 保持原样（不发起任何请求）。
  - 引用/回复：`sanitizeQuotedMailHtml` 删除引用块里的 cid 图片，避免把原邮件的 Content-ID 带进出站正文（出站 MIME 没有这些 Content-ID，收件人只会看到碎图）。
  - 历史邮件：启动迁移 `migrateInlineImageContentIDs`（marker `system_settings.inlineImageCIDs=v1`）重读有附件的 raw MIME，把 body_html 换回保留 cid 的版本，并按 filename+size 给缺 content_id 的附件行补值；单封坏信只跳过。
- 证据：`TestParseInlineImageKeepsCIDReference`（旧码红：body html 丢失 `src="cid:logo@example.test"`，新码绿且附件 ContentID 正确）、`TestInlineAttachmentFlagOnlyServesImagesInline`（旧码红：`Content-Disposition=attachment`；新码图片 200 inline + CSP，HTML 附件 `?inline=1` 404、普通下载 200）、`TestInlineImageMigrationRepairsLegacyRows`（旧库 body 已丢 cid、附件无 content_id → 迁移后两者都恢复，marker 写入、二次执行不再改）、`TestMessageDetailExposesAttachmentContentID`。
- Playwright `apps/web/scripts/mail-inline-images-regression.cjs`（mock API）：`.207` 旧构建红（`cid` 图 `naturalWidth=0`；引用块把 `cid:` 带进草稿 html），新构建绿（ifimg src=`/api/mail/attachments/att_logo?inline=1`、`naturalWidth>0`；未匹配 cid 保持原样；远程 tracker 0 请求；回复草稿 html 不含 `cid:` 且引用正文仍在）。
- 未验证/边界：
  - 没有在真实 Gmail/QQ 邮件上打开一封带内嵌图的信（不做真实邮箱实验）；Playwright 用 mock 覆盖到 iframe 真实解码。
  - `storageMode=remote` 的外部账号没有本地附件行，内嵌图仍不显示（生产三个账号均 local）。
  - 历史邮件修复依赖 raw MIME 仍在 maildir；已删除/仅远程模式的邮件无法恢复。
  - 转发邮件仍不会重新内嵌原图（附件以普通附件形式带出）；这是既有行为，未改。

### 下一轮 resume

1. 外部远端模式（remote）内嵌图：需要按 partId 拉取并流式返回，或直接在前端禁用。
2. 仍待产品决定：`applyRuleToExistingMessages` 不排除 Trash/Spam；stats「未读」口径；after/before UTC 日界；共享 threadCount。
3. 设计级：membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略。

## 2026-11-29 本轮进展续（日期筛选边界 + 翻译视图内嵌图）

- 后端 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 210.2s）；前端 `pnpm run check` 通过。
- `mail_date_filter_test.go` 先在旧代码上红：`after=2026-11-29` 漏掉 `2026-11-29T00:00:00.250Z` 的邮件（`'.' < 'Z'`）；修复后 after/before 四个边界断言全绿。

### 修复：after/before 字符串比较漏掉当天第一秒

- 根因：`received_at` 是 RFC3339Nano，带小数秒时 `"…00:00:00.250Z"` 字典序小于边界 `"…00:00:00Z"`；`after` 用 `>=` 会漏、`before` 用 `<` 会误收（旧代码 `mail_handlers.go:595/603`）。
- 修：日期边界统一补成 `T00:00:00.000000000Z` 再比较，两种形态（带/不带小数）都能正确排序；仍走 `received_at` 索引，不用 `datetime()`。
- 证据：`TestMessageListDateFiltersIncludeFractionalMidnight`（旧码红、新码绿：整点、`.250Z`、前一天 `23:59:59.999Z` 三个边界）。

### 翻译视图保留内嵌图映射

- 翻译接口返回的 `translatedHtml` 会保留 `cid:` 图片，但 `mail-detail` 只给原文 iframe 传了 `cidImages`；切换到译文后内嵌图又会碎。两处都传同一份映射（前端无新增测试，`pnpm run check` 通过；行为由 `buildMailFrameSrcDoc` 的同一路径覆盖）。

### 复核：多用户守卫已存在（backlog 曾记为未做）

- `createMailboxWithPasswordHashTx` 已有 `errMailboxAddressIsLogin`；`validateAliasSource` 已拒绝别名来源等于现有邮箱；设置页的开放注册/邀请注册/Turnstile 开关已要求 `role=admin`。生产 0 别名/0 委派，未新增测试。

### 下一轮 resume

1. 远端直连模式（`storageMode=remote`）内嵌图与 filter；生产三个账号均 local，属未验证面。
2. 草稿并发更新无版本校验（多标签页后写覆盖先写）——需要决定冲突 UI 语义。
3. 设计级：membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略。

## 2026-11-29 本轮进展续（换主人后镜像文件夹清理）

- 后端 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 全绿，其余包同前）。

### 修复：换邮箱主人后残留空的「外部 · 旧账号 · X」文件夹

- 根因：`detachMailboxOwnerArtifactsTx` 删除 `external_imap_accounts`，级联只清 `external_imap_folder_states`；镜像文件夹本身是普通 `folders` 行，没有账号外键。换主人后新主人侧栏能看到旧账号的空文件夹，点进去永远没有邮件。
- 修：删除账号前先收集 `external_imap_folder_states.local_folder_id`，邮件行删完后按 `id + mailbox_id + NOT EXISTS(messages)` 删除；用户自己拖进镜像文件夹的邮件还在时保留文件夹。
- 证据：`TestAdminMailboxOwnershipChangeRemovesOrphanedMirrorFolders`（旧码红：`orphaned mirror folder still visible to the new owner`；新码绿：folders=0、folder_states=0），既有 `TestAdminMailboxOwnershipChangeRevokesAttachments` / `...RemovesExternalMaildirAndAttachmentFiles` 仍绿。
- 未验证：没有在真实多邮箱实例上走一次「换主人」（生产单用户、0 次换主人记录）；由 HTTP 管理端用例覆盖。

### 下一轮 resume

1. 远端直连模式（`storageMode=remote`）内嵌图与 filter；生产三个账号均 local，属未验证面。
2. 草稿并发更新无版本校验（多标签页后写覆盖先写）——需要决定冲突 UI 语义。
3. 设计级：membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略。

## 2026-11-29 本轮进展（submission 465/587 + IMAP 建文件夹发现 + deploy 文档；3 commit）

- 只在 DE-Bero 构建/测试并 push GitHub（`28c70f3`，基于 `57a420e`），未构建镜像、未碰生产。
- 两个只读子代理分别审「自写 SMTP submission → send_queue」与「deploy 配置 vs 代码契约」，主线程逐条读码复核；只落能写出红绿对照的项，其余按生产可达性记录在下面。
- 红绿方法：新用例先复制到 `git worktree add --detach /tmp/lq-red-sub HEAD` 的旧树上跑（7/8 红），再到主树跑绿。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 221s，日志 `/tmp/full-maildir2.log`）；本轮无前端改动，未跑 `pnpm check`。

### 6f743b8 fix(smtp): 外域收件人保真 + submission envelope 加固

- RCPT 对收件人跑 `normalizeEmail`：外域 local part 被小写并删掉 `[a-z0-9._%+-]` 之外的字符（`o'brien@example.com` → `obrien@example.com`，`"john doe"@…` 丢引号）→ 误投或退信。新增 `normalizeRecipientAddress`（只归一化域）与 `dedupeRecipientAddresses`，RCPT、`send_queue.recipients_json`、发送审计统一使用。
- RCPT 只查「含 @」：`person@bad_domain`、`person@[192.0.2.1]` 被 250 收下，`dedupeEmails` 随后把收件人全丢掉 → 队列 `recipients_json=[]`，客户端以为已发送。现在 RCPT 用与队列一致的 `validRecipientAddress`，返回 501；本地模式域查询出错回 451（新增 `localDomainIsActive`，原 `isLocalDomainAddress` 仍吞错保持投递语义）。
- 只校验第一个 `From` 头，而 `serializeMessage` 会写出同名字段所有值：第二行 From 可带任意地址且 Postfix 不重写。改为要求 `len(header.Values("From")) == 1`。
- 被拒的 `MAIL FROM` 不清 envelope：后续 `RCPT`/`DATA` 仍按上一封信的发件人与收件人发出。现在 `Mail` 入口先 `Reset()`；授权查询的瞬时错误回 451，不再按永久 553 让客户端退信。
- 配额在重复提交判断之前扣除：客户端没收到 250 的重投被 452 锁死。改为「已入队/已投递的同一 Message-ID 不扣配额」，accepted 审计移到真正入队之后（不再出现从未进队列的 accepted、也不再重复计数）。
- go-smtp 只在读命令行时设置 `ReadTimeout`（45s），DATA 期间逐字节读取不续期 → 45 秒是整封报文的传输窗口（35 MiB 需持续 6.5 Mbit/s；20 MB 在 3.7 Mbit/s 以下必失败）。`Data` 改为按读续期的空闲超时（1 分钟）+ 15 分钟总上限，慢速连接不会长期占住 8 个提交槽位。
- 证据：`TestSubmissionRejectsDuplicateFromHeader`、`TestSubmissionKeepsExternalRecipientLocalPart`、`TestSubmissionRejectsRecipientTheQueueWouldDrop`、`TestSubmissionRejectedMailResetsEnvelope`、`TestSubmissionDuplicateResubmitSkipsRateLimit`、`TestSubmissionSlowDataBodyOutlivesServerReadTimeout`（真实 SMTP 会话，`ReadTimeout=300ms` + 两次 250ms 停顿：旧码 451，新码 250 且正文尾部完整）。旧树 7 条红、新树全绿。

### e5d0e31 fix(maildir): 采纳 IMAP 客户端建在磁盘上的文件夹

- 扫描目标只来自 `folders` 表；Thunderbird/Apple Mail/mutt 的 `CREATE` 只建 `.Name` 目录，不经过 API。搬进去的邮件永远不入库：webmail 看不到、搜索不到、不计配额（Dovecot 的 maildirsize 计入，于是「网页有空位、LMTP 552」），也无法从界面删除腾空间。
- 修：每轮扫描前读一次邮箱 Maildir 顶层，把不在表里的 `.Name` 目录经 `ensureFolder` 补成行，本轮即按既有循环导入；跳过 `cur/new/tmp` 与 `dovecot*` 元数据，大小写不敏感去重，已存在的系统/镜像文件夹不动。
- 证据：`TestMaildirScanImportsFoldersCreatedByImapClients`（旧树红 imported=1；新树绿：Projects 文件夹建好、邮件入该 folder、二次扫描不重复）、`TestMaildirScanSkipsDovecotBookkeeping`。
- 行为变化：IMAP 客户端建的文件夹（含 `Parent.Child` 这类层级名）现在会出现在 webmail，层级名以扁平名字展示。生产当前无此类目录（3 个外部账号均 local 模式、自有邮箱未用第三方客户端建文件夹），本轮未在生产触发。

### 28c70f3 docs(deploy): 删掉已移除的 MySQL/PostgreSQL 部署说明

- `deploy/README.md` 仍在教 `-f docker-compose.mysql.yml` / `docker-compose.postgres.yml`（两文件早已删除），并把 `supervisorctl status` 当排障命令（supervisord 用 `-c conf.d/lanqin.conf` 启动，没有 unix socket）。改为 SQLite-only 说明 + `docker compose ps`。

### 子代理只读审计发现、本轮未落代码（按生产可达性）

1. **Postfix spool 未持久化（可用性，需先核对生产 compose）**：仓库 `deploy/docker-compose.yml` 没有 `/var/spool/postfix` 挂载，`entrypoint.sh` 只 `mkdir -p`；队列里还有信时 recreate 会连可写层一起丢，发件人已收到 250、无退信。生产 compose 在服务器 `/opt/lanqin-email`，本轮按约束未连 BWG，**未确认生产是否同样缺挂载**；要改部署文件应给出回滚说明（加命名卷 → 下次 up -d 生效）。
2. **证书不可读时静默降级**：`entrypoint.sh` 在 `/certs` 不可读时回落 snakeoil 并清空 465/587，`healthcheck.sh` 不查证书/端口 → `docker ps` 一直 healthy，只有客户端报错才发现。属运维增强（healthcheck 加证书与端口探测）。
3. **`LANQIN_ADDR` / `LANQIN_DB_PATH` / `LANQIN_MAILDIR_ROOT` 只有 API 认**：Dovecot/Postfix/nginx 全是字面量（`/data/lanqin.db`、`/var/mail/vhosts`、`127.0.0.1:8080`），改这些 env 会造成 API 与 MTA 分裂且无启动告警。`maildirRoot` 后台可改只影响 API 同理。建议在 `.env.example` 标注「仅 API 使用」或做启动期一致性校验。
4. **`lmtp_save_to_detail_mailbox` 是死配置**：`sqlite-aliases.cf` 会把 `user+tag@` 直接重写成 `user@`，端口 25 的 `+tag` 投递永远到不了 LMTP 的 detail 逻辑（实测 `postmap`）。无用户影响。
5. **Dovecot 多开明文 AUTH 口**：`dovecot.conf` 的 `listen = *` + 额外 service 让容器内 `0.0.0.0:12345` 可做 SASL PLAIN 爆破，而 Postfix 的 `smtpd_sasl_auth_enable = no` 没有消费者。未发布到宿主，仅容器网络可达。
6. **submission 的 8 个 DATA 槽可被同一账号占满**：慢速上传（本轮已加 15 分钟总上限）仍能连占 8 槽让其他人收 452；是否按用户/IP 限流待定。
7. **35 MiB × 8 并发的峰值内存**：`submitSMTPMessage` 同时持有 raw、prepared、解析后附件与 base64 队列载荷；1 GB 级 VPS 上仍可能 OOM。生产规格未核对。
8. 旧项仍在：远端直连模式（`storageMode=remote`）内嵌图与 filter、草稿并发更新无版本校验、membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略。

### 下一轮 resume

1. 先核对生产 `/opt/lanqin-email/docker-compose.yml` 是否有 `/var/spool/postfix` 挂载（用户明确允许只读排障时用 `bwg-run.sh`），有缺口再提「加卷 + 回滚说明」。
2. submission 剩余：DATA 并发按用户限流、峰值内存核算；或继续模块 2/3 的菜单/handler 一一对应审计。
3. 设计级与需产品决定的项（同上第 8 条）继续不碰。

## 2026-11-29 本轮进展（外部 IMAP 单封失败重试，1 个 commit）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 217.7s，日志 `/tmp/lq-full-final.log`）。本轮无前端改动，未跑 `pnpm check`。
- 红绿：旧树 `git worktree add --detach /tmp/lq-red-pending HEAD`，把新用例里的常量换成字面量并预建表，`TestExternalIMAPFailedMessageIsRetriedFromPendingTable` 在旧树红 `retry sync imported=0 failed=0, want 1 and 0`（同一封第二次同步完全不再取），新树绿。

### 单封导入失败不再永久漏信（P1 数据缺失）

- 根因：`syncExternalIMAPFolder` 对单封 `FetchRaw` / 解析 / `insertExternalIMAPMessageOnce` 失败只 `failed++` 并推进 `last_uid`（不能一封坏信卡死整个文件夹），但没有任何重试记录；增量扫描从新游标继续，那封邮件永久留在远端、本地列表永远缺这一封。生产证据：`.173` 记录 QQ 在 2026-11-28 17:29–18:05 连续 9 轮 `partial failed=2`，最多十几封可能漏收；`.153` 修好头部解析后历史失败件无法补回。
- 修：新增 `external_imap_pending_fetches(account_id,remote_folder,uid_validity,uid,attempts,last_error,next_attempt_at,created_at,updated_at)`。失败 UID 记行，退避 5m/15m/1h/6h/24h；每轮每文件夹最多重试 20 条，用 `FetchNew(uid-1,1)` 精确取回。远端已删除/移动走（返回的下一个 UID 不是它）或映射已存在则丢弃；连续 5 次失败删行并写 `Error`（不再无限重试坏信）。UIDVALIDITY 变化清该文件夹全部待重试行；账号重连/删除、删邮箱、删用户都一并清；孤儿行 30 天由 `cleanupExpiredRows` 回收。
- 证据：`TestExternalIMAPFailedMessageIsRetriedFromPendingTable`（旧树红：`imported=0`；新树绿：第二次同步 `imported=1`、目标 Message-ID 只 1 份、UID 映射存在、待重试表清空）、`TestExternalIMAPPendingFetchGivesUpAfterMaxAttempts`、`TestExternalIMAPPendingFetchClearedWhenUIDValidityChanges`、`TestExternalIMAPPendingFetchDroppedWhenMessageDeletedRemotely`、`TestExternalIMAPPendingFetchesArePruned`；`TestExternalIMAPSyncFolderUsesBatchBodiesAndRetriesFailedUID` 增加「失败 UID 必须进待重试表」断言；删邮箱/删用户两个既有用例增加 pending 行清理断言。
- 行为变化：单封失败后本地不是立刻可见（要等下一轮按退避重试），但不再永久缺失；超限邮件（`externalIMAPMaxMessageBytes`）仍按原设计跳过、不重试，日志关键词 `exceeds size limit`。
- 未验证：没有在真实 Gmail/QQ 账号上人为制造单封失败观察重试（不做破坏性实验）；由上面的单元/HTTP 夹具覆盖。生产升级后应查 `SELECT COUNT(*) FROM external_imap_pending_fetches`（新表为空），以及同步 `partial` 行的 `last_error` 是否开始出现「will retry」日志。

### 下一轮 resume

1. 模块 2/3 的菜单动作 ↔ handler 一一对应再扫一轮（尤其外部视图 remote 模式：菜单仍展示整理动作但 handler 直接 return，生产三账号均 local，属未验证面）。
2. 仍未决：`applyRuleToExistingMessages` 不排除 Trash/Spam、stats「未读」口径、草稿并发版本校验、队列租约续租、SMTP 同 Message-ID 重投 Sent 副本。
3. 设计级：membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略。

## 2026-11-29 本轮追加（webmail 收件人 local part + 管理端重试守卫，2 个 commit）

- 两个只读子代理分别审「发信队列/定时发送」与「管理端/设置页/认证」，主线程逐条读码复核后落这两条；其余发现按生产可达性记在下面。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（日志 `/tmp/lq-full-final3.log`）。无前端改动。红绿都在 `git worktree add --detach /tmp/lq-red-recipient HEAD` 的旧树上跑过。

### webmail/草稿/定时/规则转发保留外域 local part（P1 投错地址）

- 根因：`dedupeEmails` 对整串跑 `normalizeEmail`，local part 只保留 `[a-z0-9._%+-]` 并小写。`o'brien@example.com` 变成 `obrien@example.com`（投给别人），`user&tag@` 变成 `usertag@`。6f743b8 只在 SMTP submission 的 RCPT/队列/审计改用 `normalizeRecipientAddress`，webmail send / 草稿 / 定时发送 / 规则转发仍走旧函数；生成 MIME 与 Sent 副本时地址已被改坏。
- 修：`dedupeEmails` 直接委托 `dedupeRecipientAddresses`（只归一化域、local part 原样、大小写不敏感去重）；`normalizeRuleForwardAddress` 同样改用 `normalizeRecipientAddress` + `validRecipientAddress`。本地投递侧仍用 `normalizeEmail` 匹配内部邮箱，行为不变。
- 证据：`TestDedupeEmailsPreservesExternalLocalPart`、`TestNormalizeRuleForwardAddressPreservesLocalPart`、`TestWebmailSendKeepsAtextLocalPart`（队列 `recipients_json` 与 `messages.to_addrs`）、`TestDraftAndScheduleKeepExternalLocalPart`（草稿 `to` 与 `scheduled_sends.payload_json.to`）。旧树红：`dedupeEmails[0]="obrien@…"`、`envelope recipients=["obrien@…"]`、`draft To=[obrien@…]`；新树全绿。
- 行为变化：外域收件人不再被小写化/删符号；大小写不同视为同一地址去重（保留第一次写法）。带引号的 local part（`"john doe"@…`）仍会被 `validRecipientAddress` 拒绝（net/mail 解析时去掉引号），未扩大支持范围。
- 未验证：没有向真实外域 `o'brien@` 发信；由 HTTP 用例与队列/MIME 字段断言覆盖。

### 管理端投递重试不再绕过重复投递守卫（P2）

- 根因：webmail 与 OpenAPI 的 retry 都拒绝 `errDeliveryUnknown`（正文写完但没读到 250）和报文已清理的行，管理端 `POST /api/admin/delivery-queue/send/{id}/retry` 却是裸 UPDATE，会把结果未知的信重新排队（重复投递）或发空信。
- 修：管理端 retry 先读 `status/last_error/mime_base64`，非 failed、结果未知、报文为空一律 409。
- 证据：`TestAdminDeliveryQueueRetryHonorsResendGuards`（旧树红：unknown-outcome 行 retry=200；新树两条均 409 且状态/错误不变）。

### 子代理审计发现、本轮未落代码（按生产可达性）

1. **定时发送是快照，之后编辑草稿不会生效且草稿会被删**（P2 语义，需产品决定）：`scheduled_sends.payload_json` 在排程时冻结；`handleSaveDraft` 不更新排期；到点发旧内容并 `deleteMessage(draftID)`。若产品要「以最新草稿为准」，需在保存草稿时刷新 payload 或取消排期；若坚持快照，应禁止编辑/给出提示。
2. **失败定时发送清空 payload 后丢失主题/收件人**（P3）：`markScheduledSendFailed` 把 `payload_json` 置空，列表只剩「(no subject)」。建议持久化 subject/to 摘要列或只剥离附件 blob。
3. **可重试的队列失败在 UI 显示为终态**（P2 文案）：`markSendQueueFailed` 对所有失败写 `status='failed'` + 未来 `next_attempt_at`，worker 会重试；webmail 却显示「已停止自动重试」。应区分「等待重试」与终态（或按 `next_attempt_at`/`attempt_count` 渲染）。
4. **管理端建用户/重置口令/重置 2FA 不需要再认证**（P1 仅限管理员会话被盗）：可创建第二个 admin 或重置任意账号口令。API token 创建与备份恢复都已要求 currentPassword，管理端这三条没有。
5. **`publicBaseUrl` 可保存成任意合法 host**：拼错即让所有带 Origin 的写请求（含登录）403，DB 值启动覆盖 env，重启不自愈。空值已拦（.194/.197），「合法但错误」未拦；需要产品决定是否要求与当前请求 Origin 一致或保留旧 Origin 宽限。
6. **备份目的地 + 立即快照不需要再认证**（低-中，需 `BackupSecretKey` 已配置）：被盗会话可把目的地改成攻击者 S3/WebDAV 并触发全量上传；若从未设置备份密码，还可先设一个自己的密码。
7. **API token 更新不需要再认证**：被盗会话可 `disabled=false` + 把 `expiresAt` 改到 2999（需要已知 token 明文）。
8. **删用户/邮箱时磁盘删除失败仍返回 200**：DB 行已提交，文件留在 maildir/attachments 且无重试入口；只在权限/只读/换过 maildirRoot 时出现。
9. 已复核无问题：send_queue 租约/claim/终态 token 守卫、部分收件人 5xx 处理、同 Message-ID 重投分流、payload 生命周期；单用户/单超管的邮箱归属与附件授权、2FA 登录挑战、密码/停用/2FA 开启时的会话撤销、设置部分更新与 null 语义、备份恢复隔离目录。

## 2026-11-29 本轮进展（远端直连模式整理入口 + 筛选下推 + 队列重试状态；4 个 commit）

- 只在 DE-Bero 构建/测试并 push GitHub（b0abbeb / 9ce09e9 / 22595d4 / 8863987），未构建镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（日志 `/root/.hermes/cache/scratch/gofull-c.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过；Playwright 红绿对照见下。
- 两个只读子代理分别审「外部 IMAP 远端直连模式」与「发信队列/定时发送状态语义」，结论由主线程按 file:line 复核；子代理的探针都在仓库副本里跑（`/root/.hermes/cache/scratch/audit*`），仓库未被其修改。

### b0abbeb 队列区分退避重试与终态失败（后端）

- 根因：`markSendQueueFailed` 对所有失败都写 `status='failed'`，只有次数耗尽/永久 5xx/结果未知才把 `next_attempt_at` 推到 365 天后；前端只看 status，退避中的行被写成「已停止自动重试」，而报文被 7 天清理任务清掉的行仍渲染可点的「重试」（点了必然 409）。
- 修：`SendQueueEntry` 增加 `retryState`(scheduled/terminal)/`retryable`/`payloadAvailable`；四处 `send_queue` 查询统一多带 `LENGTH(COALESCE(mime_base64,''))>0` 列（不读报文），由 `applySendQueueRetryState` + `sendQueueRetryState` 按调度器同一套条件计算（退避最长 6h、终态哨兵 365 天，分界 48h）。
- 证据：`TestSendQueueRetryStateClassification`、`TestSendQueueListDistinguishesRetryBackoffFromTerminalFailure`（451 → scheduled/retryable，550 → terminal/retryable，清 payload → 都 false）、`TestSendQueueListMarksUnknownOutcomeNotRetryable`。
- **中途踩坑**：`scanSendQueueEntry` 有 5 处调用，第一轮只改了 3 处查询，`TestOpenAPISendStatusAndMailboxMessages` 与 `TestOpenAPIV1ScopesIdempotencyAndDeliveryEvents` 立刻红（scan 少一列 → 回退到「只有 Sent 副本」分支，QueueID/Status 为空）。新增列时要 `grep -rn 'sq.delivered_at'` 全部对齐。

### 9ce09e9 远端直连模式隐藏只能失败的整理入口（前端）

- 根因：remote 模式的邮件 id 是远端 UID，移动/删除/星标/批量/全部已读都走本地接口（单封 404，批量把 id 记进 `missing` 却回 `ok:true`）。桌面列表头的全选、批量菜单、全部已读只判断权限，行内「更多操作」无条件渲染 → 「全选→删除→确认」弹「已处理 N 封」但一封没动；紧凑视图的「更多操作」同样是死按钮。
- 修：`canOrganizeCurrentView`（权限 + 非远端直连）统一用于全选/批量/全部已读/行内菜单/`runBulkAction`；远端直连且 `syncReadState=false` 时打开未读邮件不再调用 mark-read（服务端固定 400，每次都弹「操作失败」）。
- 证据：`apps/web/scripts/mail-external-remote-readonly-regression.cjs`，`.207` 镜像红（「选择当前页邮件」存在），新构建绿（全选/全部已读/更多操作都不渲染，打开未读邮件 0 次 mark-read、无错误 toast）。

### 22595d4 队列 UI 按 retryState 显示（前端）

- 证据：`apps/web/scripts/mail-send-queue-retry-state-regression.cjs`，`.207` 红（退避行徽章仍是「发送失败」），新构建绿（scheduled → 「等待重试」「将于 … 自动重试」，terminal → 「发送失败」「已停止自动重试」，pruned 行无重试按钮）。

### 8863987 远端直连列表下推筛选 + 星标映射（后端/前端）

- 根因：`handleExternalIMAPMessages` 的 remote 分支从不读 `filter`，`FetchSummaries` 只认 `\Seen`；星标/有附件筛选永远空、未读只过滤当前页、`isStarred` 恒 false（详情页又能拿到附件）。
- 修：`FetchSummaries` 增加 filter 入参，`externalIMAPSummarySearchCriteria` 映射 `unread → NOT \Seen`、`starred → FLAGGED`，计数与分页同一 criteria；`externalIMAPMessageFlags` 同时映射 `\Seen`/`\Flagged`；远端模式前端不再提供「有附件」筛选（IMAP SEARCH 无法表达附件数）。
- 证据：`TestExternalIMAPSummarySearchCriteriaMapsFilters`、`TestExternalIMAPRemoteListForwardsFilterAndStarredFlag`；Playwright 远端脚本新增断言（无「有附件」项、选星标必须带 `filter=starred` 重拉）。
- 未验证：没有在真实 Gmail/QQ 上切一次「星标」筛选（生产三个账号都是 local 模式）。

### 子代理审计发现但本轮未落代码（按生产可达性）

1. **定时发送失败清 payload 后丢主题/收件人 + 草稿被永久锁 + 失败行挤满 200 条窗口**（`markScheduledSendFailed` 置 `payload_json=''`；列表 `ORDER BY send_at ASC LIMIT 200`，failed 行永不清理）。探针：200 条失败 + 1 条待发送 → 待发送那条根本不可见。**「挤掉待发送」已由 c9ab330 修掉（排序），剩余「丢主题/收件人」仍需 `summary_json` 或只剥离附件 blob，属数据保留策略，需产品决定。**
2. ~~管理端投递队列把 365 天哨兵当「下次重试」~~ → f9b6d85 已加 `retryState`/`payloadAvailable`；`sending` 合并成 `pending` 的口径未改（管理端不区分也说得通）。
3. **队列角标 `activeCount` 含终态 failed**：需先定「终态失败是待处理还是已结束」。
4. **`errorMessage()` 把服务端英文错误吞成「操作未完成，请稍后重试」**：队列/定时/管理端的 `lastError` 渲染全部走它，SMTP 原文（550 no such user 等）用户看不到。
5. **远端模式仍不支持星标/移动/删除**（UI 已隐藏，后端也无接口）；`totalCount` 现已随筛选变化。自动刷新 30s 每次新开 IMAP 连接也未做连接复用。
6. 旧项仍在：`applyRuleToExistingMessages` 不排除 Trash/Spam（需产品决定）、管理端建用户/重置口令/重置 2FA 不再认证（需产品口径）、membership 建模、移出回收站还原原文件夹、备份保留策略。

### f9b6d85 管理端投递队列区分退避重试与终态

- 根因：管理端列表把任何 `status='failed'` 都标「失败」，并把终态行的 365 天哨兵渲染成「下次重试：2027-…」；报文被 7 天清理后的行仍提供「重试」（必然 409）。
- 修：`AdminDeliveryQueueItem` 增加 `retryState`/`payloadAvailable`（send 查询多带 `LENGTH(mime_base64)` 列，复用 `sendQueueRetryState`）；前端卡片/表格对终态显示「已终止，不再自动重试」，报文已清的行不渲染重试按钮。
- 证据：`TestAdminDeliveryQueueDistinguishesRetryBackoff`（scheduled/terminal/pruned 三行），既有 `TestAdminDeliveryQueueRetryHonorsResendGuards` 等四条仍绿；全量 `go test ./...` rc=0（`gofull-d.log`）+ `pnpm run check` 通过。

### c9ab330 失败的定时发送不再挤掉仍在排期的任务

- 根因：`/mail/scheduled-sends` 固定 `ORDER BY send_at ASC LIMIT 200`，失败行没有清理任务（只清 sent/cancelled），send_at 永远是过去 → 200 条历史失败把新排期整段挤出窗口，用户看不到也取消不了。探针：200 failed + 1 pending → 返回的 200 行里没有 pending。
- 修：排序改为「pending/sending 在前，其余按 send_at」——pending 永不被挤出。
- 证据：`TestScheduledSendFailedRowsDoNotStarvePendingList` 在旧 HEAD 的 worktree 上红（first item = sched-failed-000），修复后绿（first item = sched-pending 且预览完整）；全量 rc=0（`gofull-e.log`）。
- 仍未做（需产品决定）：失败行 `payload_json` 仍被清空 → 列表只剩「(no subject) / 未填写收件人」，且失败行永久保留（未进清理任务）。

### 下一轮 resume

1. 定时发送失败保留 subject/to 摘要（`summary_json` 或只剥离附件 blob）与失败行保留期，属数据保留策略，需产品决定后才能落代码。
2. 第 2/4 条都是「状态与错误对管理员/用户说谎」，可各自独立修。
3. 设计级与需产品决定的项继续不碰。

## 2026-11-29 本轮进展（菜单动作 ↔ handler 对照；6 个 commit）

- 只在 DE-Bero 构建/测试并 push GitHub（2ca5683 / a2f8771 / 36931ba / 2e8703a / 951ab09 / 7270a5b），未构建镜像、未碰生产。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`api-gate.log`、`api-gate2.log`）；前端 `pnpm run check` 通过（`webcheck-b/c/d.log`）；Playwright 用 18096（旧构建）/18098（新构建）对照。
- 两个只读子代理分别审 mail-detail/邮件动作链与管理端 admin.tsx；结论已由主线程按 file:line 复核，未落代码的项见下。

### 2ca5683 / a2f8771（本段之前）
- 外部导入件按账号真实文件夹角色过滤整理动作；投递失败展示对方服务器真实拒收原因。

### 36931ba 规则附件精确运算符（后端 P1）
- 规则引擎把文件名+MIME 拼成一个字符串交给 equals/not-equals：`attachment equals invoice.pdf` 永不命中，`not-equals` 对带该附件的邮件反而为真；配 move Trash + 应用到已有邮件可整箱搬进回收站。
- 修：ruleMessage 增加 AttachmentValues（单封与批量两条路径都填），精确运算符改走 ruleAddressMatches；contains 等仍用拼接文本。
- 证据：`TestRuleAttachmentExactOperatorsUsePerAttachmentValues` 旧 HEAD 红（equals=false/not-equals=true），修复后绿。

### 2e8703a 筛选下禁用全部已读 + 回收站删除确认（前端 P1/P2）
- 星标/附件筛选下「全部已读」仍调 read-all（服务端只按文件夹），会清掉筛选之外；现在禁用并提示「清空筛选后才能全部已读」，未读筛选保持可用。
- 回收站内的删除是永久删除（行+文件+附件），确认框却与「移入回收站」同文案；单封与批量按 isTrashFolder 区分「彻底删除/无法恢复」。
- 证据：`mail-read-all-scope-regression.cjs` 新增用例旧包红（按钮仍可点）新包绿；`mail-delete-confirm-scope-regression.cjs` 旧包红新包绿。

### 951ab09 回复外部账号「已发送」里的邮件（前后端 P1）
- 根因：openReply/openReplyAll 只用 mailboxAddress 判断自己；本地导入件是**本邮箱地址**、远端直连带的是账号**显示名**，都不是外部账号地址。回复自己 Sent 里的信时 To 填成账号自己。
- 修：backend `externalRemoteMessageToMailMessage` 的 mailboxAddress 改用账号 username（空回退 Name）；前端新增 `replySelfAddresses`/`firstRecipientOutsideSelf`，把 mailboxAddress、当前邮箱、账号 username/oauthEmail 一起算「自己」；全部回复先归一化地址再比较，并处理收件人全是自己的兜底。
- 证据：`scripts/mail-reply-self.test.mjs` 3/3；Playwright 外部整理回归新增「回复 Gmail 已发送」断言（mock mailboxAddress 为本邮箱、From 为账号地址），新构建绿 To=bob@example.test。

### 7270a5b 停用主人的邮箱仍可编辑 + 已取消任务不再显示取消（后端/前端 P1/P2）
- `handleUpdateMailbox` 无条件检查当前 owner disabled：用户停用后超管连显示名都改不了（400），前端下拉还把该 owner 过滤掉显示空值。现在只有换归属才要求新 owner 启用；下拉保留当前 owner 并标注「已停用」。
- 投递队列只按 `status !== delivered` 渲染「取消」，已取消行必然 409；改为 send(pending/failed) / webhook+telegram(pending)。
- 证据：`TestAdminUpdateMailboxWhenOwnerDisabled` 旧 HEAD 红（400），修复后绿（改名 200、换归属给停用用户仍 400）。

### 子代理审计发现、本轮未落代码（按生产可达性）
1. **外部导入件的标签只写不读**：local 模式桌面详情可加标签，但 label/starred 视图 SQL 排除 `external_imap_messages`，点标签列表为空（紧凑详情已隐藏标签控件，桌面没隐藏）。最小修法：桌面沿用 compact 的判断隐藏，或让标签视图纳入导入件（改 includeExternal）。需产品口径，下一轮先做「隐藏」。
2. **外部邮件详情伪 `.eml` 附件**：无真实附件时后端造 `{id:"raw", message/rfc822}`，详情显示「不支持预览」，转发会把整封原信当附件（远端大信还会 413 让转发直接失败）。最小修法：`attachmentFilesFromMessage` 跳过 `id==="raw"`，详情把「下载原件」单列。
3. **移动到当前文件夹=假成功**：外部镜像收件箱里「移动到→收件箱」按角色解析成同一文件夹，前后端都早退，仍弹「已移动」。最小修法：前端 movableFolders 过滤当前系统角色，后端同文件夹回 409。
4. **编辑邮箱配额填 0 静默无效**：`req.QuotaMB > 0` 才写库，0=不限在这种语义下应允许，但需确认 UI 是否把空值当 0。
5. **危险操作缺确认/文案与行为相反**：模板「恢复默认」无确认；管理员 role 变更一键生效；域名删除文案称「邮箱/邮件可能受影响」，实际有邮箱直接 400。单超管可达，属安全 UX，建议下轮做 ConfirmDialog + 文案。
6. **委派管理员大量「可见但必然 403」**（编辑/停用/重置超管、改邮箱归属、系统权限组、超管专属注册开关、`admin.messages.read` 缺失时的查看按钮）：当前生产只有一个超管，不可达；记录备用。
7. 其它 P2：标签删除用精确 key 写幽灵缓存；标签 mutation onSettled 不失效详情；外部星标不推远端；`/api/admin/users` 对 mailboxes.view 返回全量权限位；概览页无 settings.view 时把开关显示成「已关闭」。

### 下一轮 resume
1. 先做 1/2/3（都是前端小改动 + 现有 mock 可复现），再评估 4/5。
2. 6/7 保持记录，不因审计报告自动落代码。

### 84de2a0 外部转发原件 + 桌面标签入口（补完本轮 1/2）
- 外部邮件无真实附件时后端合成 `id=raw` 的 message/rfc822 供「下载原件」，转发时被当普通附件下载，整封原信重复附带（远端大信 413 直接转发失败）。转发过滤 `id==="raw"`。
- 标签视图 SQL 固定 `includeExternal=false`（`mail_handlers.go:538/547`，已复核），外部导入件加标签也不会出现在标签视图；紧凑详情已隐藏标签控件，桌面补齐 `mailView !== "external"`。
- 证据：Playwright 外部整理回归新增断言（mock 同时给 raw + invoice.pdf；转发对话框必须有 invoice.pdf、不能有原始邮件.eml）。回滚转发过滤重建后红（composer 出现 原始邮件.eml + 请求 /attachments/.../raw），修复后绿；`pnpm run check` 通过。
- 上一节「子代理发现 1/2」已完成，剩 3–7。

## 2026-11-29 本轮进展（5ffa434 / f9a107d / 4a51850；菜单假成功 + 配额 + 危险操作确认）

- 只在 DE-Bero 构建/测试并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 216.2s）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化改动文件）通过。
- 红绿：Go 用例在 `git worktree add --detach /tmp/lq-red-move HEAD` 旧树上跑红；前端旧构建在 `/tmp/lq-red-ui`（HEAD 未修复版 `pnpm run build`）起 nginx（18095），新构建挂 `apps/web/dist`（18098）对照。

### 5ffa434 移动到当前文件夹/当前镜像角色不再假装成功（P2，用户可见假成功）

- 根因：单封移动的目标解析后等于当前文件夹时，`ensureFolder` 命中已有行、`externalIMAPMoveOnServer` 看到目标等于源就 return、`moveMessageMaildir` 也早退，整条链返回 200，前端弹「已移动」，邮件原地不动。外部镜像按角色解析后尤其容易撞上（Gmail 收件箱里「移动到 → 收件箱」）。
- 修：`handleMove` 在应用前按 `(mailbox_id,name)` 查目标文件夹 id，等于 `msg.FolderID` 时 409「邮件已在该文件夹中」；前端 `movableFolders` 用镜像名最后一段识别当前角色（`externalMirrorRole`），`externalMoveTargetAllowed` 增加 `currentRole` 过滤同角色目标（Gmail/QQ 的镜像收件箱/垃圾邮件/已删除）。
- 证据：`TestMoveMessageToItsCurrentFolderIsRejected`、`TestMoveExternalImportToItsCurrentMirrorFolderIsRejected` —— 旧树均 200，新树均 409 且 `folder_id` 不变；`external-organize.test.mjs` 8/8（新增镜像角色识别与同角色过滤）；`mail-external-organize-roles-regression.cjs` 旧构建红（移到菜单仍有「收件箱」，1!==0），新构建绿（收件箱消失，「已删除」保留）。另跑 menu-keyboard / mobile-actions / compact-detail / external-remote-readonly 四个既有脚本全绿。

### f9a107d 邮箱配额允许设为 0（P2，编辑保存无效）

- 根因：`handleUpdateMailbox` 用 `*req.QuotaMB > 0` 才写库。前端把 0 原样提交（编辑表单 `Number("0")=0`），接口 200、库里仍是旧配额，界面提示已保存。配额校验 `quotaMB<=0` 直接跳过、Dovecot `0M` 也按不限额，0 是合法值。
- 修：省略保留原值；`>=0` 写库；负数 400 且不改库。管理端列表/卡片配额 0 显示「不限」，两个表单标签注明「（0 为不限）」。
- 证据：`TestAdminUpdateMailboxQuotaZeroMeansUnlimited` 旧树红（2048），新树绿（0；负数 400 后仍 0）；既有 `TestAdminUpdateMailboxKeepsOmittedFields` 保持绿。

### 4a51850 模板恢复默认先确认 + 域名删除文案（P2，安全 UX）

- 模板「恢复默认」直接覆盖当前主题/正文且不可撤销，以前点一下就执行 → 改 ConfirmDialog 确认后再调 reset。
- 域名删除确认文案写「相关邮箱、别名和邮件也可能受影响」，实际域名下还有邮箱时 `handleDeleteDomain` 直接 400（`domain still has mailboxes`）→ 文案改为「仍有邮箱时无法删除，请先删除或迁移」。
- 证据：仅前端交互/文案，`pnpm run check` 通过；没有自动化交互用例（管理页 mock 依赖多，未新增 Playwright）。

### 仍未做 / 下一轮 resume

1. 管理端 role 变更一键生效（需产品决定是否加确认；超管账号受 protected 保护，当前单超管不可达）。
2. `/api/admin/users` 对只有 `admin.mailboxes.view` 的委派管理员返回所有用户的权限位/限额/2FA（默认权限组 `admin.mailboxes` 已包含 `admin.users.view`，只有自定义组才会命中；生产 0 委派，未改）。
3. 旧项仍在：stats「未读」口径含 Trash/Spam/草稿、`applyRuleToExistingMessages` 不排除 Trash/Spam、草稿并发版本校验、备份保留策略、membership / 移出回收站还原原文件夹 / 远端成功本地失败补偿。
4. 本轮复核`deliveryErrorMessage` 已在 2ca5683 落地，队列/定时失败会显示对方 4xx/5xx 首行，backlog 旧条目「errorMessage 吞掉 SMTP 原文」已不成立。

### ecb2f73 一键变更用户角色前确认（P2，安全 UX）

- 根因：用户行内「设为超级管理员 / 设为普通用户」是 DropdownMenuItem 单击直接 `quickPatch`，没有确认；提权后拥有全部管理权限，误点无从撤销。
- 修：复用 ConfirmDialog，提权/降权分别写明后果（全部管理权限 / 失去全部管理权限），确认后才提交。
- 证据：仅前端交互，`pnpm run check` 通过；未新增管理页 Playwright（需要整套 admin mock）。后端 `handleUpdateUser` 本来就要求操作者 `role=admin` 才能提权，降权受 `ensureAdminRemains`/protected 保护，本轮只补 UI 防误触。

## 2026-11-29 本轮进展（486c6d7 / 002022b / 1966c20 / d17c9f5 / 24b0b1f / 7ecdbf7 / 5f71b4e；submission 超时与重投幂等 + 定时取消双写 + 管理端守卫 + 重投回执 + 设置校验 + 队列分页）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 197.9–216.0s，install 6.4–8.1s，其余包全绿；本轮共跑四轮全量，末轮日志 `/tmp/gofull-idem.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化改动的 TS/TSX）多次通过（末次 `/tmp/webcheck-adminq2.log`）。
- 红绿：新用例复制到 `git worktree add --detach /tmp/lq-red-* HEAD` 的旧树上跑红（submission 超时、定时取消、清理、install、重投回执、Sent 移走后重投全部红），修复后同用例全绿。

### 486c6d7 DATA 正文读完后重新开始命令超时（P1，慢速上行必失败）

- 根因：`submissionSession.Data` 在读取正文之前创建 90 秒命令上下文（`submission.go:280`），正文由 `submissionDeadlineReader` 控制、最长 15 分钟（`submission.go:140-143`）。`io.ReadAll` 不检查 ctx，整封传完后 `prepareSubmittedMessage`/入队用同一个已过期 ctx 查库 → `context deadline exceeded`，客户端把 20MB 传完才收到 451，重试又是一整轮上传；15 分钟总上限对数据库阶段完全无效。
- 修：`submitSMTPMessage` 正文读完后 `context.WithTimeout(context.WithoutCancel(ctx), submissionCommandTimeout)` 重新起 90 秒预算（保留 ctx 值），数据库与入队阶段拿到完整超时。
- 证据：`TestSubmissionDatabaseWorkOutlivesUploadDeadline`（进入函数时 ctx 已过期，模拟正文吃掉预算）——旧树红 `context deadline exceeded`，新树绿且 `send_queue` 1 行。
- 未验证：没有在生产用慢速客户端传 20MB 实测；由上面的 HTTP/队列夹具覆盖。

### 002022b 定时取消状态双写冻死原生备份（P1，备份/恢复永久失败）

- 根因：`scheduled_sends` 存在 `canceled`（`markScheduledSendCanceled`、删草稿、发送循环）与 `cancelled`（手动取消 `handleCancelScheduledSend`、管理端换主人）两种拼写。`pauseNativeWork`/`pauseWork` 把未识别状态当错误 → 只要用户删过一次带定时发送的草稿，`prepareNativeDatabaseInstallation` 与 install `Prepare` 就永久 `errNativeDatabaseBackup`；`checkNativePreparedWork` 也把 `canceled` 当活跃任务。30 天清理只删 `cancelled`，`canceled` 行永远留库。
- 修：写入统一 `canceled`；`backup_native_prepare.go` 与 `internal/backup/install/materialize.go` 的终态列表、`checkNativePreparedWork` 允许列表、`cleanupStaleEvents` 全部同时接受两种拼写（已有 prepared 集合里的 `cancelled` 暂停值不受影响）。
- 证据：`TestNativePreparationAcceptsBothCanceledSpellings`（旧树红：canceled 被当活跃任务；新树绿且 pending→cancelled）、`TestScheduledSendRetentionDeletesBothCanceledSpellings`（旧树红：剩 2 行；新树只留新行）、install 夹具新增 canceled 定时行（旧树 `Prepare` 红 `restore staging is unsafe...`，新树绿）。
- 未验证：没有对真实原生备份集合跑一次完整 prepare/restore（生产 backup 地点为 0，未动）。

### 1966c20 管理端队列重试守卫 + 取消/停用确认 + 配额空值（P2/P3，UI 说假话）

- 管理端 `AdminDeliveryQueueItem` 新增 `retryable`（failed + 报文在 + 非「结果未知」），前端重试按钮改看它；以前结果未知的行也渲染按钮，点了必然 409。`TestAdminDeliveryQueueDistinguishesRetryBackoff` 新增 unknown-outcome 行（retryable=false）。
- 取消队列任务会清空 `mime_base64`（不可再重试），以前单击直接执行；改为 ConfirmDialog，并按 send（邮件被丢弃）/ webhook+telegram（通知删除）分别说明。
- 停用域名一键生效会立即停掉该域全部邮箱收信；改为确认并写明影响面（重启启用恢复）。
- 邮箱配额清空/非整数时以前静默回退 1024（或 `null` 不生效）却提示已更新；创建与编辑共用 `parseQuotaMb`，非法值直接拦下并提示「0 或正整数（0 为不限）」。
- `ScheduledSend` 类型补 `canceled`（后端两种拼写都实际存在）。
- 未验证：管理端这几处确认/校验没有 Playwright（整套 admin mock 依赖多）；`pnpm run check` 通过，逻辑均为纯前端。

### d17c9f5 同 Message-ID 重投时清掉旧投递回执（P2，状态说假话）

- 根因：`enqueueSend` 对 failed/canceled/queued 行复用同一 queue id 并替换 `recipients_json`/`mime_base64`，但按 `queue_id` 关联的 `delivery_events` 没清。上一轮 bad@ 的 `rejected` 回执继续挂在这封新信上，`applyDeliveryStatus` 会把已全部投递的重投报成 partial，队列行也显示旧收件人的拒收原因；provider 回调还会因 `external_id` 已存在被忽略。
- 修：更新成功后 `DELETE FROM delivery_events WHERE queue_id=?`，新回执由下一轮投递重新写。
- 证据：`TestResubmittedQueueRowClearsStaleDeliveryEvents`（旧树红：stale event 1 条；新树绿：0 条且 recipients_json 为新地址）。

### 24b0b1f 设置页数字字段非法值不再静默保存（P2，UI 说假话）

- 根因：`fieldNumber` 在 0/负数/非整数时回退旧值，保存仍提示「系统设置已保存」（登录有效期、Maildir 扫描秒数、刷新秒数、外部同步秒数）。用户以为 0 生效，实际旧值被写回。
- 修：`numericSettingProblem(form)` 在提交前校验当前标签页实际存在的四个数字字段，非法值拦下并指出字段名（`设置未保存` + `<字段>必须是正整数`）；`fieldNumber` 保留为缺省字段的兜底。`smtpPort` 清空被服务端写回 25 的现象未动（属端口默认值语义）。
- 证据：纯前端，`pnpm run check` 通过；未新增浏览器用例（管理页 mock 依赖多）。

### 7ecdbf7 管理端投递队列改服务端筛选 + 加载更多（P2，旧失败行不可达）

- 根因：`admin.tsx` 固定 `limit: 100` 后在浏览器里按类型/状态过滤；服务端 `page`/`limit`/`totalCount` 与 `status`/`queueType` 一直支持但没用。队列超过 100 行后更早的失败行在界面上永远看不到，空状态还会显示「暂无队列任务」。
- 修：查询移进 `AdminDeliveryQueueSection`，`useInfiniteQuery` 按当前筛选请求服务端分页（50/页），底部「加载更多」并显示「已显示最近 N 条，共 M 条」；空状态按筛选结果判断。`invalidateQueries(["admin","delivery-queue"])` 前缀失效仍然有效。
- 证据：前端 `pnpm run check` 通过；未加管理页 Playwright（整套 admin mock 依赖多，且本轮无浏览器回归）。服务端筛选/分页由既有 `delivery_queue_handlers_test.go` 覆盖。

### 5f71b4e Sent 副本被移动后同一 Message-ID 重投会重复投递（P1，收件人收两封）

- 根因：`submitSMTPMessage`/`insertSentMessageOnce` 判断「这封信是否已发出」只查本邮箱 Sent 目录。客户端没收到 250 的重投若发生在用户把 Sent 副本移到存档/回收站或删除之后，`sentMessageIDByMessageID` 查不到，去重键被当孤儿刷新，插入第二份 Sent；`enqueueSend` 看到该 Message-ID 的队列行已 delivered，又把它改回 queued，收件人收到两封。
- 修：Sent 目录没有时再按 `(mailbox_id,message_id)` 查 `send_queue` 的 delivered/queued/sending 行与「结果未知」的 failed 行（`sendQueueStateForMessage`）。命中则按已处理返回：不插新 Sent、不重新入队、不扣 SMTP 日限额；正常 failed/取消仍允许重发。
- 证据：`TestResubmissionAfterSentCopyMovedDoesNotResend`（旧树红：`resubmit created 2 copies`，队列回到 queued；新树绿：1 份、队列仍 delivered）。
- 行为变化：已投递（或结果未知）的 Message-ID 即使 Sent 副本被删/移走，再用同一 Message-ID 提交会当重投忽略；要重发请让客户端生成新的 Message-ID。

### 子代理只读审计发现、本轮未复核/未落代码（下一轮按此顺序）

1. **同一 Message-ID 重投时 Sent 副本不刷新**（子代理在仓库副本里实测，主线程未复核）：`insertSentMessageOnce` 命中 Message-ID 直接返回旧 id；失败后重投会用新正文/新收件人刷新 `send_queue`，但 Sent 里仍是第一次的正文与收件人。可达（465/587 开启、客户端编辑草稿同 Message-ID 重发），属归档失真，不重复投递。要修需「命中后更新 Sent 消息 + maildir 重写」或拒绝改内容重投。
2. ~~Sent 副本被移出 Sent 后重投会再发一次~~ → 5f71b4e 已修（按队列行识别已处理的重投，回归 `TestResubmissionAfterSentCopyMovedDoesNotResend`）。
3. **定时发送入队即标 `sent`**：`processScheduledSend` 只代表已进 `send_queue`；队列 5xx/结果未知时排期列表仍显示「已发送」，无 queue id 关联。属状态口径，需产品决定是否引入 `queued_failed` 关联。
4. ~~重投复用同一 queue 行时旧 `delivery_events` 不清~~ → d17c9f5 已修（重投前按 queue_id 清旧回执，回归 `TestResubmittedQueueRowClearsStaleDeliveryEvents`）。
5. ~~管理端投递队列仍是 100 行客户端过滤窗口~~ → 7ecdbf7 已改服务端筛选 + 加载更多。
6. ~~设置页数字字段静默回退~~ → 24b0b1f 已加前端提交前校验（四个数字字段）；`smtpPort` 清空仍被服务端写回 25，属端口默认值语义，未动。
7. **委派管理员可见但必然 403 的入口**（生产 0 委派，不可达）：开放注册/邀请/Turnstile 开关、用户身份提权下拉、权限组勾选超出自身权限项。当前只在 UI 层 gating，需按权限逐项隐藏；不因审计报告直接落代码。
8. 旧项仍在：stats「未读」口径含 Trash/Spam/草稿、`applyRuleToExistingMessages` 不排除 Trash/Spam、草稿并发版本校验、队列租约续租（单实例不可达）、membership 建模、移出回收站还原原文件夹、备份保留策略。

### 下一轮 resume

1. 复核第 1 条（失败重投时 Sent 副本不刷新），写出红绿再决定修法（更新 Sent 正文或拒绝改内容重投）。
2. 第 3 条（定时发送入队即标 sent）与第 7 条（委派管理员 UI gating）需产品口径。
3. 设计级老项继续不碰。

## 2026-11-29 本轮进展续（44008fa；启动迁移依赖库内 maildirRoot + FTS 触发器完整性）

- 只读子代理审计 SQLite 启动迁移（migrate 顺序、ALTER/索引、FTS、回填 marker），主线程复核后修 2 条；只验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 213.5s，其余包全绿；日志 `/tmp/gofull-mig.log`）。本轮无前端改动，未跑 `pnpm run check`。

### 44008fa 启动迁移忽略库内 maildirRoot、FTS 触发器缺项不重建（P2，升级/恢复后数据修复静默不执行）

- 根因 1：`migrate()` 在 `loadPersistedSystemSettings` 之前执行，`migrateInlineImageContentIDs` 与 `backfillMessageReplyTo` 用 env/默认 `MaildirRoot` 判断路径；后台改过邮箱目录的部署会把整批真实邮件判成「越界」跳过，内嵌图迁移还会写下全局 `inlineImageCIDs=v1`，之后永不重试。`TestStartupRepairUsesPersistedMaildirRoot` 旧树红：`reply_to=""`；新树绿。
- 根因 2：内嵌图迁移遇到原始文件暂时不可读（挂载未就绪/IO 错误）也写 marker。现改为记录 `deferred`，本轮不写 marker，下次启动重试。`TestInlineImageMigrationDefersMarkerUntilEveryRawFileIsReadable` 旧树红：`marker written while a raw file was unreadable`；新树绿（补文件后修回 cid + marker）。
- 根因 3：FTS 启动检查只数 `messages_fts_ai`，`_ad`/`_au` 缺失时不 rebuild；缺失期间发生的 UPDATE/DELETE 会永久留下已删除的旧词（搜索能搜到不存在的正文）。同时只检查 `cc_addrs`，缺 `bcc_addrs` 的中间态表不会重建。`TestMessageSearchRebuildsWhenAnyTriggerIsMissing` 旧树红：`hits=0, want 1`；新树绿且三种触发器齐全。
- 红绿方式：三个用例复制到 `git worktree add --detach /tmp/lq-red-mig e32cef9` 旧树跑红，修复树跑绿；相关既有用例 `TestInlineImageMigrationRepairsLegacyRows`、`TestReplyToBackfillStartupRetriesAndPreservesRows`、`TestReplyToHeaderReadIsBounded` 全绿。
- 未落代码（子代理发现、复核后判为窄窗口/需设计）：① `mailboxes_created_total` 的 ALTER 与回填不在同一事务，进程恰好死在两步之间会永久 0；② `messageReceivedAtUTC` 迁移跳过无法解析的行仍写全局 marker；③ `reply_to` 回填为每封邮件写一行 `system_settings` 标记，随邮件数线性增长；④ 升级库的 `external_imap_hidden_folders` 没有 `ON DELETE CASCADE`（新库有），删账号可能留孤儿行；⑤ 旧库回填逐行 commit，大库升级慢（生产 197 封，量级不成立）。

### 下一轮 resume（更新）

1. 复核第 1 条（失败重投时 Sent 副本不刷新），写出红绿再决定修法（更新 Sent 正文或拒绝改内容重投）。
2. 第 3 条（定时发送入队即标 sent）与第 7 条（委派管理员 UI gating）需产品口径。
3. 上面 44008fa 段列的 ①–⑤ 只在有真实触发场景时再做，不主动开新一轮迁移重构。
4. 设计级老项继续不碰。

### 路由授权只读审计（子代理，主线程复核路由与 handler）

- `POST /api/me/api-tokens/{id}` 更新 token 的 scopes/expiresAt/disabled 只凭会话，无再认证（`router_auth.go:59` → `api_token_handlers.go:144-218`）；创建路径有密码 + 限速。被盗会话可把已泄露的低权 token 升成 `*`、延长或重新启用。生产可达性：需要「会话被盗 + 已有泄露 token」，不是正常权限路径，未落代码。
- `POST /api/admin/settings` 只持有 `admin.settings.update` 就能改 `smtpHost/smtpPort/smtpUsername/smtpPassword`（`router_auth.go:250`，`settings_handlers.go:337-357`），可把全部出站邮件（含正文与收件人）导到自建 SMTP；注册/Turnstile 已是超管专属（`settings_handlers.go:412-420`），SMTP 不在其中。生产 0 委派管理员，未落代码；若将来开委派，应先补超管门槛。
- `POST|DELETE /api/admin/delivery-queue/{queueType}/{id}` 用 `admin.settings.update` 就能取消/重试任意用户的在途邮件（`router_auth.go:248-249`，`delivery_queue_handlers.go:188-231`），没有 owner/dominance 校验。同上，生产 0 委派，未落代码。
- `DELETE /api/admin/permission-groups/{id}` 没有成员/权限子集校验（`router_auth.go:188`，`permission_group_handlers.go:239-259`；update 路径有 `actorCanGrantPermissions`）。生产 0 委派，未落代码。
- 复核确认：所有受保护路由都在 `requireAuth`/`requireAPIToken` 之下；唯一未认证写入口是 `/auth-policy`（共享密钥 + constant-time）、`/open/v1/delivery-events`（HMAC + 时间窗）、登录/注册/OAuth 回调（限速/state/PKCE）；OpenAPI 没有读 scope 挂写路由，管理员路由均带 `requireAdminAccess`。

### 验证补充

- 本轮新用例额外跑 `go test -race`（`TestInlineImageMigration*`、`TestMessageSearchRebuildsWhenAnyTriggerIsMissing`、`TestStartupRepairUsesPersistedMaildirRoot`、`TestReplyToBackfill*`）：`ok ... 10.299s`。

### 附件授权只读审计（子代理，主线程复核关键路径）

- 结论：未发现跨邮箱/跨用户的附件字节泄漏。webmail GET/HEAD/`inline=1` 共用同一 handler 与同一授权链；附件 id 为 128 位随机，且查询 `JOIN messages` 后必须过 owner 或有效 `mailbox_shares`（未撤销/未退出/未过期 + `allow_attachments` + 邮件在 share scope 内）；外部导入件在 webmail 附件路由直接 404；外部账号附件要求账号 owner + 启用 + 归属邮箱 active；管理端附件下载要 `admin.messages.attachments`，OpenAPI 还要 `mail.attachments.download`；四条文件路径都校验根目录。
- 元数据两处（不涉及字节，按产品口径决定，未落代码）：① 共享邮箱 `allowAttachments=false` 时，邮件详情仍返回 `attachments` 的 id/filename/size（`mailbox_sharing.go:596-604`、`mail_handlers.go:3210`），下载会 404；② 只有 `admin.messages.read` 的委派管理员能在管理端邮件详情看到附件元数据（`admin_handlers.go:1080`），下载要 `admin.messages.attachments`。生产单用户/0 共享/0 委派，当前不可达；若将来开放共享，先决定「无附件权限是否可见文件名」。

## 2026-11-29 本轮进展（a2e10bc / b2b6160 / e6f44dc；失败重发 Sent 副本 + Token 更新再认证 + SMTP 中继超管门槛）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 203.1s，其余包全绿，日志 `/tmp/gofull-4.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 `profile.tsx`/`api.ts`）通过。
- 三个新用例另跑 `go test -race`（`TestResubmitAfterFailure*`、`TestAPITokenUpdateRequiresCurrentPassword*`、`TestSMTPRelaySettingsRequireSuperAdmin`）：`ok ... 13.089s`。
- 三个新用例都在 `git worktree add --detach /tmp/lq-red-* HEAD` 旧树上跑红，修复树跑绿。

### a2e10bc 同一 Message-ID 失败重发时刷新 Sent 副本（P2，归档失真）

- 根因：`insertSentMessageOnce` 命中同一 `(mailbox, Sent, message_id)` 直接返回旧行，`enqueueSend` 却按「用户主动重发」刷新 `recipients_json`/`mime_base64`。客户端编辑失败的草稿后用同一 Message-ID 重发，实际发出的是新正文/新收件人，Sent 里仍是第一次的收件人与正文；附件同样停留在旧集合。
- 修：队列行是 `failed`（非「结果未知」）/`canceled`、即将重新入队时，`refreshSentCopyForResubmission` 原位更新 Sent 行（subject/from/to/cc/bcc/正文/snippet/size/Reply-To/In-Reply-To/References/thread_id），附件行在同一事务里换新、旧文件提交后删除，最后 `rewriteMessageMaildir` 重建 raw（顺带推进 imap_modseq）；配额只按新旧差值校验。限额检查通过后才动 Sent，被 452 拒绝的重发不会覆盖归档。
- 证据：`TestResubmitAfterFailureRefreshesSentCopy`（旧树红：Sent subject 仍是 `first subject`；新树绿：主题/收件人/正文与 maildir raw 全部为新内容，1 份副本）、`TestResubmitAfterFailureReplacesSentAttachments`（旧树红：读不到新附件；新树绿：invoice.pdf 可下载，再次无附件重发后附件行与文件都清掉）。
- 未验证：没有用真实邮件客户端在 465/587 上做一次「5xx 失败后编辑重发」。

### b2b6160 API Token 更新路径补再认证（P1，绕过 .171 的创建门槛）

- 根因：创建 token 自 `.171` 起要求 `currentPassword`，但 `POST /api/me/api-tokens/{id}` 只凭会话。被盗会话可以把一枚已泄露的低权 token 改成 `scopes:["*"]`、延长有效期，或把 `disabled` 改回 `false`（已撤销的 token 复活），完全绕开创建路径的再认证。
- 修：scopes 变化（集合比较）、`expiresAt` 变化、`disabled true→false` 时走 `beginReauth` + `verifyCurrentPassword`（与创建/改密/2FA 共用限速）；改名、降权、禁用不需要密码。前端编辑权限弹窗与「启用」按钮补当前密码字段（未变更权限时不强制填）。
- 证据：`TestAPITokenUpdateRequiresCurrentPasswordForEscalation`（旧树红：无密码扩权 200；新树绿：401 且库中 `scopes_json` 不变；错密码 401，正确密码 200；相同 scopes 幂等保存 200；有效期变更同规则；禁用免密、重新启用要密码）。
- 顺带修正：编辑弹窗对「库里 scopes 为空、界面按 `*` 展示」的历史 token 现在初始化为 `["*"]`（以前是空数组导致保存按钮永久禁用）。

### e6f44dc SMTP 中继参数仅超级管理员可改（P1，委派部署可劫持全部出站邮件）

- 根因：`POST /api/admin/settings` 只要求 `admin.settings.update`，`smtpHost/smtpPort/smtpUsername/smtpPassword` 不在超管门槛内。委派管理员可把中继指向自建服务器，收走全站出站邮件（含正文与收件人）。
- 修：与注册入口/Turnstile 同一口径，SMTP 中继参数发生变化时要求 `role=admin`；无障碍字段仍可保存。当前端口按 `25` 归一化后比较（测试配置里 `SMTPPort` 为空、保存时会被归一化，直接用原值比较会把所有保存都误判成变更）。
- 证据：`TestSMTPRelaySettingsRequireSuperAdmin`（旧树红：委派管理员改 `smtpHost` 返回 200 且配置被改；新树绿：host/port/username/password 四种改法均 403、运行配置与 `SMTPPassword` 未变，无关字段 200，超管 200 且生效）。

### 仍未做 / 下一轮 resume

1. `POST|DELETE /api/admin/delivery-queue/{queueType}/{id}` 用 `admin.settings.update` 可取消/重试任意用户的在途邮件（无 owner/dominance），生产 0 委派；若继续做委派硬化，这是下一条。
2. `DELETE /api/admin/permission-groups/{id}` 无成员/权限子集校验（update 路径有），同上仅委派部署可达。
3. 旧项：stats「未读」口径含 Trash/Spam/草稿、`applyRuleToExistingMessages` 不排除 Trash/Spam（均需产品口径）；草稿并发覆盖；membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿（设计级）。
4. 定时发送入队即标 `sent`（需产品决定是否关联 queue id）、委派管理员 UI gating（生产 0 委派）保持记录。

## 2026-11-29 本轮进展（f6fe688 / 8b67345；文件夹语义与外部去重）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`/tmp/gofull-folder.log` 229s、`/tmp/gofull-dedupe.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过；新增用例另跑 `go test -race`（11.3s，全绿）。红绿：新用例先在 `git worktree add --detach /tmp/lq-red-folder HEAD` 旧树上跑红，修复后同树/主树绿。

### f6fe688 自建「已删除」文件夹不再永久删信 + 删文件夹拒绝级联丢邮件

- 根因①（P1 数据丢失）：`isTrashFolderName` 先调 `externalIMAPSystemRole(name)`，裸的「已删除」「Deleted」「已删除邮件」被当成回收站；而 `isSystemFolderName` 只挡 6 个英文名，API 允许创建这些中文文件夹。把邮件移进去再删 = `deleteMessageMaildirFile` + `DELETE messages`，跳过 Trash，文件与行一起消失。规则目标/移动目标也可经 `normalizeCustomFolderName` 建出这类文件夹。
- 根因②（P2 假成功）：`handleCreateMailFolder` 无同名检查，`ensureCustomFolder` 命中已有行仍返回 201；`UNIQUE(mailbox_id,name)` 区分大小写而查询用 `lower()`，`Work`/`work` 会静默复用。
- 根因③（P1/P2 级联）：删除文件夹按 SELECT → 逐封 move → `DELETE folders`，全程无事务；`messages.folder_id ON DELETE CASCADE` 会把扫描之后新到达/未搬走的行连行删掉。
- 根因④（P3 口径）：2 字搜索走 LIKE 回退，列集缺 `recipient_addr`，envelope 收件人（密送/undisclosed-recipients）搜不到。
- 修：`isTrashFolderName` 只认 `Trash` 字面名与镜像名最后一段；`isSpamFolderName` 只认 `Spam`/`Junk` 与镜像名；`normalizeCustomFolderName` 拒绝系统文件夹中英文别名；创建同名返回 409；删除文件夹改条件 DELETE（`NOT EXISTS messages`），仍有行时 409；LIKE 分支补 `recipient_addr`；前端 `isTrashFolder/isSpamFolder/isArchiveFolder` 同步只认系统名或镜像名（裸「已删除的账单」「Deleted 2024」不再显示彻底删除）。
- 证据：`folder_guard_test.go` 4 个用例在旧 HEAD 全红（永久删除 / 201 / 200 / 搜索 0 条），修复后全绿：`TestDeleteMessageInLegacyCustomFolderNamedDeletedMovesToTrash`、`TestCreateMailFolderRejectsReservedNamesAndDuplicates`、`TestDeleteMailFolderKeepsFolderWhenMessageStillReferencesIt`、`TestShortSearchMatchesEnvelopeRecipient`；`mail-folder-names.test.mjs` 3/3；既有 `TestDeleteMailFolderRelocatesMaildirFiles`、`TestCreateMailFolderRejectsDotPrefixedNames`、`TestIsTrashFolderName`、`TestIsSpamFolderName` 保持绿。
- 行为变化：不能新建名为「收件箱/已发送/草稿/归档/存档/垃圾邮件/已删除/回收站/Deleted/Bin」等的自定义文件夹（400）；同名文件夹第二次创建返回 409；删除文件夹时若仍有邮件指向它返回 409，文件夹与邮件都保留，重试即可。历史同名文件夹不自动改名，仍可读；其中的删除现在走 Trash。
- 追加（f6fe688 后的文案修正）：这三类新错误改为中文（「文件夹名称与系统文件夹冲突」「同名文件夹已存在」「文件夹里还有邮件，未删除」），前端 `errorMessage()` 按 CJK 原样展示，不再落到通用的「请检查输入内容/数据已变化」。

### 8b67345 「所有邮件」不再认领本地 Sent/Inbox 里的同 Message-ID 邮件

- 根因（P2 数据可见性）：`dedupeAnyCopy` 兜底查询只看 `(mailbox_id,message_id)`，不限制 folder。用户发给自己的外部地址（或本地 Inbox 收到同 Message-ID）时，「所有邮件」同步会把本地 Sent/Inbox 行认领并挂上 `external_imap_messages` 映射；本地列表/计数按 `NOT EXISTS` 过滤，这封信从 Sent/Inbox 消失，只在外部「所有邮件」可见。
- 修：兜底查询增加 `EXISTS (SELECT 1 FROM external_imap_folder_states efs WHERE efs.account_id=? AND efs.local_folder_id=m.folder_id)`，只复用该账号镜像文件夹里无映射的旧副本；本地普通文件夹另存一份镜像副本。
- 证据：`TestExternalIMAPAllMailDoesNotAdoptLocalCopyOutsideMirror` 旧 HEAD 红（`All Mail import adopted the local Sent copy`），新树绿（本地 Sent 行仍在、All Mail 新增镜像副本、映射指向新副本）；既有 `TestExternalIMAPAllMailFolderDeduplicatesAcrossFolders` 改为把复用副本放在镜像收件箱（真实同步形态）后仍绿，`TestExternalIMAPCrossFolderDedupeBothDirections` 仍绿。

### 已查/复核但本轮未落代码（按生产可达性）

1. 外部镜像名与用户自建文件夹精确撞名（`外部 · Gmail · INBOX`）：`externalIMAPLocalFolderName` 在 `owner==""` 时把已有普通文件夹当可复用，随后 `NOT EXISTS folder_states` 让该文件夹从 UI 与统计消失。修法需区分「旧版本遗留的镜像文件夹（无 efs 但已有邮件）」与「用户自建同名文件夹」，否则重连清理后会产生重复文件夹；属窄条件，未动。
2. 收信规则 `move` 目标文件夹删除后会 `ensureFolder` 重建同名文件夹（`handleDeleteMailFolder` 不联动规则）；需产品定义「删文件夹时删规则/改动作/保留」，未动。
3. `discoverMaildirFolders` 把 IMAP 客户端建的 `.xxx` 目录直接 `ensureFolder`，绕过 `normalizeCustomFolderName`；带点号的层级名与系统别名仍可能进入库。当前生产无此类目录，未动。
4. 本地/外部星标视图仍排除导入件：在外部 local 视图点星后，全局「星标邮件」看不到（标签入口已在外部视图隐藏，星标没隐藏）。需产品决定「星标视图包含导入件」还是「外部视图隐藏星标」。
5. `/mail/threads` 默认 LIMIT 200、无 cursor/nextCursor，`thread_id=''` 永不出现；前端未调用，当前生产 197 封，未动。
6. `received_at` 混精度（信头秒级 vs `time.Now` 纳秒）在同秒排序时倒挂，分页游标同用字符串比较故不会重复/漏页；属显示顺序，未动。
7. 空文件夹列表响应缺 `nextCursor/totalCount`（`{"items":[]}`），深链/文件夹被删时前端分页退化为「第 N 页」；P3，未动。
8. 标签计数含外部导入件而标签列表不含（UI 已隐藏外部视图标签入口，生产 0 标签）；未动。
9. `status_webhook.go` 的 outbox 终态 UPDATE 仍是 `_, _ = a.db.ExecContext`：投递成功后写 `delivered_at` 失败会被下一轮重投（最多 10 次）；生产未启用 StatusWebhook，属窄条件，未动。修法：终态 UPDATE 用 `context.WithoutCancel` + 5s 预算并检查错误记日志。

### 下一轮 resume

1. 若要继续修：优先第 9 条（webhook outbox 终态吞错，独立小改 + 取消 ctx 回归）与第 7 条（空响应形状）。
2. 第 1/2/3 条都涉及文件夹/规则语义，需先定产品口径；第 4 条需定星标视图口径。
3. 设计级与需产品决定的项（membership、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略、草稿并发、stats 未读口径）继续不碰。

## 2026-11-30 本轮进展（e0aee9f / beb0978 / e5d8419；outbox 状态写库 + 空列表形状 + inline 图片字节校验 + maildir 保留名）

- 只在 DE-Bero 构建/测试并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：每个 commit 前跑 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 233.9s / 224.5s / 233.2s）。本轮无前端改动，未跑 `pnpm check`。
- 红绿：三个新用例都复制到 `git worktree add --detach /tmp/lq-red-wh HEAD` 旧树上跑红，修复树跑绿。
- 两个只读子代理分别审「discoverMaildirFolders 新链路」与「cid 内嵌图全链路」，主线程逐条读码复核；只落能写红绿且生产可达的项，其余见下。

### e0aee9f 空文件夹列表补 totalCount + webhook outbox 状态写库失败不再静默

- 根因①：不存在的文件夹（深链/已删除）`GET /api/mail/messages?folder=X` 返回 `{items:[],nextCursor:""}`，缺 `totalCount`，前端分页退化成「第 N 页」；正常列表与外部列表都带该字段。
- 根因②：`status_webhook_outbox` 的三处终态/重试 UPDATE 用 `_, _ =` 丢弃错误。投递成功后 `delivered_at` 写失败（DB 抖动、停机时 worker ctx 已取消）→ outbox 仍算未投递，下一轮重复 POST（最多 10 次）。
- 修：空列表补 `totalCount:0`；抽出 `persistStatusWebhookOutbox` 用 `context.WithoutCancel` + 5s 预算写库并记 warn 日志。
- 证据：`TestMailMessageListUnknownFolderKeepsTotalCount`（旧树 `missing totalCount: map[items:[] nextCursor:]`）、`TestStatusWebhookLogsOutboxStateWriteFailure`（旧树日志为空；用触发器只让写 delivered_at 的 UPDATE 失败）、`TestStatusWebhookOutcomeSurvivesCanceledWorkerContext`。

### beb0978 附件 `?inline=1` 按字节验证真实图片格式（P1 加固）

- 根因：只信 `attachments.content_type`（发件人声明）。HTML/SVG 字节标成 `image/png` 时 `?inline=1` 返回 **200 + inline 处置**，只剩浏览器行为阻止它被当文档渲染；代码注释/测试宣称「SVG/HTML 一律 404」只对诚实 Content-Type 成立。
- 修：新增 `inlineImageDetectedType` / `inlineImageFileType`：声明类型必须是允许的图片类型，且读前 512 字节做 magic 识别（PNG/JPEG/GIF/WebP/BMP/AVIF）；不是真图片 → 404（普通下载仍 200 attachment）。响应 Content-Type 改用字节识别结果：发件方把真实 JPEG 标成 image/png 仍能 inline 显示（不会因严格声明比较而碎图）。webmail/admin 共用的 `serveAttachmentFile` 与外部邮箱本地 inline 分支都生效。
- 证据：`TestInlineAttachmentRejectsSpoofedImageBytes` 旧树 200（HTML 原样 inline 下发）、新树 404；同一用例断言错标真实 JPEG 仍 200 且 `Content-Type: image/jpeg`。既有 `TestInlineAttachmentFlagOnlyServesImagesInline` 的 PNG 夹具补全 8 字节签名后仍绿。

### e5d8419 IMAP 客户端建的保留名目录不再变成「点开 400」的文件夹

- 根因：`discoverMaildirFolders` 直接 `ensureFolder`，绕过 `normalizeCustomFolderName`。客户端建 `.已删除` / `.Sent Messages` 这类目录时 folders 多一行、侧栏出现第二个「已删除」，点开 `normalizeFolderNameForUser` 直接 400「文件夹名称与系统文件夹冲突」；其中的邮件已在库里但 webmail 永远读不到。名字规范化后与目录名不一致（首尾/连续空格、点开头）时还会把扫描路径指向不存在的目录。
- 修：采纳前跑同一套名称校验；校验失败或 `normalized != name` 就跳过，并按 (mailbox,name) 只记一次 warn 日志（`maildirSkippedFolders`）。
- 证据：`TestMaildirScanSkipsReservedFolderNames` 旧树 `imported=2`（把 .已删除 也采纳并导入），新树 imported=1、保留名文件夹 0 行、其中邮件不入库、正常 `.Projects` 仍被采纳；既有 adoption/dovecot 用例保持绿。
- 行为变化：客户端直接建的保留名/非法名文件夹不再出现在 webmail（IMAP 客户端仍可见），与 API 建文件夹的规则一致。

### 只读审计发现、本轮未落代码（按生产可达性）

1. **maildir 采纳是单向的（P2，主路径脏态）**：客户端删除文件夹后 `folders` 行与 messages 行永久保留（`cleanupMissingMaildirMessages` 要求父目录存在才删行），侧栏幽灵文件夹、附件 404、每 5 秒 `maildir directory stat failed` 日志。需要「目录消失 → 移回 Inbox / 标记缺失」的产品口径，未动。
2. **大小写变体目录被静默忽略（P2，窄条件）**：`.Work` 与 `.work` 同时存在时只有第一个被采纳，另一个永不导入且无日志。修法需要按目录名建模（UNIQUE 区分大小写但 ensureFolder 用 lower 查询），未动。
3. **`..Name`/首尾空格目录路径错位（P3，窄条件）**：`TrimPrefix` 只去一个点，行名 `.Name` 时 `maildirFolderPath` 再剥一次点 → 扫描路径与实际目录不符；本轮 `normalized != name` 守卫顺带挡住点开头与空格差异，不再入库。
4. **`ensureFolder` check-then-insert 与扫描器并发（P3）**：可能插出仅大小写不同的两行；扫描器有 `maildirSyncMu` 串行，窗口只在 HTTP 侧同时建同名文件夹，未动。
5. **外部账号删除残留 maildir 目录会被重新采纳（P2，需先有外部镜像目录）**：`deleteExternalIMAPLocalData` 只删 folders/efs 行不删目录；残留名为「外部 · X · 已删除邮件」的目录若被采纳，`isTrashFolderName` 会按回收站处理。生产三个外部账号均 local 且有镜像文件夹，账号删除后可能有此类残留；属账号删除路径的既有缺口，未动。
6. **cid 迁移在单封解析/附件解码失败时仍写 marker（P2 功能缺口）**：`migrateInlineImageContentIDs` 对 `parseMaildirMessage`/`contentBytes` 失败静默 continue，marker 照写 v1 → 那封邮件永久不修且无日志。只有 raw 读不到才计入 deferred；反过来永久缺失的 raw 会让 marker 永不写、每次启动全扫（生产 197 封，量级不成立）。建议 parse/decode 失败也记日志并计数，再决定 marker 语义。
7. **cid 迁移的正文重写条件过宽（P3）**：只按整封原文是否含 `content-id:` 子串决定候选，可能重写与 cid 无关的旧邮件；重写只更新 `body_html`，不更新 `body_text/snippet/size_bytes/updated_at`，也没走 `validUTF8`。
8. **迁移按 filename+size 给附件补 content_id 可能错配（P3）**：`attachments` 查询无 ORDER BY，同名同大小的两个内嵌图可能把 content_id 分配给错误的行 → 正文图片串位。生产 51 个附件，未出现。
9. **引用剥离整颗删除 cid `<img>`（P3 UX）**：alt/宽高占位/表格 spacer 一起消失，纯图片邮件转发引用块可能空白；`<a href="cid:...">`、`<source srcset="cid:...">`、CSS `image-set("cid:...")` 未剥。另：服务端 compose 仍用允许 cid 的 policy，而 `BuildMIME` 不写 Content-ID，旧缓存前端/API 调用方仍可能把 cid 带进出站邮件。
10. **raw MIME 重建不保留 Content-ID（P2，IMAP 客户端读草稿/Sent 时碎图）**：`attachmentInputsForMessageRaw` 不填 ContentID、`BuildMIME` 不写 `Content-ID`，Web 阅读器用 DB 仍正常，但 Dovecot/IMAP 客户端读重建后的 raw（草稿保存、Sent 刷新、raw 缺失重建）会看到正文 cid 引用而无对应附件头。
11. **`inlineImageSources` 用普通对象做 cid 映射（P3）**：`cid:constructor`/`cid:__proto__` 会命中原型属性产生异常 src；重复 Content-ID 后者覆盖前者；`cid:<id>` 角括号不匹配。不是 XSS，属健壮性。
12. **远端直连模式（storage_mode=remote）仍不支持下内嵌图**：remote 分支忽略 `?inline=1` 且附件转换不带 ContentID；生产三个账号均 local，不可达。
13. 旧项仍在：`applyRuleToExistingMessages` 不排除 Trash/Spam、stats「未读」口径、草稿并发版本校验、队列租约续租、membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿、备份保留策略（均需产品决定或设计级）。

### 下一轮 resume

1. 先做第 6/10 条（cid 迁移 marker 语义、raw 重建保留 Content-ID）：都是 cid 功能的完整性缺口，可各自写红绿。
2. 第 1/5 条（文件夹删除传播、外部账号残留目录）需先定产品口径；第 9 条引用剥离改为清 src 而非删整颗，属 UX 小改。
3. 其余设计级/产品决定项继续不碰。

## 2026-11-30 本轮进展（57c37bf / bb900e0 / 5b91442 / 3d54516 / 234b4cf；cid 内嵌图完整性 + 镜像目录残留）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：每个 commit 前 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1`（末次 rc=0，`internal/app` 272.0s）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过；`node --test apps/web/scripts/mail-inline-sources.test.mjs` 4/4。
- 红绿：Go 用例复制到 `git worktree add --detach /tmp/lq-red-* HEAD` 旧树跑红；前端用 HEAD 源码构建的 `dist-red` 与新构建各起 nginx（18097/18098）跑同一 Playwright。

### 57c37bf cid 迁移解析失败留痕（上一节第 6 条）

- 根因：`migrateInlineImageContentIDs` 对 `parseMaildirMessage` 与附件解码失败静默 continue，marker 照写 v1 —— 那封信的内嵌图永久修不回来、日志里也查不出是哪封。
- 修：两条失败各记一条 warn（message id / 附件名 / error），汇总日志带 `skipped`。marker 语义不变（文件本身坏了，重试不会变好）。
- 证据：`TestInlineImageMigrationLogsUnparsableMessage` 旧树红（日志为空），新树绿且 marker 仍写 v1。

### bb900e0 重建 raw MIME 保留 Content-ID + multipart/related（第 10 条）

- 根因：`buildStoredMessageMIME`（保存草稿、刷新 Sent 副本、raw 缺失重建）把内嵌图当普通附件平铺在 multipart/mixed，`BuildMIME` 从不写 Content-ID，`attachmentInputsForMessageRaw` 也不取 `content_id`。webmail 走数据库看不出来，IMAP 客户端打开重建后的草稿/已发送副本时正文 cid: 全是碎图。
- 修：raw 查询透传 `content_id`；带 Content-ID 的部件包进 `multipart/related; type="multipart/alternative"`，部件写 `Content-ID: <…>` + `inline` 处置，其余附件仍在 multipart/mixed；头值先规范化并剔除 CR/LF/尖括号；无 Content-ID 的邮件结构逐字节不变。
- 证据：`TestStoredMaildirMIMERebuildKeepsInlineImageParts` 旧树红（无 related/无 Content-ID），新树绿；同一用例把重建后的 raw 再 `parseMaildirMessage` 回来，正文 cid 与附件 ContentID 都在。

### 5b91442 删账号时清镜像文件夹 Maildir 目录（上一节第 5 条）

- 根因：`deleteExternalIMAPLocalData` 只删 `folders` 行，磁盘上 `.外部 · Gmail · 收件箱` 目录留着；`discoverMaildirFolders` 下一轮把它当 IMAP 客户端新建的文件夹重新采纳 → 账号删掉后侧栏仍挂一个永远空着的幽灵文件夹。
- 修：文件夹行确实被删（`RowsAffected>0`，即没有邮件引用）后，按 mailbox+name 解析目录并 `RemoveAll`；路径必须落在该邮箱 Maildir 下（`pathIsUnderRoot`），收件箱解析成根目录会被拒绝。重新接入（换服务器/账号/存储模式）同样清掉旧目录。
- 证据：`TestDeletingExternalAccountRemovesMirrorMaildirDirs` 旧树红（`mirror maildir directory still on disk`），新树绿（目录消失、随后 `discoverMaildirFolders` 不采纳）。

### 3d54516 引用块保留内嵌图占位 + cid 映射用无原型对象（第 9/11 条）

- 引用块以前把 `<img src=cid:>` 整颗删掉：纯图片邮件、表格 spacer 一删就是空白。现在只摘 `src`（含 cid 的 `srcset` 也清），alt/宽高保留；出站正文依旧没有 `cid:`。
- `inlineImageSources` 用普通对象做映射，Content-ID 发件人可控：`cid:constructor` / `cid:__proto__` 命中 `Object.prototype`，正文图被改写成 `function Object() {...}` 之类的垃圾 src。改为 `Object.create(null)`。
- 证据：`mail-inline-sources.test.mjs` 4/4（原样+小写别名、非图片跳过、原型键不泄漏、外部账号路由）；把 `Object.create(null)` 换回 `{}` 时原型用例红。`mail-inline-images-regression.cjs` 新增「引用块保留 alt 占位」断言：HEAD 构建红、新构建 4/4 绿。

### 234b4cf 同名同大小的内嵌图按字节匹配 Content-ID（上一节第 8 条）

- 根因：迁移只能按 filename+size 找候选（旧库没有 content_id）。两个同名同大小的内嵌图按行顺序分配 Content-ID，行序与 MIME 部件顺序相反时必错配，正文图串位。
- 修：候选先过 filename+size，再比对磁盘文件与解出的字节（路径先过附件根校验）；不一致跳过、比对失败记 warn。
- 证据：`TestInlineImageMigrationMatchesAttachmentsByContent` 旧树红（`att_x content_id="img-y@…"`），新树绿。

### 仍未做 / 下一轮 resume

1. **备份保留策略**仍是唯一「能把功能顶死」的待决项：restore 暂存目录 8 个上限、远端 `.index.json` 不随 `.age` 删除、本地 artifacts 只增不减。需先定策略（保留 N 份 / 管理端清理入口）。
2. maildir 采纳是单向的（客户端删文件夹→幽灵行 + 每 5 秒 stat 失败日志）、大小写变体目录只采纳一个：需产品口径（移回 Inbox / 标记缺失 / 按目录名建模）。
3. 剩余 cid 项：远端直连模式内嵌图与 filter（生产三账号均 local，不可达）；`<a href="cid:">`/`<source srcset>`/CSS `image-set("cid:")` 未剥（窄条件）；迁移只更新 `body_html`、不更新 `body_text/snippet`（P3）。
4. 模块 9（同步引擎）与模块 10（性能）可再开一轮真数据验证；设计级老项（membership、移出回收站还原原文件夹、远端成功本地失败补偿）继续不碰。

## 2026-11-30 本轮进展（540eb49 / bfb43c8 / 1b6b927；模块 9 子代理只读审计后修 2 条）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：`gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 217.4s）；前端 `pnpm run check` 通过。
- 子代理只读审计外部 IMAP 同步引擎（结论主线程按 file:line 复核），只落能写出红绿的两条；其余见下。

### 540eb49 引用块不再带 cid: 链接与 picture/srcset 引用

- `<a href="cid:…">` 被 DOMPurify 默认放行（默认允许 cid scheme），随引用正文出站，收件人点开是个打不开的链接；`<picture><source srcset>` 里的 cid 同样出站。现在 a/area 的 cid href 只摘地址、保留链接文字，img/source 的 srcset 含 cid 时整条去掉。
- 证据：`mail-inline-images-regression.cjs` 新增 cid 链接用例，旧构建红（引用正文含 `cid:`）、新构建 4/4 绿。

### bfb43c8 同 Message-ID 的其它账号/已发送副本不再被连带删除（P1 远端误删）

- 根因：`applyMessageDelete` 对 `(mailbox_id, message_id)` 的所有其它行逐一 `applyMessageDeleteOne`。同一封信发给两个外部地址时两个账号各导入一行、本地 Sent 也可能有一份：删 A 账号的邮件会对 B 账号的远端做 MOVE/EXPUNGE（不可逆），并把本地已发送副本搬进回收站。
- 修：只有同文件夹、映射到同一账号、或旧去重缺陷留下的普通本地副本才一起处理；映射到别的账号一律跳过；已发送/草稿/发件箱里的同 ID 邮件（`userAuthoredFolderName`）不当作重复副本。既有「同账号 INBOX + 所有邮件两份」与「批量彻底删除带旧副本」行为保留。
- 证据：`TestApplyMessageDeleteLeavesUnrelatedSameMessageIDRows` 旧树红（`local Sent copy to "Trash"`），新树绿；`TestApplyMessageDeleteRemovesExternalTwins`、`TestBulkPermanentDeleteHandlesTwinCopies` 保持绿。

### 1b6b927 拿不到 UIDVALIDITY 时不再覆盖成 0

- 根因：Outlook 的 LIST-STATUS 被拒后走逐文件夹 STATUS，单次失败该文件夹 `UIDValidity` 留 0；`syncExternalIMAPFolder` 的 upsert 无条件写 `uid_validity=excluded.uid_validity`，把库里非 0 值覆盖成 0。之后墓碑集合恒空（删过的信会回来）、pending 重试选不中、`uidValidityChanged` 永远 false（真变更时游标卡死、新邮件漏导），不可自愈。
- 修：服务器没给出 UIDVALIDITY 时沿用库里已知值，下游（墓碑/pending/变更检测/upsert）全部一致。
- 证据：`TestSyncKeepsKnownUIDValidityWhenServerOmitsIt` 旧树红（`stored uid_validity=0`），新树绿。

### 子代理只读审计已复核、本轮未落代码（按严重度）

1. **UIDVALIDITY 变更后旧映射行不清**：同一 `(account, remote_folder)` 同时存在旧/新 uid_validity 两行，`externalIMAPPrimaryMapping`/`handleExternalIMAPMarkRead` 的 `LIMIT 1` 取到旧行，MOVE/DELETE/SetRead 会用旧 UID 作用到新空间里另一封信上。需在 UIDVALIDITY 变更时清旧映射（或全部读写路径带 uid_validity 过滤），属同步引擎改造，需设计。
2. **UIDVALIDITY 变更 + 文件夹 >100 封会重复入库**：`externalIMAPSyncMaxPerRun=100`，变化那轮只去重前 100 封，下一轮 `uidValidityChanged=false` 后 101 封起按新 UID 再插一份。与第 1 条同一改造面。
3. **maildir 文件消失→删行不写墓碑→prune 归零游标→整文件夹重扫**：用户在其它 IMAP 客户端删掉镜像文件夹里的信会先删文件；`cleanupMissingMaildirMessages` 只删行不记墓碑，下一轮 prune 删映射并把 `last_uid` 置 0。需要「文件消失 = 用户删除」的口径（可参考 `applyMessageDeleteLocal` 写墓碑）。
4. **远端子文件夹名含 `/` 时镜像目录被拆成多级 `MkdirAll`**，中间层被 `discoverMaildirFolders` 采纳成幽灵文件夹；删掉后每 5 秒又被建回来。修法：镜像名在 `externalIMAPLocalFolderName` 处替换 `/`（会影响已有映射的文件夹名，需迁移策略）。
5. 设计取舍（非缺陷）：同步是只增不减的镜像，远端删除/归档不回写本地，外部视图计数会随时间偏离服务端；没有 UID 对账路径。

### 下一轮 resume

1. 第 1/2 条（UIDVALIDITY 映射清理 + 变化轮去重）一起做，是本轮唯一「会造成远端误删/重复入库」的剩余面。
2. 第 3 条需先定「maildir 文件消失」的口径；第 4 条需要镜像文件夹改名迁移方案。
3. 备份保留策略（restore 暂存 8 个上限、远端 `.index.json`、本地 artifacts）仍是待决项。

## 2026-11-30 本轮进展（UIDVALIDITY 变更后的映射清理与跨轮重扫去重）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 227.6s，复跑日志 `/tmp/gofull-uidv3.log`）。
- 红绿：三个新用例复制到 `git worktree add --detach /tmp/lq-red-uidv HEAD` 旧树上跑红（stale mappings 101≠0；primary 取到 7/42；SetRead 收到 [41 99]；另把 stale 断言去掉后 rescan 第二轮 imported=1，即重复入库）。

### c1e9b41 UIDVALIDITY 变更：清旧 UID 映射/墓碑 + 跨轮重扫去重 + 远端操作只认当前 UID 空间

- 根因①（P1 远端误操作）：UIDVALIDITY 变更只重置 `last_uid` 并清 pending，`external_imap_messages` 里旧 UID 空间的行原样保留；`externalIMAPPrimaryMapping`、标记已读、已读状态回写都只按 `remote_folder` 取映射，新旧同 UID 并存时按行序可能取到旧行，MOVE / EXPUNGE / STORE 会作用到新空间里编号相同的另一封信。
- 根因②（P2 重复入库）：变化轮 `uidValidityChanged=true` 才按 Message-ID 去重，但单轮上限 100 封；文件夹 >100 封时第 101 封起在下一轮（`uidValidityChanged=false`）按新 UID 再插一份本地行（旧树实测 rescan run 2 imported=1）。
- 修：变化时在同一事务里删该文件夹旧 uid_validity 的映射与墓碑，并写 `external_imap_folder_states.rescan_uid_validity=<新值>`（启动迁移 `ALTER TABLE` + 新建表同列 + PG/MySQL fresh schema）；重扫跨轮期间一直按 Message-ID 去重，直到某轮未被每轮上限截断、也没因配额/取信失败停下才清标记。远端操作侧再兜一层：`externalIMAPPrimaryMapping` / `externalIMAPDeleteMapping` / 本地模式标记已读 / `externalIMAPSyncReadStateNow` 只挑 UIDVALIDITY 与 folder_states 一致的映射（映射或 folder 状态为 0 时按未知处理，保持旧行为）；只剩旧行时移动返回 502「外部邮件同步状态已变化，请稍后重试」而不是假装成功。
- 证据：`TestUIDValidityRescanKeepsSingleCopyAcrossRuns`（101 封 → 变化后两轮重扫 imported=0、messages 仍 101、旧映射与旧墓碑 0、标记 8→0、末封映射 8/301）、`TestPrimaryMappingIgnoresStaleUIDValidity`（7/42 与 8/17 并存取 8/17；只剩旧行返回 nil）、`TestReadStateSyncSkipsStaleUIDValidity`（SetRead 只收到 99，不再带旧 41）、`TestExternalIMAPRescanColumnAddedToLegacyDatabase`（删列模拟旧库 → migrate 补回）。旧树前三项全红。
- 行为变化：UIDVALIDITY 变更后重扫期间，尚未重挂映射的导入件暂时按「无远端映射」处理（移动/删除只做本地），重扫到它会按 Message-ID 复用本地行并挂上新 UID；邮件不会因此消失。
- 残余风险（历史数据，未在生产验证）：旧版本经历过 UIDVALIDITY 变更且文件夹 >100 封时，第 101 封起可能只有旧 UIDVALIDITY 的映射行、没有新行。新代码对这类邮件拒绝远端 MOVE/EXPUNGE（返回「外部邮件同步状态已变化」）而不是用旧 UID 乱操作，但也没有自愈路径——需要一次触发重扫（如再发生 UIDVALIDITY 变更或手动清 folder_states）。是否加「启动时发现同文件夹跨 uid_validity 映射就重扫一次」的自愈，需要先确认真实账号有无此形态（生产只读查询需用户授权）。
- 未验证：没有真实账号上触发一次 UIDVALIDITY 变更（需要远端重建索引，不做破坏性实验）；状态机由上面的 101 封跨轮用例覆盖。

### 下一轮 resume

1. 模块 9 第 3 条：maildir 文件消失→删行不写墓碑→prune 归零游标→整文件夹重扫（用户在其他 IMAP 客户端删信会回来）。需先定「文件消失 = 用户删除」口径。
2. 第 4 条：远端子文件夹名含 `/` 时镜像目录拆成多级、中间层被 `discoverMaildirFolders` 采纳成幽灵文件夹；改名需要迁移方案。
3. 备份保留策略（restore 暂存 8 个上限、远端 `.index.json`、本地 artifacts）仍是待决项。
4. 其余设计级/产品决定项照旧不碰。

## 2026-11-30 本轮进展（a5b45d1 / 4250ca9 / 04f63ca；同步清理墓碑、游标持久化、访问地址默认端口）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：每个 commit 前 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`golog/full-cleanup.log`、`full-cursor.log`、`full-port.log`）；本轮无前端改动，未跑 `pnpm check`。
- 两个只读子代理分别审「列表/搜索/线程」与「设置页」，结论由主线程按 file:line 复核；只落能写红绿的三条（模块 9 两条是主线程自己按 resume 清单做的）。

### a5b45d1 IMAP 客户端删信时给外部导入件留墓碑（模块 9 第 3 条）

- 根因：用户在第三方 IMAP 客户端删掉镜像文件夹里的信 → Dovecot 只删 maildir 文件 → `cleanupMissingMaildirMessages` 删 `messages` 行，但 `external_imap_messages` 里没有外键、映射留成孤儿，也没有墓碑。下一轮 `pruneOrphanExternalIMAPMessages` 看到孤儿映射把该文件夹 `last_uid` 归零重扫，同一封信被当成「没导入过」拉回来（删掉的信过几秒自己回来），且每删一封都触发一次整文件夹重扫。
- 修：条件删除成功后先 `recordExternalIMAPDeletion`（与 `deleteMessage` / `applyMessageDeleteLocal` 同一语义：写远端 UID 墓碑 + 摘映射），再删附件、推进 modseq。放在 `RowsAffected>0` 之后，避免把扫描窗口里刚被移走的活邮件误判成删除。
- 证据：`TestMaildirCleanupTombstonesDroppedExternalImport` —— 旧码墓碑 0 行（红），新码墓碑 1 行、映射 0 行、`last_uid` 保持 42（prune 不再归零）。既有 `TestMaildirSyncDeletesMissingMessage`、`TestRecordExternalIMAPDeletionLeavesTombstone`、`TestPruneOrphanExternalIMAPResetsOnlyAffectedFolder` 保持绿。
- 行为变化：IMAP 客户端在镜像文件夹里删掉的导入件不会自动回来（与网页永久删除一致）；远端该邮件仍在，UIDVALIDITY 变更后重扫才会重新出现。

### 4250ca9 同步预算用尽后游标仍要落库并留痕

- 根因：`syncDueExternalIMAPAccounts` 给每个账号 2 分钟预算；扫到一半预算用尽是正常路径（界面显示「同步时间用尽，剩余邮件下一轮继续」），但游标 upsert 跟着调用方 ctx 且错误被丢弃 —— ctx 过期时本轮已推进的 `last_uid` 整段丢失，下一轮从旧位置重扫；写失败也完全没有日志。
- 修：抽出 `saveExternalIMAPFolderState`，用 `context.WithoutCancel` + 5s 预算写库，失败记 warn（account/folder/last_uid）。
- 证据：`TestExternalIMAPFolderCursorSurvivesSyncDeadline`（旧码业务账号下 `sql: no rows`，新码 123/7 落库）、`TestExternalIMAPFolderCursorWriteFailureIsLogged`（旧码日志为空）。UIDVALIDITY 相关的 `TestUIDValidityRescan*`、`TestSyncKeepsKnownUIDValidity*`、pending fetch 三例保持绿。

### 04f63ca 访问地址带默认端口不再锁死所有写请求（模块 6，子代理发现）

- 根因：管理员把「访问地址」写成 `https://mail.example.com:443` 时旧代码把 `:443` 原样存库；CSRF 守卫拿浏览器 Origin（永远省略默认端口）逐字比较，之后所有带 Origin 的写请求（含 `/api/auth/login`）403，DB 值启动覆盖 env、重启不自愈 —— 与 `.176` 结尾斜杠那次锁死同类。
- 修：保存时 `publicBaseURLOrigin` 去掉 443/80 默认端口（非默认端口保留，IPv6 保留方括号）；`originMatchesHTTPOrigin` 比较前按 scheme 补齐缺省端口，老配置里已存的 `:443` 也能登录。
- 证据：`TestSettingsNormalizesDefaultPortInPublicBaseURL`（旧码存 `https://…:443`、同源登录 403；新码存无端口地址、同源登录放行、`:8443` 仍保留且只认带端口的 Origin）、`TestCrossSiteGuardAcceptsLegacyBaseURLWithDefaultPort`（旧码 403）。

## 2026-11-30 本轮续（9fd672b / f2cb61a；2FA 响应形状 + 邮箱主机名校验）

- 门禁：同上（`golog/full-me.log`），本轮仍无前端改动。

### 2FA 响应与 GET /api/me 同形（模块 6，子代理发现）

- 根因：个人页「启用/关闭双因素」`qc.setQueryData(["me"], data)` 整体替换缓存，而 `/api/me/2fa/{enable,disable}` 只回 `{user}`（`loadUserAuthByID` 不填 `avatarUrl`，也没有 `preferences`）。启用/关闭 2FA 后头像立刻变回字母占位、「默认显示远程图片」偏好回到关闭，直到下次重新拉 `/api/me`。
- 修：抽出 `respondMePayload`（`user` 带头像 URL + `preferences`），`handleMe` 与 2FA 的四个响应点共用。
- 证据：`TestTwoFactorResponsesMatchMePayload` —— 旧码 enable 响应 `user.avatarUrl` 为空（红）；新码 enable/disable 响应都带头像 URL 与 `preferences.showRemoteImages=true`。既有 `TestEnablingTwoFactorRevokesOtherSessions`、`TestAvatarUploadServeAndDelete` 保持绿。

### 邮箱主机名保存时校验格式（模块 6，子代理发现）

- 根因：`publicHostname` 只做 `normalizeHostname`（去 scheme/路径），`mail.example.test:25`、带空格/`@`/中文/空标签的值都能落库并提示已保存。该值直接进 EHLO、出站 `Message-ID: <…@host:25>` 与域名管理页的 DNS 记录名，问题要到收件方退信才暴露。
- 修：新增 `publicHostnameProblem`，保存时拒绝端口冒号、路径分隔符、空白、`@`、非 ASCII 与空标签（253 字符上限）；IP 字面量（内网部署）与下划线主机名仍放行。
- 证据：`TestSettingsRejectsHostnameWithPortOrSpaces` —— HEAD 旧树上 `mail.example.test:25` 返回 200（红），新码 5 个非法值全 400 且配置未变、正常域名与 `192.0.2.10` 仍 200。

### 5c45fa5 列表页码随后端页数收缩复位（模块 3，子代理发现）

- 根因：末页批量删除（或另一端删信后自动刷新）让 infinite query 的 `pages` 变短，而 `messagePageIndex` 留在旧值；`currentMessagePage = messagePages[index] || messagePages[0]` 回退去渲染第 1 页，页脚却按旧索引算 → 「31–30 / 30」「2 / 1」，第 2 页起重复第 1 页内容，`hasNextMessagePage` 因 `pages[0].nextCursor` 非空而永远可点。
- 修：新增 `lib/mail-pagination.ts` 的 `clampPageIndex`（`pageCount<=0` 时保持原索引，避免切筛选/首屏加载把页码清零），`messagePages.length` 变化时用它夹住索引；`MailPagination` 渲染页脚也按夹过的索引算范围，收缩到 effect 生效之间不再闪出矛盾数字。
- 证据：`apps/web/scripts/mail-pagination-clamp.test.mjs` 4/4（页数 2→1 归 0、无 pages 不清零、负数/NaN 归 0、「1–30 / 30」）；`pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过（`golog/web-pagination.log`）。
- 未验证：没有端到端浏览器用例（要 mock 两页数据再触发删完末页）；索引收缩由纯函数用例与页脚算术用例锁定。

### 5140574 深链/会话面板打开未读邮件补标已读（模块 3，子代理发现）

- 根因：深链（Telegram 推送「打开邮件」）与会话面板直接 `setSelectedId`，绕过 `openMessage` 的「列表行未读 → markRead」分支；那条路在 `allMessages` 里找不到行对象，正文读完角标不减、刷新后仍未读。
- 修：详情加载后按服务端 `isRead` 补一次 mark-read（外部本地件走 `markExternalRead`），同一 id 只补一次（失败不自动重试，切走再回来会重试）；共享只读邮箱（`canOrganizeSelectedMailbox=false`）与远端直连且关闭同步已读状态（`externalReadStateWritable=false`）时不发。
- 证据：`apps/web/scripts/mail-deeplink-read-regression.cjs`（mock 列表不含目标邮件，深链打开未读详情）——HEAD 旧构建 `mark-read` **0 次**（红），新构建 **1 次** 且随后打开列表里的已读邮件不重复发（3/3 绿）；`pnpm run check` 通过。
- 未验证：没有在生产用真实 Telegram 深链点一次（会改真实邮件已读状态）；外部账号深链补标只由同一段受 `externalReadStateWritable` 保护的代码覆盖。

### 子代理发现、本轮未落代码（按生产可达性）

1. ~~列表页码不随后端页数收缩复位~~ → 5c45fa5 已修（见上）。
2. ~~深链/会话面板打开不在当前页的邮件不标已读~~ → 5140574 已修（见上）。
3. **Inbox 筛选期间新邮件通知被抑制（P3）**：`isPlainInboxView`（`mail.tsx:556/605-615`）只看 folder+query，忽略 `mailFilter`，选「星标/有附件」后新邮件不触发声音/toast/系统通知，清掉筛选才补发。修法：`isPlainInboxView` 加 `mailFilter === "all"`，或通知固定用不带 filter 的 probe。
4. **`/api/mail/threads` 静默 200 条截断（P3，仅 API）**：`mail_handlers.go:463-495` 无 `nextCursor/totalCount`，Web UI 未调用；需要时按 `(received_at,id)` keyset 分页。
5. **委派管理员的设置面（生产 0 委派，不可达）**：`linuxDoSSOEnabled`/`linuxDoRegistrationEnabled`/`linuxDoClientId`/`linuxDoClientSecret`、`turnstileSiteKey/SecretKey`、`twoFactorEnabled`、`externalImapAllowPrivateHosts` 不在 `.196` 那批超管门槛里；只持 `admin.settings.update` 的人可开第三条注册通道、关全站 2FA 或打开内网 IMAP。前端这些开关也没按 `isSuperAdmin` 隐藏（改动后整表保存 403，其它字段一起丢）。需要先把「哪些设置必须超管」定成完整清单再一次性加门槛。

### 下一轮 resume

1. 先做上面第 1/2/3 条（都是前端小改，配 Playwright 红绿；第 3 条与已有通知探针逻辑相邻，注意别把「后台标签页不轮询」改回去）。
2. 第 4 条只在需要 `/threads` 分页时做；第 5 条等委派场景或用户明确要求再动。
3. 设计级老项（membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略）继续不碰。

## 2026-11-30 本轮进展（5cc2536 / 8b6446c / aaa5432 / f6fee21；筛选通知 + 定时发送 P0 + 外部账号编辑 + 收件人分隔）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化改动文件）通过；后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 227.4s）。
- 两个只读子代理分别审「外部 IMAP 账号设置」与「写信/草稿/定时发送」，主线程逐条读码复核；只落能写出红绿的三条（另加一条自己发现的筛选通知）。

### 5cc2536 收件箱带筛选时新邮件仍会通知（模块 3）

- 根因：`isPlainInboxView` 只看 folder/query；选中「星标/有附件」筛选后仍当纯收件箱，通知源取筛选后的列表（新邮件不满足条件、不在里面），同时不启用不带筛选的探针 → 筛选期间没有声音/toast/系统通知。
- 修：条件补 `mailFilter === "all"`，筛选时回退到不带 filter 的收件箱探针。
- 证据：`apps/web/scripts/mail-filter-notification-regression.cjs` 旧构建红 2/2（探针 0 次、无通知），新构建 4/4 绿。

### 8b6446c 定时发送每次都被 DisallowUnknownFields 打成 400（P0，分支回归）

- 根因：前端写信窗口的 SendPayload 始终带 `clientToken`（/mail/send 的幂等键），而 `/mail/schedule-send` 的请求结构体没有该字段；`decodeComposeJSON` 用 `DisallowUnknownFields`，每次定时发送都 400，界面只显示「定时发送失败 / 请检查输入内容后重试」。生产 `.207` 不含该改动，线上未受影响。
- 修：结构体显式接收并忽略（排程按「邮箱 + sendAt + payload」去重，不消费该键）。
- 证据：`TestScheduleSendAcceptsClientToken` 旧码 400，新码 201 且 pending 行=1。

### aaa5432 OAuth 外部账号改名称/存储模式必然 400（P2 回归）

- 根因：OAuth 账号的 host/username/port 输入框是 `disabled`（凭据只能走「重新授权」），FormData 不收集 disabled 控件，保存时得到空串；后端 normalize 先报 `host is required` → 改名、切存储模式、改「同步已读状态」全部 400，前端只显示通用错误。
- 修：三个字段回退到账号已存值；顺带同步历史 `failed` 徽章中文化（「同步失败」）、OAuth 回跳 toast 改为「外部邮箱授权成功」（重授权不再被误报成新增账号）。
- 证据：`apps/web/scripts/profile-external-edit-regression.cjs` 旧构建 POST `host=""`（红），新构建 host/username/port 与账号一致且弹窗关闭（绿）。

### f6fee21 收件人全角分号/顿号 + 分别发送按地址去重 + 发送数量提示（模块 5）

- 根因①：`splitEmails` 只认 `,` `;` `，`；中文「；」「、」分隔的整串被当成一个地址，后端按无效地址静默丢弃 → 少发收件人但提示发送成功。
- 根因②：`separateRecipientPayloads` 按原始字符串去重，To 写「张三 <a@x>」、Cc 写「A@x」会给同一个人发两封（后端对单封内重复地址是会合并的）。
- 根因③：分别发送中途失败后重试，toast 按 `payloads.length` 报数量，实际只补发剩余；改为按本次实际发送数，全部已发过时提示「没有需要重新发送的收件人」。
- 修：`splitEmails` 移入 `lib/compose-recipients.ts` 并补全角分隔符；`recipientKey` 按尖括号内地址小写去重；toast 用 mutation 返回的实际发送数。
- 证据：`compose-recipients.test.mjs` 4/4（旧树 2 红）；`compose-lifecycle-regression.cjs`、`compose-async-regression.cjs` 15/15、`mail-compose-draft-attachments-regression.cjs` 全绿。

### 子代理发现、本轮未落代码（按优先级）

1. **分别发送 + 定时**：`draftId` 只挂第一条，删草稿只取消第一条排程，其余到点照发。需要 batch id 或「按草稿取消整组」的 schema/设计。
2. **草稿附件缺失导致草稿打不开**：`Promise.all` 任一附件 404 整封失败，弹「打开草稿失败」；应部分加载并在附件区提示。
3. **发送成功但响应丢失后改正文重试永久 409**：`clientToken` 幂等键同一会话不轮换，改过内容后无法重发，只能关窗重开（会重复发）。
4. 文件夹显隐弹窗在文件夹列表加载失败时仍可保存空数组，会清空隐藏设置/排序（窄条件）。
5. 旧待决项与设计级（membership、移出回收站还原原文件夹、备份保留策略、stats 未读口径、规则应用到已有邮件不排除 Trash/Spam）不变。

### 下一轮 resume

1. 先做上面第 2 条（前端部分加载 + 提示，最容易写红绿）；第 3 条需要定幂等键轮换语义。
2. 第 1 条需要 `scheduled_sends` 批次关联，属 schema 设计，先给方案。
3. 设计级/产品决定项继续不碰。

### 本轮追加：5ed0ea9 测试作用域/语言锁定 + b8b8a52 文件夹显示保存守卫

- `node --test apps/web/scripts/*.test.mjs` 之前有 4 条长期失败（与本轮功能无关）：backup-ui 仍在断言英文/繁体译文与英文按钮/周期文案（语言锁定后词表已删），admin-mailbox 的 vm 只抽 `CreateMailboxDialog` 漏了 `parseQuotaMb`。已改为中文断言、把 `parseQuotaMb` 带进 vm 作用域；**74/74 全绿**。
- 文件夹显示弹窗在 `/mail/external-accounts/{id}/folders?all=1` 失败时仍可点保存，会把隐藏设置与排序清空；现在要求 `folders.isSuccess` 且列表非空。`profile-external-edit-regression.cjs` 新增断言（新构建 3/3 绿）。

### 本轮最终门禁

- 后端：`gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 227.4s）。
- 前端：`pnpm run check` 通过（多次构建）；`node --test apps/web/scripts/*.test.mjs` 74/74；Playwright：filter-notification 4/4、profile-external-edit 3/3、compose-lifecycle、compose-async 15/15、draft-attachments、mobile-actions、menu-keyboard 6/6、compact-detail 3/3、external-organize-roles、external-remote-readonly、empty-state 2/2、read-all-scope 4/4、delete-confirm、optimistic-rollback 全绿。

## 2026-11-30 本轮进展（ebf90a2 / 9943aee；草稿缺附件 + API 文档分页口径）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 3 个改动文件）通过并产出 `apps/web/dist`；`node --test apps/web/scripts/*.test.mjs` 74/74；新 Playwright 脚本旧构建红 3/3、新构建 3/3 绿；既有 compose 回归全绿（lifecycle 9/9、draft-attachments 1/1、compose-async 15/15）。本轮无 Go 改动，未跑后端全量。

### ebf90a2 草稿里缺一个附件不再让整封草稿打不开（上一轮 resume 第 2 条）

- 根因：`openDraft` / `openForward` 都走 `attachmentFilesFromMessage` 的 `Promise.all`；任一附件下载 404（恢复不完整、磁盘清理）就整条链抛错，界面只弹「打开草稿失败」——正文、主题、其余附件全都打不开，用户也没法把坏附件去掉再发。
- 修：`attachmentFilesFromMessage` 改 `Promise.allSettled`，返回 `{files, missing}`；成功附件进编辑器，失败只记文件名。`ComposeDraft` 增加 `missingAttachments`，编辑器在附件区上方常显「N 个附件无法加载，发送时不会包含：…」（`role=alert`，用户重新添加同名文件后自动消失），发送/定时确认框的 `buildSendWarnings` 也会带同一句。转发走同一路径：个别附件取不到时仍打开编辑器并明确提示，而不是整封转发失败。
- 证据：新脚本 `apps/web/scripts/mail-draft-missing-attachment-regression.cjs`（mock：草稿两个附件，`att_gone` 404）。HEAD 旧构建（vite build 于 `/tmp/lq-red-draft`，nginx 18097）红 3/3：编辑器不打开；另用临时脚本断言旧构建确实出现「打开草稿失败」toast 且无对话框（`red-check-draft.cjs` 1/1）。新构建（18098）3/3 绿：编辑器打开、正文在、`invoice.pdf` 在、提示含 `gone.pdf` 不含 `invoice.pdf`、发送确认框含「发送时不会包含」。脚本支持 `DEBUG_PAGE=1` 失败时打印页面文本。
- 行为变化：缺附件的草稿/转发现在可以打开并编辑；缺件以红色提示与发送确认警告呈现，不会被静默带上或静默丢弃。
- 未验证：没有在真实恢复不完整的实例上打开一次历史草稿；浏览器用例走 mock API + 真实前端构建。

### 9943aee docs(API): 域名/邮箱列表分页与管理端权限口径

- `docs/API.md` 写 `/domains`、`/mailboxes`「一次性返回所有，不分页」，实际 `handleOpenAPIListDomains/ListMailboxes` 早就是 `limit` 默认 50（最大 100）+ `nextCursor`/`cursor`，按名称/地址排序；`openapi.json` 本来就带 Limit/Cursor，只有 Markdown 文案漂移，脚本按文档写会只拿到前 50 条。
- 同文件写「管理端要求 role=admin」，实际 `requireAdminAccess` 只要求持有任一 `admin.*` 权限（委派管理员可用）；少数路由才是 `requireSuperAdmin`。已改成实际口径并注明超管专属仍存在。
- 证据：逐行对照 `parseOpenAPILimit(...,50,100)`、`encodeOpenAPIListCursor`、`ORDER BY name/address`、`userHasAdminAccess`、`router_auth.go` 的 `requireSuperAdmin`；`git diff --check` 通过。纯文档，无代码改动。

### 仍未做 / 下一轮 resume

1. 「分别发送 + 定时」的 `draftId` 只挂第一条排程，删草稿只取消第一条——需要 `scheduled_sends` 批次字段/唯一键，先给 schema 方案再动。
2. ~~`clientToken` 幂等键同一写信窗口不轮换：发送响应丢失后改正文重试会 409「已被不同请求使用」，提示语是英文并被前端吞成通用错误~~ → 5bc0bbb 已把 webmail 的 409 改成可操作中文提示；「按键轮换/按内容散列派生」仍属语义决定，未改。
3. 老待决项：`applyRuleToExistingMessages` 不排除 Trash/Spam、stats「未读」口径、规则删除文件夹联动、备份保留策略（restore 暂存 8 个上限、远端 `.index.json`、本地 artifacts）、草稿并发版本校验。
4. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿。

## 2026-11-30 本轮进展（5bc0bbb；标签视图一致性 + 写信幂等提示 + 性能审计）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`/tmp/gofull-label.log`，12 个包全绿）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过。
- 两个只读子代理分别审「标签/星标/批量」与「性能/索引」，结论由主线程按 file:line 复核；只落能写出红绿的项，其余按生产可达性记在下面。
- 红绿：Go 用例在 `git worktree add --detach /tmp/lq-red-label HEAD` 旧树跑红；前端用旧源码 `pnpm run build` 的 dist（18097）与新构建（18098）跑同一 Playwright。

### 5bc0bbb 外部导入件不再能打标签（模块 4，P2 一致性）

- 根因：`handleAddMessageLabel` / `handleRemoveMessageLabel` 走 `loadMessageForRequest`，不排除 `external_imap_messages` 映射；标签视图 SQL 按设计 `NOT EXISTS` 排除导入件，而 `labelsForMailbox` 的计数不过滤。外部视图右键菜单的 `canManageLabels` 没有像详情页（`mailView !== "external"`）那样 gate，于是给导入件打标签会返回 200：行上有色点、点标签视图 0 封、侧栏计数却 ≥1。
- 修：新增 `messageIsExternalImport`，单封加/删标签接口对导入件一律 404（与 `handleMailMessage` 同一口径，后者也改用该 helper）；`MessageContextMenu` 的 `canManageLabels` 补 `mailView !== "external"`。
- 证据：`TestLabelingExternalImportIsRejected` —— 旧树 `code=200`，新树加/删均 404 且 `message_labels` 0 行；同一用例断言本地邮件仍 200 且 1 行（守卫不误伤）。`mail-external-organize-roles-regression.cjs` 新增「外部视图右键无标签分组 / 无标签项」：旧构建红（`1 !== 0`），新构建绿（整套仍绿）。
- 未验证：没有在真实 Gmail/QQ 导入件上右键点一次标签（不做真实邮箱写操作）；接口与菜单两层都由上面的用例覆盖。

### 5bc0bbb 写信幂等键冲突改为可操作中文提示（模块 5，P2 UX 死路）

- 根因：写信窗口整个生命周期只用一个 `clientToken`。发送成功但响应丢失后，用户改了正文再点发送，同一个键与上次内容不一致 → 409 英文 `Idempotency-Key was already used with a different request`，前端 `errorMessage()` 对英文 409 统一吞成「数据已变化，请刷新后重试」——用户无论怎么点都发不出去，也没有任何提示指向「已发送」。
- 修：`reserveOpenAPISendIdempotency` 改用哨兵错误（`errIdempotencyKeyReused` / `errIdempotencyKeyInProgress`）；webmail `/mail/send` 映射成中文可操作提示（关闭写信窗口重开后再发、或到「已发送」确认上次结果）；OpenAPI `/send` 仍返回英文原文，避免改变脚本契约。
- 证据：`TestWebmailSendIdempotencyConflictIsActionable` —— 同内容重放 200 且同一封；改主题 409 且文案含「写信窗口」、不含 `Idempotency-Key`；幂等键仍 1 行、Sent 副本仍 1 份。旧树红（英文文案）。
- 未验证：没有在生产用真实写信窗口制造「响应丢失后改正文重发」；由 HTTP 用例锁定。

### 5bc0bbb 批量操作按服务端实际处理数报数（模块 4，P3 假成功）

- 根因：`runConfirmedBulkAction` 成功分支按 `ids.length` 报「已处理 N 封邮件」，完全忽略响应里的 `updated` 与 `missing`。`missing` 是提交时已不在库里的 id（另一端删了信、同步把它移走），用户会以为全部成功；`updated` 与勾选数不一致时也无从发现。
- 修：成功提示改用 `result.updated`；`missing.length > 0` 时追加「另有 N 封已不存在，可能已在其它客户端删除」。
- 证据：`mail-failure-injection-regression.cjs` 新增 `bulk-missing-items-are-reported`（mock `updated:1, missing:[A]`）——旧构建红（等不到「已不存在」），新构建 4/4 绿；`pnpm run check` 通过。
- 未验证：没有在真实多端场景（手机删信 + 网页批量）复现一次；由 mock 响应形状与生产 `missing` 字段语义覆盖。

### 5bc0bbb 之后的批量超限拒绝（模块 4，P3 假成功）

- 根因：`handleBulkMessageAction` 去重循环达到 `bulkMessageMaxIDs` 直接 `break`，第 201 封起静默丢掉，响应仍是 `ok:true`、`missing` 里也没有它们——调用方按「全部处理」记账。
- 修：超限直接 400「一次最多处理 200 封邮件，请分批提交」；上限按去重后的唯一 id 算，正好 200 封仍放行。
- 证据：`TestBulkMessageActionRejectsOversizedBatch` —— 旧树 201 个 id 返回 200，新树 400 且文案带上限；边界 200 个仍 200 且 `missing` 200 条；同一 id ×250 去重后 200 且 `missing` 1 条。全量 `go test -parallel 2 ./...` rc=0（`/tmp/gofull-bulk.log`）。
- 未验证：Web UI 每页最多 50 封，不会触发；仅 API/脚本路径。

### 性能/索引只读审计（模块 10，子代理实测，本轮不落代码）

- 探针方式：真实迁移 + modernc 驱动，临时库跑 `EXPLAIN QUERY PLAN` 与计时（197 / 5000 封两档，外部映射放大到 30k）；仓库 `git status` 干净。
- 确认没有索引问题的热路径：消息列表（`idx_messages_mailbox_folder_received_id`，5k 275µs）、详情（PK 12µs）、附件（12µs）、标签表（PK 覆盖）、线程（81µs/2.0ms，有 LIMIT 200）、文件夹计数/统计（分组聚合）、send_queue worker（`idx_send_queue_due` LIMIT 20）、外部同步（每轮 LIMIT 10 账号/100 封、每账号 2 分钟 deadline）、`pruneOrphanExternalIMAPMessages`（30k 映射 24µs）。
- 会随数据增长、当前不值得改：① 清空回收站逐封 `deleteMessage`（5001 封 7.83s，每封 6 条语句 + unlink）；② `/mail/send-queue` 无 `(mailbox_id,created_at,id)` 索引且排序器对候选行求值 `LENGTH(mime_base64)`（3000×20KB 时 6.5ms）；③ `loadMailboxTotals` 的 `externalLocalMessageJoin` 没有 mailbox 过滤（30k 映射 11.8ms/查询，生产 715 映射≈0.29ms）；④ 1–2 字搜索走 10 路 `LIKE %…%`（5k 同文件夹 9.0ms，中文两字查询必踩，FTS 要 ≥3 rune）；⑤ 列表每页重算 `COUNT(*)`（5k/夹 1.68ms）；⑥ maildir 回填 `WHERE raw_path='' ORDER BY updated_at` 走不到 `created_at` 上的索引（5k 1.6ms/5s，10 万封 32ms/5s）。
- 不重复历史结论：不给 stats 加 `(mailbox_id,folder_id,is_read,size_bytes)` 覆盖索引（仓库已有反证用例）。

### 标签/星标/批量其余发现（本轮未落代码）

1. ~~**批量接口静默截断 200 条**（`mail_bulk_handlers.go:372` 直接 break，无截断标记；`missing` 不计失败，前端仍报「已处理 N 封」）~~ → 已改为超限 400（见上一节），前端也改用 `updated`/`missing` 报数。
2. **标签 reorder 不校验全量**：只写传入项序号，未列出的标签保留旧值 → 同序号回退到创建时间（UI 每次发全量，仅脚本可达）。
3. **deleteLabel 乐观补丁写错 key**：`qc.setQueryData(["message", id])` 命不中真实 key（`["message",id,mailView,accountId]`），只靠 `onSettled` 前缀失效自愈。
4. **ensureLabel 会改已有标签颜色**：命中同名且请求带 color 时 `UPDATE mail_labels SET color`——「给邮件加标签」顺手回传的旧颜色可能把全局颜色改掉（前后端缓存不一致时才可见）。
5. **星标不同步外部 IMAP**（已读会同步）：local 模式网页加星只改本地，手机看不到；星标视图也按设计排除导入件。
6. 删除标签是一键无确认（文件夹删除有确认），误点后只能逐封重打。

### 下一轮 resume

1. 先做上面 1/3/6 三条前端或接口小改（可各配红绿）；第 4 条先定「加标签是否允许改颜色」。
2. 性能项只在用户报慢时按上面实测挑一条（清空回收站批量删除、send-queue 索引）落地，不做无证据优化。
3. 老待决项不变：`applyRuleToExistingMessages` 不排除 Trash/Spam、stats「未读」口径、规则删除文件夹联动、备份保留策略（restore 暂存 8 个上限、远端 `.index.json`、本地 artifacts）、草稿并发版本校验；设计级（membership、移出回收站还原原文件夹、远端移动成功本地失败补偿）继续不碰。

## 2026-11-30 本轮进展（标签删除/排序/改色 + 分别定时发送批次，4 个 commit）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过两次；`node --test apps/web/scripts/compose-recipients.test.mjs` 6/6；后端每批 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 227s / 205s / 230s 三次）。
- 红绿：Go 用例复制到 `git worktree add --detach /tmp/lq-red-labeldel HEAD` 旧树跑红；前端用旧树 `pnpm run build` 的 dist（nginx 18097）与新构建（18098）跑同一 Playwright。

### 41a4af7 删除标签先确认 + 详情缓存按前缀键乐观更新

- 根因①：标签排序模式里的垃圾桶一键直删，无确认、无撤销；误点后只能逐封重打。
- 根因②：`deleteLabel` 乐观更新写 `setQueryData(["message", selectedId])`，而详情缓存键是 `["message", id, view, externalAccountId]`——只造出没人订阅的幽灵条目；已打开邮件上的标签要等 `onSettled` 整体失效才消失，失败时 `prevMessage` 也永远是 undefined。
- 修：新增 `confirmDeleteLabel`（与删除文件夹同一套 ConfirmDialog，文案「标签会从所有邮件上移除，邮件本身不会被删除」）；onMutate 用 `snapshotMessageCaches()` 找出所有带该标签的邮件，逐封 `patchCachedMessage` 前缀更新，onError 只还原这几封；成功/失败后关闭确认弹窗（否则模态遮罩一直盖着页面）。
- 证据：`mail-label-delete-regression.cjs` 旧构建 3/3 红（无确认弹窗），新构建 3/3 绿（确认前 0 次 DELETE、取消不发请求、详情徽章在 1.2s 延迟响应前消失、500 时回滚）；`mail-menu-keyboard-regression.cjs` 6/6 保持绿。

### e9eed4b 标签部分排序不再撞号 + 同名标签不再被改色

- 根因①：`handleReorderMailLabels` 只给请求里的 id 编号，未列出的标签保留旧 sort_order 与它们撞号，`ORDER BY sort_order` 退化成 created_at；脚本只提交部分 id 时顺序不可预测。
- 根因②：`ensureLabel` 命中同名标签时用请求里的 color 覆盖已有颜色；给邮件加标签时前端回传缓存颜色，缓存稍旧就把全局标签颜色改掉。
- 修：请求顺序为权威，未列出的项按原相对顺序排在后面并统一重新编号；同名标签只返回已有行，不再改色（改色需显式接口，当前 UI 没有）。
- 证据：`TestReorderLabelsAssignsDistinctOrderForPartialRequests`（旧树红：`duplicate sort_order 1 in [1 1]`）、`TestEnsureLabelKeepsExistingColor`（旧树红：Color 变 #445566），新树全绿。

### 5618bd6 分别定时发送：删草稿时整批取消

- 根因：分别发送 + 定时给每个收件人排一条 `scheduled_sends`，只有第一条挂 `draftId`（第一条发送后会移走草稿），其余排期无草稿引用。删草稿只按 `draft_id` 取消 → 第一个收件人被取消，第二个及之后照常收到；列表删除草稿（移进 Trash）连第一条也要到点才被闸门拦下，兄弟排期毫无拦截。
- 修：`scheduled_sends` 新增 `batch_id`（旧库 `ALTER` 补列 + `idx_scheduled_sends_batch`）；排程接口接收可选 `batchId` 并写入 payload/行；删草稿/永久删除按 draft_id 找批次并取消全部 pending；maildir 清理同批收走；到点发送时无 draft_id 的兄弟排期用 batch_id 找回草稿状态，草稿已离开 Drafts 就取消；第一封发送成功后的草稿清理改走 `deleteMessageAfterScheduledSend`（不触发排期取消），否则第一个发出就会把其余收件人取消。前端 `scheduledRecipientPayloads` 统一生成：draftId 只给第一条，batchId 给整批，单收件人/不分别发送行为不变。
- 证据：`TestDeletingDraftCancelsAllSchedulesInBatch`、`TestScheduledSiblingCanceledWhenBatchDraftMovedOutOfDrafts`、`TestScheduledBatchSurvivesDraftCleanupAfterFirstSend`、`TestScheduledSendBatchColumnAddedToLegacyDatabase`；旧树两条红（400 `json: unknown field "batchId"`），新树全绿。既有 `TestDeletingDraftCancelsScheduledSend`、`TestScheduledSendCancelsWhenDraftMovedOutOfDrafts`、`TestScheduleSendDedupesIdenticalRetry` 保持绿；`compose-recipients.test.mjs` 6/6。

### 8a41c81 定时发送失败保留主题/收件人

- 根因：`markScheduledSendFailed` 把 `payload_json` 整份清空，失败行在「定时发送」列表只剩「(no subject)」，用户不知道哪封失败。
- 修：失败时读回 payload、清空 Attachments 再写回——主题/收件人/正文保留，附件 base64（唯一的大体积项）不再占库；读不到原 payload 时仍写空串。
- 证据：`TestFailedScheduledSendKeepsPreviewWithoutAttachments`（旧树红：payload 为空、列表 (no subject)；新树绿：主题与 550 错误可见、payload <8KB 且不含 contentBase64）。

### 仍未做 / 下一轮 resume

1. 星标不同步外部 IMAP（local 模式网页加星只改本地，手机看不到；已读有 `.190` 的双向同步可参照）。属功能补齐，需先定是否跟「同步已读状态」同一个账号开关。
2. 删除自定义文件夹不清规则引用（`move=该文件夹` 的规则会在下一封入站时把文件夹建回来）——需产品口径。
3. 备份保留策略、`applyRuleToExistingMessages` 不排除 Trash/Spam、stats「未读」口径、草稿并发版本校验、membership / 移出回收站还原原文件夹 / 远端成功本地失败补偿：仍需产品/设计决定。
4. 本轮新增语义：`scheduled_sends.batch_id` 只由 webmail 写信窗口传；OpenAPI/脚本排程不传时行为与旧版一致。

## 2026-11-30 本轮进展（68388c1 / c7b763b / 38ccb61；定时发送部分失败、外部已读刷新、失败载荷剥离）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 243.2s，其余包全绿）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0，prettier 只格式化 2 个改动 TSX）通过；`node --test apps/web/scripts/*.test.mjs` 76/76。
- 红绿：Go 用例在 `git worktree add --detach /tmp/lq-red-run HEAD` 旧树跑红；前端用旧源码 `vite build` 的 dist（nginx 18097）与新构建（18098）跑同一 Playwright。

### 68388c1 分别定时发送顺序提交，失败撤回已排期（P1 用户可见「静默会发」）

- 根因：`scheduledRecipientPayloads` 只给第一条挂 draftId，`scheduleSend.mutationFn` 是 `Promise.all`。第一条因草稿已被另一端删除而 404 时，其余收件人的行照样落库；前端弹「定时发送失败」，这些行没有 draft_id 可关联，删草稿也取消不了，到点真的发出去。
- 修：顺序提交（`for … await`），任一失败中止并把已排上的 DELETE 撤回；onError 失效 `["scheduled-sends"]`。
- 证据：`mail-schedule-partial-regression.cjs` —— 旧构建红 2/2（第一条失败后仍发 2 次 POST；第二条失败后 0 次 DELETE），新构建绿 2/2（1 次 POST 即停；第二条失败后撤回 `sched-1`）。`compose-async-regression.cjs` 15/15 保持绿。
- 残余：前端崩在提交中途（无撤回）时后端仍无兜底；「batch 里没有任何行带 draft_id 且没有任何行已发送」可以判定草稿丢失，但「用户从没存过草稿」是合法同形态（draftId 为空），需区分标记才能安全 fail-closed，未改。

### c7b763b 外部视图全部已读刷新 + 删除标签确认锁定（P2）

- `markAllRead.onSuccess` 缺 `["external-messages"]` / `["mail-external-folders"]` 失效：外部视图「当前页标为已读」提示成功，行仍粗体未读、账号文件夹徽标不变，只能等自动探针。
- 删除标签确认框 `pending` 漏 `deleteLabel.isPending`：DELETE 1.2s 窗口里可再点，第二次 404 回滚已删标签并弹失败。
- 证据：`mail-external-read-all-refresh-regression.cjs`（旧构建 0/1：点击后不再拉外部列表；新构建 1/1 且行不再是未读样式）；`mail-label-delete-regression.cjs` 新增 `delete-label-confirm-locks-while-pending`（旧构建红：无「处理中」、按钮可点；新构建 4/4）。

### 38ccb61 崩溃恢复的定时发送剥离附件载荷（P3 存储）

- `recoverStaleScheduledSends` 旧实现一条 UPDATE 把 sending 改 failed，payload 里的附件 base64 原样留库；失败行又不在 `cleanupExpiredRows` 的删除范围内 → 永久占用。
- 改为先取 id 关游标，再逐行走 `markScheduledSendFailed`（保留主题/收件人/正文预览，剥掉附件）。
- 证据：`TestRecoveredStaleScheduledSendStripsAttachmentPayload`（旧代码红：273372 字节 payload 仍含 contentBase64；新代码绿、主题与收件人保留、grace 窗口内的 sending 行不动）。

### 两个只读子代理审计结论（主线程已按 file:line 复核，未落代码项）

1. **定时发送是快照、`sent` 只代表入队**（P2 口径）：`processScheduledSend` 成功即写 `sent` 并删草稿，之后 SMTP 550 只留在 `send_queue`，定时列表看不到；`markScheduledSendFailed` 只覆盖入队前错误。需要「关联 queue id」或 `queued_failed` 状态，属产品口径。
2. **第一条（唯一挂 draft 的行）入队前失败后草稿留在 Drafts**，兄弟排期照发；用户重发草稿会重复投递。修法需要「最后一条完成时删草稿」或失败回写，需先定语义。
3. **取消单条排期不连带同批兄弟**（UI 是 3 条独立记录，草稿仍在 Drafts → 兄弟照发）；`handleCancelScheduledSend` 只收 pending，worker 已 claim 成 sending 的行取消不掉。口径待定。
4. **failed 行永不清理**（清理只删 sent/canceled/cancelled），且 `scheduled_sends.draft_id` 无索引，删每封信都跑两次按 draft_id 的全表扫（清空回收站时放大）。
5. 会话面板：回复发送后不失效 `["message-thread"]`（面板计数不更新）；面板里的草稿项点击走只读详情而不是草稿编辑器（`openMessage` 只在当前页 allMessages 里找 `folder === "Drafts"`）。
6. 列表细节：pageSize 切换时 placeholderData 只比较 key[1..4]，命中旧页会按新 pageSize 渲染旧行；窗口跨 768px 断点时 `mailFilter` 可残留 attachments 而详细视图无该控件（无法清除）；乐观更新窗口内 compact 头部计数与页脚区间不一致。
7. 外部映射被摘（远端无 COPYUID）到下一轮同步之间的窗口里，`/me/stats` totals 与 `sum(byFolder)` 会差 1（生产 715 映射、窗口秒级）。
8. 已复核无问题：分页 keyset 游标在删除/移动/标记已读后仍有效（不跳页不重复）；切换文件夹/邮箱/标签的 placeholderData 八维守卫完整；详情缓存键与 `patchCachedMessage` 前缀覆盖完整；`handleReorderMailLabels` 空数组/非法 id/部分提交都正确重编号；`ensureLabel` 无调用方依赖改色；删除草稿→取消整批的三条路径（handler / Trash 删除 / maildir 清理）都在 DELETE 前取消。

### 下一轮 resume

1. 第 1/2 条（定时发送 `sent` 口径、首条失败留草稿）需要产品决定；第 3 条同理。
2. 第 4 条（failed 行保留期 + draft_id 索引）与第 5/6 条（thread 失效、草稿打开、pageSize/filter 残留）可各自独立修，均能写红绿。
3. 设计级/产品决定老项不变：membership 建模、移出回收站还原原文件夹、远端成功本地失败补偿、备份保留策略、stats 未读口径、规则应用到已有邮件不排除 Trash/Spam。

## 2026-11-30 本轮进展（7d7ab8c / 0f83ffa / 1770ed0 / 8305b08；会话面板刷新、失败排期清理、草稿入口、窄屏筛选）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .` 空 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 237.1s，日志 `/tmp/golog-full-sched.log`）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过；`node --test scripts/*.test.mjs` 76/76。
- 红绿：Go 用例在 `git worktree add --detach /tmp/lq-red-thread HEAD` 旧树跑红；前端每个 commit 都用 HEAD 源码 `pnpm run build` 的 dist 起 nginx（18093–18097）与新构建（18092/18094/18098）跑同一 Playwright。

### 7d7ab8c 会话面板在发送成功与 SSE 同步后刷新

- 根因：`["message-thread", id]` 是独立 query，前缀失效 `["message"]`/`["messages"]` 命中不了；`onSent` 与 SSE `sync` 都不失效它，回复发出后「同会话邮件 (N)」与列表要重新打开邮件才更新。
- 修：两处各补一条 `invalidateQueries({ queryKey: ["message-thread"] })`。
- 证据：`mail-thread-refresh-regression.cjs` 旧构建 2 条红（SSE 后仍是 1 次请求、发送成功后仍是 1 次），新构建 2 条绿。

### 0f83ffa 清理过期失败排期 + draft_id 索引

- 根因：`cleanupStaleEvents` 只删 `sent/canceled/cancelled`，`failed` 行没有任何界面清除入口，会带着正文/收件人预览永久累积；`scheduled_sends.draft_id` 没有索引，每条删信路径两次按 draft_id 查询都是全表扫。
- 修：清理列表加 `failed`（30 天保留，与其它终态一致）；迁移里补 `idx_scheduled_sends_draft`。
- 证据：`TestCleanupPrunesOldFailedScheduledSends`（旧树红：31 天前的 failed 仍在；新树只清它，近期 failed 与 pending 保留）、`TestScheduledSendDraftIDIndexExists`（旧树红 count=0）。全量 `go test -parallel 2 ./...` rc=0。

### 1770ed0 会话面板/相邻邮件里的草稿直接打开编辑器

- 根因：`openMessage` 只按 id 在 `allMessages`（当前页）里找邮件；会话面板、上一封/下一封里的草稿不在这份列表，找不到 folder 就按普通邮件打开只读详情，详情里的「编辑草稿」再走同一条路，点了没有任何反应。
- 修：`onSelect(id, message?)` 把已知的 `MailMessage` 一并传下去（会话面板项、上一封/下一封、编辑草稿按钮），`openMessage` 优先用它；右键菜单「打开」也传行对象。
- 证据：`mail-thread-draft-open-regression.cjs` 旧构建 2 条红（面板草稿、深链草稿详情里的「编辑草稿」都打不开编辑器），新构建绿；thread-refresh / compact-detail / mobile-actions / deeplink-read / menu-keyboard 全绿。

### 8305b08 窄屏显示并可清除残留的星标/有附件筛选

- 根因：星标/有附件只在宽屏「筛选」下拉里可选；窄屏（手机/紧凑布局）没有任何筛选控件。窗口变窄后筛选仍生效、列表被过滤，用户既看不到也清不掉。
- 修：紧凑列表头显示当前筛选 chip（「有附件 ×」），点击回到全部；宽屏列表头的「全部/未读」分段同样补上这两个生效态。
- 证据：`mail-compact-filter-residue-regression.cjs` 旧构建窄屏找不到清除入口（红），新构建 chip 出现、点击后消失且列表恢复完整（绿）；filter-notification / read-all-scope / compact-detail / mobile-actions / empty-state 全绿；`node --test scripts/*.test.mjs` 76/76。

### 仍未做 / 下一轮 resume

1. 定时发送 `sent` 只代表入队、首条失败留草稿且兄弟排期照发、取消单条不连带兄弟：都需产品口径（是否关联 queue id、是否整批取消）。
2. 草稿并发更新无版本校验（多标签页后写覆盖先写）；`mailFilter`/`pageSize` 变化时 `placeholderData` 仍会短暂复用上一份列表（客户端会按 filter 过滤，实际只影响页脚区间与页大小切换，P3，未改）。
3. 老待决项：stats「未读」口径含 Trash/Spam/草稿、`applyRuleToExistingMessages` 不排除 Trash/Spam、规则删除文件夹联动、备份保留策略（restore 暂存 8 个上限、远端 `.index.json`、本地 artifacts）。

## 2026-11-30 本轮进展（f5f7fae / ba89354；外部 SSE 刷新、外部回收站批量方向、取消归档、队列结果未知）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0；`node --test apps/web/scripts/external-organize.test.mjs` 9/9；后端 `gofmt -l`（5 个改动文件）空、`go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 239.2s，日志 `/tmp/gocheck-bulk.log`）。
- 红绿：Go 用例复制到 `git worktree add --detach /tmp/lq-red-bulk HEAD~2`（旧树 + 兼容声明）跑红，输出见下；前端旧 dist `/tmp/lq-sse-red-dist`（18197）与新构建 `apps/web/dist`（18198）各起静态服务跑同一 Playwright。

### f5f7fae SSE sync 也刷新外部邮箱列表与文件夹徽标

- 根因：外部镜像后台同步导入新邮件时服务端按邮箱广播 `sync`，但前端 `onEvent` 只失效 `messages/message/message-thread/folders/mail-stats/labels/mail-notifications`；外部列表用 `["external-messages"]`、账号文件夹徽标用 `["mail-external-folders"]`，都不在列表里。正在看的外部文件夹只能等自动刷新（关闭自动刷新时永远不动）。
- 修：`sync` 回调补两条 `invalidateQueries`。
- 证据：`mail-external-sse-refresh-regression.cjs` 旧构建红（`SSE sync 后没有重新拉取外部列表（仍是 1 次）`，页面只有「外部同步前邮件」），新构建绿（重新请求并渲染「外部同步进来的新邮件」）。

### ba89354 外部回收站批量方向、归档取消归档、队列结果未知不可重试

- 根因①（P1）：`currentBulkFolder` 在外部视图直接用远端原名（`[Gmail]/已删除邮件`），而 `isTrashFolder/isSpamFolder/isArchiveFolder` 只认镜像名（`外部 · Gmail · 已删除邮件`）。回收站里批量「删除」的确认文案走成「移入回收站」，后端按镜像名判定 Trash 直接 `UID EXPUNGE` 永久删除；批量菜单同时显示「移入回收站」（目标=当前文件夹，后端 `continue` 后 200 updated++ 假成功），且永远没有「移出回收站」。
- 根因②（P2）：`externalIMAPMirrorFolderNameForRole` 只按快照 `Role` 精确匹配；QQ 回收站没有 SPECIAL-USE（Role=Imported，名字 `Deleted Messages`），删除路径有名字回退所以能删，但「移入回收站/归档」报「只能移到镜像文件夹」。
- 根因③（P3）：归档文件夹里批量「归档」目标解析后等于当前文件夹，`moveMessageMaildir` 空操作但返回成功；没有批量「取消归档」。
- 根因④（P2 重复投递）：崩溃恢复把最后一次尝试耗尽的行写成 `send attempt interrupted after the last allowed attempt`，但 `sendQueueFailureOutcomeUnknown` 只认 `delivery outcome unknown`，管理端把该行渲染成可点「重试」，一点就重复投递（正文可能已被服务器收下）。
- 修：前端 `externalBulkFolderName(accountName, folder)` 按 role/displayName 合成镜像名，`currentBulkFolder` 外部视图改用它；`BulkActionMenu` 在 `isArchiveFolder` 里给「取消归档」；批量 action 新增 `unarchive`（→ Inbox），外部账号经镜像角色解析回镜像收件箱。后端 `externalIMAPMirrorFolderNameForRole` 复用 `externalIMAPRemoteFolderForLocal`（带 QQ 名字回退）；批量移动解析后同文件夹记 `alreadyThere` 并返回 `errMessageAlreadyInFolder`，不再 200 假成功；`sendQueueFailureOutcomeUnknown` 同时认「最后一次尝试被中断」。
- 证据：
  - 旧树红：`TestBulkRestoreActionsMoveMessagesOutOfSpamAndTrash` → `bulk unarchive code=400`；`TestExternalIMAPMirrorFolderNameForRoleResolvesInbox` → `mirror for role Trash = "" ok=false`；`TestRecoverStaleSendQueueFailsExhaustedRows` → `last attempt interrupted must be treated as unknown outcome`；同一旧树上的 `TestBulkArchiveSameFolderIsNotFakeSuccess` → `same-folder archive updated=1 failed=[] error="", want 0/[id]/non-empty`（坐实 200 假成功）。
  - 新树绿：上述三用例 + 全量 `go test` rc=0。
  - `mail-bulk-folder-actions-regression.cjs` 旧构建红（外部回收站菜单 0/1「移出回收站」），新构建绿（菜单方向、永久删除确认、`untrash`/`unarchive` 请求 action 全部断言通过）。
  - `external-organize.test.mjs` 新增镜像名合成 5 组断言，9/9 通过。

### 仍未做 / 下一轮 resume

1. 外部账号「同步已读状态」只同步已读，星标仍只写本地（local 模式手机看不到）；需先定是否共用同一个账号开关。
2. 定时发送 `sent` 只代表入队、首条失败留草稿且兄弟照发、取消单条不连带兄弟：仍需产品口径。
3. 设计级老项不变：membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿、备份保留策略、stats 未读口径、规则应用到已有邮件不排除 Trash/Spam。

## 2026-11-30 本轮进展（52b2b84；多级镜像目录幽灵文件夹）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：`gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（`internal/app` 233.1s，其余 12 个包全绿）；本轮无前端改动，未跑 `pnpm check`。
- 红绿：新用例复制到 `git worktree add --detach /tmp/lq-red-nested HEAD` 的旧树上跑，两例都红；主树绿。

### 52b2b84 远端文件夹名含 `/` 时镜像目录多级化，中间层被采纳成幽灵文件夹

- 根因：镜像本地名由远端名拼接（`externalIMAPLocalFolderName` 用 `外部 · <账号> · <显示名>`，`externalIMAPFolderDisplayName` 保留 `/`）。Gmail 分层标签（`Work/2026`）、Outlook/QQ 子文件夹都会带 `/`，`maildirFolderPath` 直接 join 后落盘成 `base/.外部 · Gmail · Work/2026` 两级目录：
  - 顶层 `.外部 · Gmail · Work` 不是任何文件夹，`discoverMaildirFolders` 用 `ensureFolder` 采纳它 → 侧栏出现永远空着的幽灵文件夹，点开没有任何邮件；
  - 删外部账号时 `removeExternalMirrorMaildirDir` 只 `RemoveAll` 最里层，空上级目录留下，下一轮扫描又把它采纳回来（账号都删了文件夹还在）。
- 修：`discoverMaildirFolders` 跳过「已知文件夹名的上级目录」（`maildirFolderIsParentOfKnown`，只对已知名含 `/` 成立；客户端在 maildir++ 里建的嵌套文件夹是 `.Parent.Child` 扁平名，不受影响）；`removeExternalMirrorMaildirDir` 删完最里层后从内往外删空上级目录，遇到非空即停（可能还放着其它镜像文件夹）。
- 证据：`external_mirror_nested_folder_test.go`
  - `TestNestedMirrorFolderDoesNotAdoptParentAsGhost`：旧树 `parent directory "外部 · Gmail · Work" of a nested mirror folder was adopted as a ghost folder`；新树只多出客户端建的 `Projects.2026`，镜像名仍保留 `/`（未改命名语义），folder 数只 +1。
  - `TestDeletingExternalAccountRemovesNestedMirrorDirs`：旧树 `empty parent directory ".../.外部 · Gmail · Work" survived account cleanup`；新树上级目录消失、`discoverMaildirFolders` 采纳 0 个文件夹。
- 未验证：生产当前是否有带 `/` 的远端文件夹/幽灵行（本轮按约束未连 BWG）；没有在真实 Gmail 分层标签上跑一次同步。
- 未改动（记录）：**修复前已经产生的幽灵 `folders` 行不会自动清理**（`discoverMaildirFolders` 现在只是不再新增），要清得手工删行并确认无邮件引用；`ensureFolder` 仍不做名字校验，远端名超过约 250 字节时镜像目录会 `ENAMETOOLONG`，该文件夹的邮件导入每轮失败、5 次后退待重试——属窄条件，暂记。

### 下一轮 resume

1. 外部账号「同步已读状态」只同步已读，星标仍只写本地（local 模式手机看不到）；需先定是否共用同一个账号开关。
2. 定时发送 `sent` 只代表入队、首条失败留草稿且兄弟照发、取消单条不连带兄弟：仍需产品口径。
3. 老待决项不变：stats「未读」口径、`applyRuleToExistingMessages` 不排除 Trash/Spam、规则删除文件夹联动、备份保留策略（restore 暂存 8 个上限、远端 `.index.json`、本地 artifacts）、草稿并发版本校验。
4. 设计级：membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿。

## 2026-11-30 本轮进展（f5b633a / 2f86337 / 03f617b；草稿 CAS、搜索列集、自动保存生命周期）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。
- 门禁：后端 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 229.5s）；前端 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过；`node --test apps/web/scripts/*.test.mjs` 76/76。
- 两个只读子代理分别审「写信/草稿自动保存/定时发送」与「搜索/筛选/分页/线程视图」，探针都在 scratch 副本里跑（`lanqin-audit`、`lq-probe`），仓库未被其修改；主线程逐条读码复核后才落代码。

### f5b633a 多标签页草稿自动保存按 imap_modseq 做 CAS（P1 数据丢失）

- 根因：`handleSaveDraft` 更新分支无条件整封 UPDATE，没有版本条件；两个标签页各拿旧快照自动保存时两次都返回 200，前端两边都显示「草稿已保存」，后写覆盖先写。子代理探针：`tab A save=200 tab B save=200 final subject="tab B edit"`。
- 修：`mailDraftInput` 增加可选 `baseModseq`；更新语句带 `AND imap_modseq=?`，影响 0 行返回 409「草稿已在其他窗口修改，请刷新后重新保存」。CAS 与 imap_modseq 新值合并进同一条 UPDATE（避免先 bump 再改的自我冲突）；冲突时清掉本次新写的附件行/文件，旧附件与正文保持原样。前端打开草稿带 `imapModseq`，保存成功更新基线；409 停止自动保存并显示「覆盖保存」，显式重取服务端当前版本后覆盖。
- 证据：`TestDraftStaleTabWriteIsRejected`（旧码第二次 200；新码 409 且正文/附件仍是先写者）、`TestDraftSaveWithoutBaseModseqKeepsLegacyBehavior`、`TestDraftConflictOverrideWithFreshBaseSucceeds`；`mail-draft-conflict-regression.cjs` 旧构建红（`first autosave baseModseq=undefined`），新构建绿（5 → 409 → 覆盖 6）。
- 未验证：没有在两个真实浏览器标签页上同时编辑一封生产草稿（不做真实邮箱写操作）；HTTP 夹具与 mock Playwright 覆盖。

### 2f86337 管理端/OpenAPI 搜索列集与 webmail 对齐 + q 含 NUL 返回 400

- 根因①：管理端 1–2 字 LIKE 分支没有 cc/bcc，≥3 字 FTS 分支不看附件名；OpenAPI 短查询缺 `recipient_addr`、FTS 分支也不看附件名。同一封邮件在 webmail 搜得到、管理端/OpenAPI 搜不到。根因②：`q` 里的 NUL 原样进 FTS5 MATCH，SQLite 报语法错误 → HTTP 500。
- 修：管理端 LIKE 补 cc/bcc/附件名 EXISTS，FTS 补附件名；OpenAPI LIKE 补 recipient_addr/附件名，FTS 补附件名；三个入口在拼 SQL 前拒绝含 NUL 的 q（400）。
- 证据：`TestAdminSearchMatchesShortCCAndAttachmentName`、`TestOpenAPISearchMatchesEnvelopeRecipientAndAttachmentName`、`TestMessageSearchRejectsNULByte`（旧码 500）；全量 go test rc=0。

### 03f617b 自动保存不再假报已保存/静默丢内容（P2）

- 根因①：保存请求在飞时继续输入，响应回来无条件清 dirty 并显示「草稿已保存」，实际存的是旧快照；beforeunload 同时失效，最多等 5 秒防抖才补存。根因②：关闭窗口时 fire-and-forget 保存，失败无提示、编辑器卸载，内容不可恢复。根因③：草稿被另一端删除后自动保存 404，`draftIdRef` 永久指向死行，后续每次自动保存都 404。根因④：附件读取失败时 `Promise.all` 直接抛错，正文一次都不 POST。
- 修：保存成功时比较快照与当前 payload，变了保持 dirty 并立刻补存；`requestClose` 改为 await 保存，失败/冲突保留窗口并弹「草稿未保存 / 仍然关闭」确认；404 时换新幂等键、清掉死 id，自动重建草稿（只重试一次）；附件编码失败降级为只保存正文并 toast 提示。另加 `composeSessionRef`：切到另一封草稿/回信后，上一封的迟到响应不再改当前会话的 draftId/状态。
- 证据：`mail-compose-autosave-lifecycle-regression.cjs` 旧构建 4/4 红（补存没发生、关闭无确认、404 不重建、附件失败正文未保存），新构建 4/4 绿；`compose-lifecycle` 9/9、`compose-async` 15/15、`draft-attachments` 1/1、`mail-draft-conflict` 1/1。**行为变化**：关闭窗口会等保存完成才卸载编辑器；`compose-lifecycle` 的对应断言已改。
- 未验证：没有用真实 20 MB 附件在慢网关上验证关闭等待时长；由 mock 编码挂起用例覆盖。

### 子代理发现、本轮未落代码（按生产可达性）

1. **定时发送是快照，待发送期间编辑草稿会被覆盖**：`handleSaveDraft` 不查 `scheduled_sends`；到点发旧快照并删除新编辑（子代理探针：`TestAuditScheduledSendDiscardsNewerDraftEdits`）。UI 只在打开草稿时拦截，已打开的编辑器不受保护。最简修法是保存时 409「先取消定时发送」，但属产品口径（也可能希望到点发最新内容），未改。
2. **定时发送去重 SELECT-then-INSERT 并发插入两条**（子代理 40 轮 37 轮两条 pending）：需要 dedupe key + 部分唯一索引，属 schema 设计，未改。
3. **同一 clientToken 并发首次保存返回赢家的旧草稿却按自己的内容标已保存**（子代理 20 轮 19 轮）：撞唯一索引后应落到更新分支写本次内容或 409，需要重构创建/更新分支，未改。
4. **搜索只搜当前文件夹，Web UI 没有「全部邮件」入口**：服务端 webmail 把 `folder=all` 当普通文件夹名（200 空列表），OpenAPI 的 `all` 才是全文件夹。加范围切换属功能/产品，未改。
5. `/api/mail/threads` 静默 LIMIT 200 且忽略 cursor，但前端 `api.threads()` 无调用方（死代码）；`filter` 非法值静默忽略；附件名搜索已在管理端/OpenAPI 补齐，webmail 本来就有。
6. 设计级老项不变：membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿、备份保留策略、stats「未读」口径、规则应用到已有邮件不排除 Trash/Spam。

### 下一轮 resume

1. 若用户要「定时发送期间锁定/取消编辑」，先定语义再落代码（第 1 条）；同族的并发去重/首次保存竞态按第 2/3 条择一做。
2. 「搜索全部文件夹」需要 UI 范围切换，属产品决定（第 4 条）。
3. 设计级与备份保留策略继续不碰。

## 2026-11-30 本轮进展（6d0b502 / 79ba1b5 / f834301 / 0bf92a9；权限组、规则标签、投递队列按钮、共享元数据）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰生产。上一轮 cron 因 gateway draining 失败，本轮从未提交状态继续。
- 三个只读子代理分别审「邮箱共享+权限组」「规则+标签」「管理端前端入口↔后端路由」；主线程逐条读码复核后落代码。
- 门禁：每批后端 `gofmt -l .`（空）+ `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` rc=0（internal/app 分别 236s / 237s / 250s / 257s）；改动前端的两批另跑 `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）通过（含 vite build）。
- 红绿：新用例都复制到 `git worktree add --detach` 的旧树跑过，全部在旧树失败；投递队列那批旧树没有字段，用 map 断言做了独立红色探针（见下）。

### 6d0b502 权限组清空/删除与用户改名的支配校验（P1 授权）

- 根因①：`handleUpdatePermissionGroup` 的「不能清空队友权限」检查拿组权限和操作者的**有效**权限比，而成员资格本身就带本组权限 → 对成员恒真，是死代码。任何「组内成员 + admin.permission_groups.update」一条请求即可 `permissions=[]`，被清空的人不会回落 `pg_regular`（零组才回落），是硬锁死。修：新增 `permissionsHeldOutsideGroup`，删除某权限要求操作者在其它分组里也持有它。
- 根因②：`DELETE /admin/permission-groups/{id}` 没有任何支配校验（只要有 delete 权限就能删带高权权限的非系统组）；且「COUNT 成员 → DELETE」两条独立语句，中间并发分配的成员会被 `ON DELETE CASCADE` 删掉，用户失去唯一分组后静默恢复普通用户权限。修：删除前 `actorCanGrantPermissions(组权限)`；DELETE 改成 `... AND NOT EXISTS (SELECT 1 FROM user_permission_groups WHERE group_id=?)` 单语句，affected=0 时区分 404/400。
- 根因③：`GET /admin/users` 允许 `admin.mailboxes.view` 进入（邮箱归属下拉要用），却对每个用户 `attachUserAuthorization`，把全站权限清单/限额/2FA 一起发给只有邮箱管理权的委派账号。修：只有 `admin.users.view` 才附授权明细，否则清掉 `twoFactorEnabled`（该字段来自 SQL 直查，不随 attach 走）。
- 根因④：`handleUpdateUser` 只在「停用」「改权限组」时查 `canAdministerTarget`，改显示名不查；只有 `admin.users.update` 的客服用直接 API 可重命名权限更高的账号。修：非本人更新统一先过 `canAdministerTarget`。
- 证据：`permission_group_isolation_test.go` 四例。旧树：`member-strip ... code=200 body=map[... permissions:[] ...], want 403`；`delegated delete of high-privilege group code=200 body=map[ok:true]`；`mailboxes.view leaked authorization metadata ... [admin.mailboxes.view] / [pg_...]`；`rename of higher-privilege user code=200 ... displayName:hijacked`。新树四例全绿，且「删除在其他分组也持有的权限」仍 200（没有过度收紧）。
- 未改：成员仍能把本组**限额**压到 1（只影响 SMTP 日限额等，不是授权面），记录待定。

### 79ba1b5 规则标签/发件人匹配（P2 规则误触发与幽灵标签）

- 根因①：`applyRuleLabel` 在 labelId 查不到时回退 `ensureLabel(action.Value)`，用户删掉的标签会被下一封命中邮件重新建出来；建规则时也不校验 labelId（随便写也 201）。修：labelId 查不到直接跳过；建规则校验 labelId 属于操作者名下（`validateRuleLabelTargets`）。
- 根因②：规则标签动作没排除外部 IMAP 导入件（手工标签接口 5bc0bbb 已排除）。导入件在本地标签视图看不见 → 外部视图行上有色点、点标签 0 封、侧栏计数多 1。修：`messageIsExternalImport` 直接返回。
- 根因③：`from` 的 equals/not-equals/starts-with/ends-with 把显示名也当候选。`From: "boss@example.com" <attacker@evil.test>` 能命中「发件人 equals boss@example.com / ends-with @example.com」，也能让「不等于」规则漏掉。修：只比较 `FromAddress`。
- 根因④：「应用到已有邮件」只过滤 forward，telegram-only 规则报告「已应用 N 封」但实际什么都没做。修：同时过滤 telegram。
- 证据：`mail_rule_label_guard_test.go` 五例。旧树：`from equals "boss@example.com" = true, want false`（4 个操作符全错）、`external import was labeled 1 time(s)`、`deleted label was recreated 1 time(s)`、`rule with unknown labelId code=201`、`telegram-only rule reported applied=2 failed=0`。新树全绿。
- 未改（产品口径）：跨规则不去重（两条转发规则命中同一封信会发两份）；跨规则 Telegram 同理；规则内部动作（move/trash/label/star）不重查 `mail.messages.organize`/`mail.labels.manage`；数 date 条件按 UTC 日历日比较（CST 00:00–08:00 的邮件会错一天）。

### f834301 投递队列取消/重试按钮（P2 必失败按钮/缺失按钮）

- 根因①：视图把 `send.status='sending'` 归成 `pending`，前端 `cancellable()` 认为 pending 可取消，后端 SQL 只认 queued/failed 且要求无租约 → 恒 409。
- 根因②：`retryable` 后端只对 send+failed 赋值，webhook/telegram 永远是 false；前端条件 `retryable !== false` 把耗尽次数的 outbox 行「重试」按钮也藏了（反向缺陷：有功能没入口）。
- 修：`deliveryQueueSelect` 带出原始 status + lease_until，后端计算 `cancelable`（send: queued/failed 且未投递且无租约；outbox: 未投递且无租约）与 `retryable`（send: 报文在且非结果未知且无租约；outbox: attempt>=max 且未投递且无租约）；前端改用 `item.cancelable === true` / `item.retryable === true`。
- 证据：`delivery_queue_flags_test.go`（8 行旗标断言 + 对 sending 行 DELETE 409、对耗尽 telegram 行 retry 200）；旧树用 map 探针 `queue item exposes status=pending but no cancelable flag` 失败。前端 `pnpm run check` 通过。

### 0bf92a9 共享详情附件元数据与会话计数（P2 信息泄露/口径不一致）

- 根因①：`allowAttachments=false` 只挡下载；详情仍返回附件文件名/大小/cid（文件名常是合同号/账单号）。
- 根因②：列表行 `threadCount` 与 `/messages/{id}/thread` 的计数子查询没有共享范围条件。只共享 Archive 时行上「会话 3 封」，实际只返回 1 封，N 里泄露未共享 Inbox/Sent 的邮件存在。
- 根因③：`POST /mail/messages/{id}/translate` 缺 `messageIsExternalImport` 判定（详情/标签/附件都有），scope=all 的共享接收人可翻译本地视图看不见的导入件正文。属纵深防御（id 随机）。
- 修：详情在 `!Owner && !AllowAttachments` 时清空 `Attachments`；新增 `localThreadCountExpr(access, "m")` 把 share 条件带进计数子查询（列表与 /thread 共用），参数顺序为「计数子查询参数 + 原有 where 参数」；翻译补 404。
- 证据：`mail_share_metadata_test.go`。旧树：`share without attachments leaked 1 attachment(s)`、`shared threadCount=3, want 1`；新树两例绿（owner 仍是 3、详情仍有附件）。
- 未验证：翻译接口的导入件 404 没有独立用例（`newTestApp` 默认关闭翻译、开启后会打外部翻译服务），按代码对称性认定。

### 下一轮 resume

1. 管理端「全部邮件」`folder=Inbox|Sent|Spam|Trash` 按名字匹配，外部 IMAP 邮件挂在「外部 · <账号> · 收件箱」镜像文件夹下 → 选任何角色名都 0 行且不报错（`admin_handlers.go` 的 folder 条件 + `admin.tsx` 硬编码选项）。
2. 管理端委派账号的必 403 入口：创建用户时身份下拉永远有「超级管理员」、对超管行的停用/删除、编辑超管名下邮箱（`handleUpdateMailbox` 对**原 owner** 无条件 adminTargetGuard）；管理端「查看」「附件」按钮未按 `admin.messages.read` / `admin.messages.attachments` 门控（点进去 403 JSON）。
3. 设置页 `permission-groups` 预取以 `linuxDoRegistrationEnabled` 当权限门 → 非超管 settings 账号必然打出一个 403 噪音。
4. 规则 date 条件按 UTC 日历日比较（TZ=Asia/Shanghai 下 CST 00:00–08:00 错一天）；`applyRuleToExistingMessages` 不排除 Trash/Spam（产品口径）。
5. 设计级老项不变：membership 建模、移出回收站还原原文件夹、远端移动成功本地失败补偿、备份保留策略、stats 未读口径。

## 2026-11-30 「值得做」批次（a97ea0b / 0074977 / 544e063）

- 只在 DE-Bero 验证并 push GitHub，未构建/推送镜像、未碰 BWG。
- `a97ea0b` 管理端「全部邮件」文件夹筛选覆盖外部镜像：`folder=Inbox|Sent|Spam|Trash` 不再只按 `lower(f.name)=?` 比较，先把系统角色展开成该邮箱的普通文件夹 + 对应镜像文件夹 ID；`TestAdminMessagesFolderFilterCoversExternalMirrorFolders` 旧树红（选收件箱 0 行）/新树绿；`gofmt` 空。
- `0074977` 规则日期与范围：日期条件按 `time.Local` 日历日解释（Asia/Shanghai 00:00–08:00 不再错一天）；「应用到已有邮件」跳过 Trash/Spam（含镜像名）。`TestRuleDateConditionUsesLocalCalendarDay`、`TestApplyRuleToExistingSkipsTrashAndSpam` 旧树红/新树绿；定向测试通过。
- `544e063` 旧幽灵镜像上级目录：`discoverMaildirFolders` 在 `existing` 检查前识别并删除「无邮件、无 folder_state 引用」的镜像上级 `folders` 行；磁盘只用 `os.Remove` 删空目录，绝不 `RemoveAll` 子目录。`TestExistingGhostMirrorParentFolderIsCleanedOnScan` 新树绿，嵌套真实邮件保留；原有两个嵌套镜像用例仍绿。
- 剩余「值得做」：备份保留策略、定时发送语义、管理端再认证；均涉及删除/产品口径，未擅自落代码。外部账号删除残留、长文件名等仍按原记录。

## 2026-11-30 「值得做」续（8920b68 / 7f1a2ef / d511af1）

- `8920b68` 管理端再认证：建用户、重置他人密码、重置他人 2FA 三个接口要求操作者 `currentPassword`；`requireAdminReauth` 在 `admin_handlers.go`，2FA 在 `two_factor.go`；前端三个入口都加了当前密码字段（2FA 用 `ConfirmDialog requirePassword`）。旧测试客户端登录后自动带密码，专测 `TestAdminSensitiveActionsRequireCurrentPassword` 校验无密码/错密码 401 且不建用户；`go test -parallel 2 ./internal/app` rc=0（261s），`pnpm run check` rc=0。**注意：API token 直接调用仍需带 `currentPassword`，未做 token 豁免。**
- `7f1a2ef` SMTP 发件邮箱满：`submission.go` 把配额满从 451 4.0.0 改成 552 5.2.2，避免客户端把 35MB 邮件反复重传；`TestSubmissionMailboxQuotaExceededReturnsMailboxFull`。
- `d511af1` 备份保留（本地）：`catalog.Prune` 保留最新 14 份本地加密产物（只删已认证 catalog 条目，先删 `.json` 再删 `.age`），`pruneBackupRestoreWorkspaces` 每次成功恢复后保留当前 + 最新 2 个共 3 个工作区。远端保留仍由各目的地的 `keepLast` 控制（默认 0 关闭），**远端 `.index.json` 随对象删除尚未实现**；需要时下一步补 `DeleteRecoveryIndex`。
- 仍待定：定时发送快照/取消语义、搜索全部文件夹范围、maildir 采纳单向、`.Work/.work` 大小写变体、删外部账号残留镜像、cid marker、raw MIME 不保留 Content-ID、跨规则转发去重。

## 2026-11-30 幽灵外部镜像文件夹（f126d67 / 9cb2280，生产 .210）

- 现象：`.208` 部署后侧栏出现 10 个 `External <key> <hash>` 和 9 个 `外部 · Gmail（1kCL/eGLP） · …` 等空文件夹。生产库这些行的 `created_at` 全是 `2026-11-30T04:31:17Z`（容器启动时刻），磁盘目录 mtime 是 11-27/28，说明不是同步新拉，而是重启后被 maildir 扫描重新采纳。
- 根因：`.208` 首次包含 `e5d0e31 fix(maildir): adopt folders IMAP clients create on disk`，它把 Maildir 顶层任何 `.Name` 目录都当 IMAP 客户端新建文件夹 `ensureFolder`。旧版本删除外部账号时只删有 `external_imap_folder_states` 引用的目录，历史遗留的 `.External …` / 旧 Gmail 账号目录留在磁盘、没有 state，于是被当成用户文件夹重建。
- 修法：`discoverMaildirFolders` 识别 `外部 · ` 前缀与旧 `External <key> <hash>` 格式，未知镜像目录不再采纳；`pruneOrphanExternalMirrorFolders` 在每轮扫描前删除无 state、无 messages、且递归没有邮件文件的孤儿目录（Dovecot 元数据不算数据）。`f126d67` 先修基本孤儿，`9cb2280` 补递归空容器（`[Gmail]/所有邮件`）。回归 `maildir_mirror_orphan_test.go`、`maildir_mirror_container_test.go`；全量 `go test -parallel 2 ./internal/app` rc=0（258s）。
- 生产 `.210` 实测：文件夹 55→33、旧 `External`/`Gmail（*` 行 0、旧目录 0、总邮件仍 214、外部映射 99、三账号 last_status=ok。回滚 `.env.bak-before-210` / `/data/lanqin.db.before-210`。

## 2026-11-30 UI 视觉迭代（8e5d879，生产 .211）

- 目标：不改排版与功能，只提升观感/动效。新增冷调靛蓝色板（`--brand`/`--brand-soft`）、`--ease-out-quart`、认证页光斑、卡片层次阴影、输入聚焦品牌色。
- 动效：按钮 hover 轻抬/active 缩放、对话框遮罩 blur + 关闭旋转、侧栏与邮件行 2px 品牌指示条、骨架 shimmer；全部受 `prefers-reduced-motion` 降级。
- 未改布局；外部 IMAP 布局回归三档 4/4，`pnpm run check` rc=0。生产 `.211` healthy、readyz 200；文件夹仍 33。视觉规范见 skill `references/ui-design.md`。

## 2026-11-30 圆角收紧（d97e589，仅 Bero）

- 用户反馈整体圆角太圆、不够硬朗科技风；全局 `--radius` 6px → 3px，控件/卡片/弹窗/头像/开关统一收紧，不改布局。
- `pnpm run check` rc=0；Bero 已构建本地镜像 `v1.3.0-lanqin.213`，**未 push GHCR、未部署**。生产仍 `.212`。

## 2026-11-30 用户点名四项（仅 Bero）

- 侧栏：邮箱/个人中心/后台统一 16rem；`ResizablePanel` `defaultSize={263}`，实测可见 255px，与后台一致；个人中心去掉 `withHandle`。
- 标签色：NIPPON COLORS 12 色；后端 `labelPalette` + 迁移标记 `nippon-v1`，前端 `LABEL_PALETTE` 同序；旧的 `hsl(...)` 自动色会被覆盖，手设 `#` 色保留。
- 头像：新增 `UserAvatar`，图片加载中只显示中性底色，不再先闪姓名首字；失败才回落首字。
- 按钮/阴影：`--control-shadow` / `--control-shadow-hover` / `--panel-shadow` / `--overlay-shadow` 四级 token；Button、Input、Textarea、Select、Card、Dialog、Toast、Tooltip 统一引用，移除 `shadow-sm` 和一次性按钮阴影。
- 验证：`pnpm run check` rc=0；`go test ./internal/app -run 'TestLabelColor|TestMigrateLabelColors|TestNewLabelGetsDistinctPaletteColor'` PASS；三页侧栏实测 255px。
- 追加第 5 项：按 Shift 不再给邮件行画蓝框。新增 `InputModalitySync`：只有 Tab/方向键/Enter/空格/Esc 进入 keyboard 模式，pointerdown 进入 pointer 模式；邮件行改用 `.mail-focus-row`，键盘导航仍有 2px inset ring。Playwright 复现：点击行后 Shift `box-shadow: none`，Tab 回焦 `inset 2px` ring。
- 追加第 6/7 项：侧栏顺序改为「邮件 → 外部邮箱 → 文件夹 → 标签」；外部账户展开三角改为折叠朝右（`-rotate-90`）、展开朝下（0）。Playwright 实测 extY=557 < folderY=637，chevron collapse `rotate:-90deg` / expand `none`。
- 追加第 8 项：右键菜单删除与「移动到」重复的「归档 / 移入回收站 / 移入垃圾邮件」，只保留「移动到」子菜单；详情页 ⋯ 菜单同步去掉回收站/垃圾邮件直项。Playwright 右键菜单实测只剩 移动到 + 已发送/已归档/垃圾邮件/已删除。

## 2026-11-30 圆角微调 4px（4b9f613，仅 Bero）

- 用户看完 .213 后把圆角定为 4px；`--radius` 3px → 4px。`pnpm run check` rc=0；Bero 构建本地镜像 `.214`，未 push/未部署；生产 `.214`（已由用户要求上线）。

## 2026-11-30 UI 视觉迭代续：列表空状态（仅 GitHub，未部署）

- 目标：邮件列表空掉时不再是一行灰字（原先桌面/手机/待发送三处都是 `p-8 text-center text-sm`），与设置页既有空状态视觉对齐。
- 改动：`apps/web/src/pages/mail.tsx` 抽出 `MailEmptyState`（圆角图标容器 + 标题，沿用「发送队列为空」现成版式的 `bg-muted` 圆底、`min-h-52` 居中）；`emptyMailIcon()` 按视图/文件夹给图标（搜索→放大镜、星标→星、标签→标签、待发送→时钟、Inbox/Sent/Drafts/Trash/Spam/Archive 各用对应图标，其余→打开的信封）。桌面分栏、移动紧凑列表、待发送三个空状态改用它；紧凑视图加可选 `emptyIcon` 属性，由父层按同一规则传值。
- 动效：`index.css` 加 `.mail-empty` 260ms `--ease-out-quart` 浮入（位移 4px），`.mail-empty-icon` 内描边一层；`prefers-reduced-motion` 由全局降级规则接管。
- 未改布局/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` + `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0，含 shadcn 规则、ESLint、prettier --check、tsc、vite build。未构建镜像、未推 GHCR、未碰生产。



## 2026-11-30 UI 视觉迭代续：管理端数据表格（仅 GitHub，未部署）

- 目标：管理端各表格（用户/邮箱/别名/全部邮件/投递队列）此前是裸 shadcn 表格——表头无底色、行悬停偏重、右侧固定操作列用 `bg-background` 在白色卡片上露出一条浅灰竖带。只改外观，不动列宽、行高与任何交互。
- 改动：`components/ui/table.tsx` 给表格加 `data-table` 类、表头 `bg-muted`、表头字号收到 12px + `tracking-wide`、行分隔线降到 `border-border/60`；`index.css` 新增 `--table-row-hover`（浅色 `#f6f8fa` / 深色 `#1b1f28`）与 `.data-table` 规则（160ms 整行提亮、`tabular-nums` 数字对齐），右侧固定列改用 `data-sticky-column` 标记、底色跟卡片并在悬停时与整行同色。
- 验证：`npx prettier --write` 三文件无改动；`pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 全过），产物 CSS 含 `.data-table` 规则与两套 `--table-row-hover`。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：详情占位（仅 GitHub，未部署）

- 目标：桌面端打开邮箱时右侧约 2/3 屏是「灰色信封 + 一行字」，是应用里最大的空白面。延续列表空态，给一个安静的视觉落点，不改文案与任何交互。
- 改动：`pages/mail.tsx` 详情占位改为 `mail-detail-empty`：64px 圆角图标容器（`bg-muted/80` + 发丝边 + 极淡品牌色投影）、品牌色信封图标（48px→28px 更克制）；`index.css` 新增 `::before` 径向渐变光晕（浅色 `brand/0.055`、深色另设 `0.032` 防发光）与 320ms 浮入（受全局 `prefers-reduced-motion` 降级）。
- 验证：`pnpm run check` rc=0；静态站 mock 截图浅/深两套，实测光晕峰值仅 249,250,251 → 243,246,251（深色 16,19,27 → 17,22,32），无块状/过亮；浅色图标块 228,232,238 可辨。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：列表阅读层级（仅 GitHub，未部署）

- 目标：桌面端已读/未读的区分只剩发件人颜色和小图标（发件人恒 semibold、主题恒 medium），一屏几十封时扫不出哪些读过。只改字重，不动行高、栅格与任何交互。
- 改动：`components/mail-message-row.tsx` 两套行都把字重绑到 `isRead`——未读发件人/主题 `font-semibold`，已读 `font-normal`（发件人 `text-foreground/75`）；移除紧凑行整行的 `font-semibold`（原先未读时摘要和日期也被一并加粗）。
- 验证：`npx prettier --write` + `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build）。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：附件条目（仅 GitHub，未部署）

- 目标：阅读视图的附件是「上下两层描边 + 一个 16px 回形针」——外层卡片一圈边框、每个附件再一圈边框，图标对文件类型没有任何提示，是详情页里最像表单的一块。只改外观，不动文件名/大小/按钮的位置与交互。
- 改动：`components/mail-attachment.tsx` 每个附件行由 `rounded-lg border p-3` 改成填充式 `rounded-xl bg-muted/40`（悬停 `bg-muted/60`），文件类型改为 36×36 图标块（`bg-card`，深色 `bg-muted/70`，发丝边 + 极淡阴影），按 MIME/扩展名映射 `FileText/FileImage/FileSpreadsheet/FileArchive/File`；悬停时图标块描边与图标转品牌色（`brand/30`）；文件名加 `font-medium`，大小行加 `tabular-nums`。附件区容器（`mail-detail.tsx` 与 `mail.tsx` 两处）由 `rounded-lg border` 收到 `rounded-xl border-border/70`，去掉双层重描边。
- 验证：`npx prettier --write` + `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0。静态构建 + 1440 宽 mock 实测：行高仍 60px（与改动前一致）、图标块 36×36、圆角 6px、无横向溢出；浅/深两套截图确认层次（浅色白块浮在灰行上、深色 `muted/70` 比行底色亮）与悬停品牌色生效。未构建镜像、未推 GHCR、未碰生产。


## 2026-11-30 UI 视觉迭代续：详情动作层级（仅 GitHub，未部署）

- 目标：阅读页操作区是一排同规格描边按钮，唯一的主操作「回复」和辅助动作（全部回复/转发/归档）视觉权重完全相同；同时桌面端「删除」用实心红按钮，成了整个页头最抢眼的一块，危险操作的视觉权重高于主操作。只调外观，不改按钮顺序、尺寸、文案与任何交互。
- 改动：`pages/mail.tsx`（桌面详情）与 `components/mail-detail.tsx`（紧凑/移动详情）里「回复」由 `variant="outline"` 改为 `variant="default"`（近黑主按钮，沿用 shadcn new-york 的 primary），一屏只留一个主操作；「删除」由实心 `destructive` 改为描边 + 危险色文字（`border-destructive/30 text-destructive`，悬停 `hover:border-destructive/50 hover:bg-destructive/10`），危险语义保留但不再压过主操作。
- 未改布局/结构/交互，未动 `.mail-html` 正文样式；按钮仍是 `size="sm"`、同一位置、同一顺序，`flex-wrap` 换行行为不变。
- 验证：`npx prettier --write` 两文件无额外改动；`pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）跑完 shadcn 规则、ESLint、prettier --check、tsc 并完成 vite build（2419 modules，rc=0，日志末尾为 `✓ built in 808ms`）。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：分隔线发丝化（仅 GitHub，未部署）

- 目标：三栏骨架的分隔线一律是 100% 的 `--border`（浅色 89% 亮度），顶栏线 + 两条竖向分栏线 + 行线 + 侧栏底部线叠在一起，网格比 seek.li 重；这也是 skill `references/ui-design.md` 里记录的第四处实际差距。只改线的不透明度，不动尺寸、栅格与交互。
- 改动：`pages/mail.tsx` 侧栏右边线/侧栏头部分隔/列表工具条/分栏头（移动 + 紧凑）/定时发送与发送队列头/分页脚/侧栏底部/桌面详情标题块 → `border-border/70`，两个列表的行线 → `border-border/60`；`components/mail-message-row.tsx` 紧凑行 `border-b` 补 `border-border/60`（桌面行本来就是 /60，之前两套不一致）；`components/mail-detail.tsx` 头部分隔与主题块分隔同档；`components/ui/resizable.tsx` 两个分栏手柄 `bg-border` → `bg-border/70`。
- 结论值：浅色下 1px 线由 ≈`#e3e6ea` 降到 ≈`#edeff2`，深色由 ≈`#2b2f3a` 降到 ≈`#222631`，与既有卡片/发丝边语言统一；选中行左侧品牌指示条因此更突出。
- 验证：`npx prettier --write` 四文件 → `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2419 modules）；产物 CSS 实查含 `.border-border\/70{border-color:color-mix(in oklab, hsl(var(--border)) 70%, transparent)}`、`.border-border\/60`、`.bg-border\/70`（Tailwind 4 用 color-mix 落地，另有不支持的浏览器回退到实色）。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：激活态/聚焦态统一（仅 GitHub，未部署）

- 目标：应用里「激活」有两种语言——侧栏、列表筛选、邮件行用品牌靛蓝（`bg-brand-soft text-brand`），而写信工具栏的加粗/斜体/字号/颜色/高亮/表情等按下态仍是旧的 `bg-primary/10 text-primary`（近黑灰），看起来像未选中的普通按钮；列表「筛选」下拉也没有任何生效反馈。
- 改动：`components/mail-compose-dialog.tsx` 与 `components/mail-composer-parts.tsx` 的 7 处按下态统一改成 `border-brand/35 bg-brand-soft text-brand shadow-sm hover:bg-brand-soft/80`，并把原先靠 `variant={active ? "secondary" : "ghost"}` 切换的背景改为显式类（避免 secondary 底色与品牌底色互相覆盖）；`pages/mail.tsx` 桌面列表「筛选」触发器在 `mailFilter !== "all"` 时显示品牌底色，默认态与搜索框对齐（`border-input bg-background/80 shadow-sm`）并补 `focus-visible` 品牌环；两处列表搜索框图标加 `group-focus-within:text-brand/80` 过渡。
- 未改布局/尺寸/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 三文件（无改动）→ `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2419 modules）；产物 CSS 含 `.border-brand\/35`、`.bg-brand-soft`、`.hover\:bg-brand-soft\/80`、`.group-focus-within\:text-brand\/80`，且已无 `border-primary/35`。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：浮层层次与入场（仅 GitHub，未部署）

- 目标：右键菜单、下拉、选择器三类浮层还是 Tailwind 默认 `shadow-md`/`shadow-lg`（近乎纯黑硬影），边框 100% `--border`、菜单分隔线用 `bg-muted` 或 `bg-border`，跟上一轮发丝线、卡片层次不在一个体系里；自绘右键菜单（邮件列表、侧栏文件夹、资料页）完全没有入场过渡。
- 改动：`index.css` 新增 `--overlay-shadow`（浅色 `inset 0 1px 0 #fff/0.8 + 0 1px 2px + 0 16px 40px -24px`；深色降亮度的深影）与 `ui-pop-in`（140ms 上浮淡入，`prefers-reduced-motion` 由全局降级接管）；`components/ui/dropdown-menu.tsx`（Content/SubContent）与 `select.tsx` 的 Content 换成 `border-border/70` + `shadow-[var(--overlay-shadow)]`，两者 Separator `bg-muted` → `bg-border/60`；`pages/mail.tsx` 的侧栏/邮件两个自绘菜单与 `pages/profile.tsx` 的账号切换下拉套同一表面 + `ui-popover-enter`，菜单内 6 条分隔线统一 `bg-border/60`；`tooltip.tsx` 补一层 `0 8px 24px -14px` 投影。
- 未改布局/尺寸/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 六文件 → `pnpm run check`（node:26-bookworm-slim + pnpm@12.23.0）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2419 modules，`✓ built in 765ms`）；产物 CSS 实查含两套 `--overlay-shadow`、`.shadow-\[var\(--overlay-shadow\)\]{--tw-shadow:var(--overlay-shadow);box-shadow:...}`、`.ui-popover-enter` 与 `ui-pop-in` 关键帧、`.bg-border\/60`。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：勾选控件与选中标记（仅 GitHub，未部署）

- 目标：选择类控件是应用里最后一组「浏览器默认感」明显的元素——列表表头的「选择当前页」在部分选中时仍显示对勾（与全选无法区分）；勾选框没有 hover 反馈；开关 thumb 用 `shadow-lg` 重影、状态切换只有颜色过渡；下拉/选择器里的已选项对勾是默认前景色，与全局品牌激活语言脱节。只改外观与状态提示，不动尺寸、行高、栅格与交互。
- 改动：`components/ui/checkbox.tsx` 根加 `group/checkbox` 与 150ms 颜色/描边过渡，未选中 hover 品牌描边，半选补 `data-[state=indeterminate]:bg-primary` 并把指示图标拆成 `Check` / `Minus` 两枚按 `data-state` 显隐（半选现在显示减号）；`components/ui/switch.tsx` 轨道过渡改 200ms ease-out、选中 hover `bg-primary/90`、未选中 hover `bg-muted-foreground/30`，thumb 阴影 `shadow-lg` → `shadow-sm` 并补 200ms ease-out；`components/ui/dropdown-menu.tsx` 的 Checkbox/Radio 指示与 `components/ui/select.tsx` 的 Check 改 `text-brand`。
- 未改布局/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 四文件无改动；`pnpm run check`（宿主 node 26.12.1 + pnpm）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2419 modules）；产物 CSS 实查 `:is(:where(.group\/checkbox)[data-state=checked] ...:block)`、`data-[state=indeterminate]:bg-primary`、`data-[state=unchecked]:hover:bg-muted-foreground/30` 与 `.text-brand` 均在，且 group 规则排在 `.hidden{display:none}` 之后。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：写信窗口表面层级（仅 GitHub，未部署）

- 目标：写信弹窗是应用里最后一处仍用 100% `--border` 的密集表面——标题栏、4 个字段行、两排工具栏、正文区、引用块、附件区与页脚叠了 8~10 条实色分隔线，比邮件页已发丝化的骨架重一档；字段标签与输入值同为 16px 全前景色，层级扁平。
- 改动：`components/mail-composer-parts.tsx` 的 `ComposeField` 行线改 `border-border/70`，标签 `text-foreground` → `text-muted-foreground`（聚焦时 `group-focus-within:text-foreground`），行加 `group`/`transition-colors` 与 `focus-within:border-brand/35` 作为克制焦点提示；`components/mail-compose-dialog.tsx` 的标题栏、工具栏（两排）、正文区、引用块、附件区与缺失附件提示统一 `/70` 发丝线，页脚改 `bg-muted/20` 与正文分层，工具栏「附件 25 MB」小签和已选附件 chip 由透明描边改为 `bg-muted/30~40` 填充。
- 未改布局/尺寸/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 两文件无改动 → `pnpm run check`（宿主 node 26.12.1 + pnpm，与上一轮一致）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2419 modules）；产物 CSS 实查含 `border-border/70`、`focus-within:border-brand/35`、`group-focus-within:text-foreground` 与 `bg-muted/20|30|40`。未构建镜像、未推 GHCR、未碰生产。
## 2026-11-30 UI 视觉迭代续：状态徽章色块层级（仅 GitHub，未部署）

- 目标：`Badge` 的 `default` 是实心 `bg-primary`——浅色下是近黑药丸（「启用」「正常」「超级管理员」「当前」全用），深色下 `--primary` 是 96% 亮度的近白，每个状态列都变成一块亮白实心；`destructive` 同理是实心红块；`secondary` 无边框浮在表格上。只改外观，不动尺寸、文案、位置与任何交互。
- 改动：`components/ui/badge.tsx` 四个变体改为同一套「柔和色块 + 发丝边」：`default` → `border-brand/25 bg-brand-soft text-brand-strong`（文字用新增的 `--brand-strong`，浅色 `221 72% 42%` 对软底 6.5:1，深色 `217 91% 72%`），`secondary` → `border-border/70 bg-muted/60 text-muted-foreground`，`destructive` → 与投递队列徽章同一套 `red-200/red-50/red-700` 与深色 `red-900/red-950/red-300`，`outline` → `border-border/70` 保持前景色；基础字重 `font-semibold` → `font-medium`，去掉静态徽章上无意义的 hover 变色与 `shadow`。
- 顺带：侧栏外部邮箱文件夹的未读数原先是 `Badge`（px-2.5 填充药丸），与系统文件夹的 `text-xs tabular-nums text-muted-foreground` 纯数字不一致；改为同一写法，侧栏只剩一种未读计数语言。
- 未改布局/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 四文件无改动 → `pnpm run check`（宿主 node 26.12.1 + pnpm）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2419 modules）；产物 CSS 含 `--brand-strong`、`.text-brand-strong`、`.border-brand\/25`、`.dark\:bg-red-950\/50`、`.dark\:text-red-300`；静态页 getComputedStyle 实测浅色徽章底 `rgb(236,241,254)`/字 `rgb(30,79,184)`，深色底 `rgb(28,39,64)`/字 `rgb(119,168,249)`，暗红徽章深色为 `oklab(0.258 … / 0.5)` 不再是红-50 亮块。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：详情元信息面板与动作图标（仅 GitHub，未部署）

- 目标：详情页发件人面板是每封邮件都会看到的表面，但有三处和全站语言不一致——① 40px 头像是实心 `bg-primary`，浅色下近黑、深色下变成一块近白亮块，比标题还抢眼；② 面板边框仍是 100% `--border`，地址 chip 又自带一轮 100% `ring`，在一张 `bg-muted/20` 软底上形成两层实边；③ 右上动作区六个按钮里，「回复/全部回复/转发/投递时间线」有图标，「归档/删除」没有，一排按钮只有两种密度。只改外观，不动面板结构、字段顺序、按钮尺寸与任何交互。
- 改动：`components/mail-detail.tsx` 的 `MessageMetaPanel` 面板边框改 `border-border/70`；发件人头像由 `bg-primary text-primary-foreground` 改为 `bg-brand-soft text-brand-strong ring-1 ring-inset ring-brand/20`（浅色 `rgb(236,241,254)` 底 / 深色 `rgb(28,39,64)` 底，与状态徽章同一套柔和色块）；地址 chip 由 `ring-border` + `bg-background` 改为 `ring-border/70` + `bg-background/60`，文字降一档到 `text-foreground/90`；标签行「+」按钮描边 `/70`、hover 改品牌软底。动作区：归档补 `Archive`、取消归档用 `ArchiveRestore`、删除补 `Trash2`（桌面端三处改动在 6341d5b 里随用户会话的侧栏调整一并提交；紧凑端 2d0f1a9 已补 Archive，本轮补上取消归档的 ArchiveRestore）。顺带把 `components/mail-attachment.tsx` 图标块唯一一处一次性 `shadow-[0_1px_1px_...]` 换成 `--control-shadow`，消除最后一个阴影 token 例外。
- 未改布局/尺寸/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 三文件 unchanged → `pnpm run check`（宿主 node 26.12.1 + pnpm）rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。Playwright mock 1440/1180/1024/760/390 五档：无横向溢出（scrollW==clientW）、标题与动作区无重叠、动作按钮均 32px 高且全部带图标；浅/深截图确认头像不再是实心黑/白块（浅色 `rgb(236,241,254)`、深色 `rgb(28,39,64)`），地址 chip 边框与面板同档。`apps/web/scripts/mail-compact-detail-actions-regression.cjs` 3/3 pass（移动端「移动到文件夹/移出回收站」未受影响）。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：选择/激活反馈收口 + 侧栏像素宽度（仅 GitHub，未部署）

- 目标一：把残留的旧 `primary` 强调收口到 `brand`。深色下 `--primary` 是 96% 亮度的近白，实心 `bg-primary` 头像/Logo 会变成亮白块；选中的邮箱卡片又是近黑描边，和侧栏/列表的品牌激活语言不一致。
- 改动（其中颜色部分随并发提交 `aeb8871` 一并入库，该提交同时含「右键菜单去重」）：`user-avatar.tsx` 失败回落由 `bg-primary text-primary-foreground` 改为中性 `bg-muted text-foreground`；`protected-layout.tsx` 后台 Logo 块改 `bg-brand-soft text-brand-strong ring-1 ring-inset ring-brand/20`；`profile.tsx` 选中邮箱卡片 `border-primary` → `border-brand/60`、共享卡片图标块 `bg-brand-soft text-brand-strong`、审计事件圆点 `bg-brand`、两处自定义范围竖线 `border-brand/25`；`mail.tsx` 移动端刷新中 `bg-primary/5 text-primary` → `bg-brand-soft text-brand`，文件夹/标签拖拽落点 `bg-accent/60` → `bg-brand-soft/60`、上下指示线 `border-t/b-primary` → `brand`；`mail-message-row.tsx` 批量勾选行新增 `bg-brand-soft/70`（悬停 `bg-brand-soft`，选中详情行仍 `bg-accent` 优先）；`ui/sheet.tsx` 抽屉阴影 `shadow-lg` → `--overlay-shadow`、遮罩补 3px blur 与 `border-border/70`。
- 目标二（本提交）：三页侧栏「同宽 255px」只在 1440 视口成立。`ResizablePanel` 的 `defaultSize={263}` 与相邻 `85%` 面板混用单位，初次布局按比例压缩：1920=266 / 1440=255 / 1280=249 / 900=231，而后台固定 256。
- 修法：`mail.tsx` 与 `profile.tsx` 的侧栏 `ResizablePanel` 加 `groupResizeBehavior="preserve-pixel-size"`；挂载后 rAF 内按 `getSize().inPixels` 校正到 255（偏差 >1 才 `resize(255)`）；折叠后的图标按钮补 `aria-label="展开侧栏"`。
- 验证：`pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build）；Playwright 5/5（勾选行品牌底、侧栏 255、外部邮箱在文件夹上方、三角 collapsed `rotate:-90deg` / expanded `none`、移动抽屉 `blur(3px)` + overlay 阴影）；侧栏回归已落库 `apps/web/scripts/sidebar-width-regression.cjs` 18/18（`/` 与 `/profile` × 900/1024/1280/1440/1600/1920 均 255，窗口缩放保持、拖动可调、收起展开正常）；`apps/web/scripts/shell-layout-regression.cjs` 4/4（后台侧栏 256）。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：个人中心数据卡与容量进度条（仅 GitHub，未部署）

- 目标：个人中心「账号配额」的限值瓦片是 100% 实边、无底色，5 张统计卡只有裸数字（`容量 90.0%` 只是文字），是资料页最像表格的一块；只改外观，不动栅格、字段与任何交互。
- 改动：`LimitBadge` 改 `border-border/70 bg-muted/30`（软底 + 发丝边，与状态徽章/空态同套），单位降一档 `text-muted-foreground/80`；`StatsSummary` 计数卡 `tabular-nums`、标签上移 1 档间距；容量卡新增 4px `role="progressbar"` 进度条（轨道 `bg-muted`，填充 `bg-brand`，≥90% 转 `bg-destructive`，500ms width 过渡受全局 reduced-motion 降级）；附件/容量两张复合数值改 `text-xl`，避免 1280 视口下 `9.0 GB / 10.0 GB` 折成两行；`EmptyState` 虚线框收到 `border-border/80` + `bg-muted/20`。
- 验证：`npx prettier --write` + `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。Playwright 静态站 mock `/api/me/stats` 三档（1280/900/1600）实测：进度条 1 条、高 4px、填充 90%/42% 与 `aria-valuenow` 一致、90% 填充 `rgb(221,44,44)`、42% 为品牌蓝 `rgb(59,115,237)`、无横向溢出；深色截图确认瓦片与卡片有区分但不发光。回归红线：`verify-brand-selection` 5/5（侧栏 255、外部邮箱在文件夹上方、三角 `-90deg`/`none`、勾选行品牌底、抽屉浮层 token），`check-shift-focus` 空白无蓝框 + 右键菜单无归档/移入回收站直项，`check-avatar-flash` 加载中中性底不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：数据统计面板（仅 GitHub，未部署）

- 目标：数据统计页最后两块「自成一套」的表面——`MailStatistics` 三张卡显式 `shadow-none`，与同页顶部刚做过的个人中心统计卡（`--panel-shadow`）不是一层；文件夹分布条与阅读圆环用近黑前景色，存储条 10px 实红；切换钮 `secondary/ghost` 在浅色下几乎看不出选中。只改外观，不动栅格、字段与交互。
- 改动：三张卡去掉 `shadow-none`；指标图标块 `bg-muted/60` + `ring-border/50`；`邮件数量/存储用量` 改 `variant="ghost"` + 品牌软底按下态（`border-brand/30 bg-brand-soft text-brand`）；文件夹条、圆环进度统一 `bg-brand` / `text-brand`，圆环底轨 `muted-foreground/20`；存储条 10px→6px，≥90% 仍 `destructive`；三处进度条统一 500ms `ease-out` + `motion-reduce:transition-none`；阅读/未读与附件分隔线 `border-border/70`，数值 `tabular-nums`。
- 验证：`npx prettier --write`（无改动）+ `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。新探针 `verify-stats-visual.cjs` 8/8：四张卡 panel shadow 完全一致、切换钮品牌底（b>r+8）、6 条文件夹条为品牌蓝、圆环底轨 alpha 0.2、90% 存储条红/6px、分隔线 alpha 0.7、深色卡阴影+品牌条、reduced-motion 下 `transition-property=none` 且 42% 填充为品牌蓝。八项红线：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无重复直项、外部邮箱 557<637 且三角 `-90deg`/`none`、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：个人中心表面去边框化（仅 GitHub，未部署）

- 目标：个人中心的只读信息行与列表条目仍是「白底 + 100% 实边 + p-3」的输入框语言，和同页已软底化的配额头像、空状态、容量瓦片不是一套；同一页面里左侧表单是白底描边，右侧列表也白底描边，联系人/签名条目看起来像未填写的输入框。只改表面，不动布局、间距档与任何交互。
- 改动：`pages/profile.tsx` ① 角色/账号状态/创建时间、2FA 认证状态、Linux.do 绑定状态改为无边框 `bg-muted/30` 数据瓦片，标签文字降为 `text-muted-foreground`，创建时间 `tabular-nums`；② 联系人、签名、收件规则、被拦截/白名单、邮箱共享、API Token、外部同步记录等列表条目去掉边框，改 `bg-muted/40`（同步空记录/统计加载 `bg-muted/30`），与左侧白底描边输入框形成「展示 vs 编辑」区分；③ 外部账号卡、签名表单、勾选范围项保留 `border-border/70` + `bg-muted/20` 软底（可交互需要边界），hover 仅对勾选项加 `bg-muted/40`；④ 页面头部与共享区外壳分隔线统一 `border-border/70`。
- 验证：`npx prettier --write` 后 `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build）。Playwright 1440 浅/深 + 390 移动端：`overflowX=0`，只读瓦片 computed 为 0px 边框 + `bg-muted/30`，截图确认联系人/Token 条目不再像输入框；八项红线 `sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无重复直项、外部邮箱 557<637 且三角 `-90deg`/`none`、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：发送状态表面（仅 GitHub，未部署）

- 目标：`待发送 / 发送队列` 这组视图是应用里最后一块没跟上「柔和色块 + 发丝线 + 品牌强调」的表面——待发送的「取消发送」在整个应用里唯一还是实心红按钮（一列定时邮件就是一片红）；两个视图的状态徽章各有一套（待发送走裸 outline，队列走彩色块）；队列筛选条里三个控件是纯白底（与全站 `bg-background/60` 的输入框不一致）且时间范围框的聚焦环还是旧的 `ring-ring`；移动端「筛选」计数 chip 还是最后的实心近黑药丸；队列空态自己写了一份（与 `MailEmptyState` 近似但不同）；投递时间线用近黑圆点 + 100% 分隔线。
- 改动（`pages/mail.tsx`）：① `MailEmptyState` 增加可选 `action`，队列空态改用它（带「重置筛选」链接）；② `ScheduledSendRow` 取消按钮由 `variant="destructive"` 改为 `variant="outline"` + `border-destructive/30 text-destructive hover:bg-destructive/10`（与详情页删除同一条危险操作语言），失败行的「移除记录」用中性 outline；③ `ScheduledStatusBadge` 与 `SendQueueStatusBadge` 同一套柔和色块 + 1.5px 圆点（pending=zinc、sending=amber、failed=red、sent=emerald、canceled=zinc-dim，均带深色变体），字重 medium；④ 队列头部去掉唯一的 `bg-muted/15` 整条底色，与待发送/列表视图头部一致；筛选条的状态 Select 与两个搜索框去掉 `bg-background` 覆盖（回到输入框统一 `bg-background/60`），时间范围容器补 `border-input`、hover、`focus-within:border-brand/50 ring-brand/20` 与 200ms 过渡；⑤ 移动端筛选计数 chip 由实心 `bg-foreground text-background` 改品牌软底 `bg-brand-soft text-brand-strong ring-brand/20`；⑥ 骨架屏行线 `border-b` → `border-border/60`；⑦ 投递时间线竖线 `border-border/70`、圆点 `bg-brand`、空态改虚线软底（`border-border/80 bg-muted/20`）。
- 顺带修同主题的状态色深色缺陷（`pages/profile.tsx`）：邮箱「● IMAP/POP3/SMTP」三个能力徽章原是浅色 `bg-emerald-100 text-emerald-700`、深色模式下是亮浅绿块，改为同一套 emerald 柔和块 + 圆点（`capabilityBadgeClass`）；一次性 API Token 的「只显示一次」提示原是 `border-amber-300 bg-amber-50 text-amber-950` 无深色变体（深色下变米黄亮块、近黑字），补深色 amber 与软化底色，内嵌 code 边线改 `border-border/70`。
- 验证：`npx prettier --write` 两文件 → `pnpm run check`（宿主 node 26.12.1 + pnpm，shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）rc=0。新探针 `apps/web/scripts/mail-send-status-visual-regression.cjs` 6/6：待发送徽章为发光度 0 的浅色块 + 圆点 + 500 字重；取消按钮非红色填充且带 `border-destructive/30` + 红字；队列搜索框与状态 Select 背景完全一致且非纯白；队列空态 `.mail-empty` 文案正确；390 宽下筛选 chip 真实计算为品牌蓝（b>r+8）且带重置入口；深色下徽章底色 oklab L=0.21（暗块）不是亮块。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无重复直项、外部邮箱 557<637 且三角 `-90deg`/`none`、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。


## 2026-11-30 UI 视觉迭代续：管理端概览与列表表面（仅 GitHub，未部署）

- 目标：管理端是最后一块没跟上前几轮表面语言的模块——数据表格已在 `.116` 前统一过，但绕过表格的表面仍是旧写法：概览的「系统状态」瓦片是无底实边块、「首次配置」是 5 个带框按钮堆叠、DNS/运行提示行是 100% 实边、Empty 是裸虚线；6 个页面的移动端列表卡同样是 `rounded-lg border p-4`；权限选择与用户详情弹窗里的只读行也是实边。只改外观，不动栅格、字段顺序、按钮尺寸与任何交互。
- 改动（`pages/admin.tsx`）：① `Stat` 顶部统计卡图标块改 `bg-muted/60 + ring-border/50`，数值补 `tabular-nums`；② 概览 `InfoBox` 改无边框 `bg-muted/30`、标签补 `mt-1`；`InfoLine` 改无边框软底行、标签 `text-muted-foreground`、值 `tabular-nums`；`DomainBadgeRow` 改 `bg-muted/30`；`Empty` 改 `border-border/80 + bg-muted/20`（与资料页 `EmptyState`、邮件列表空态同套）；③ 「首次配置」按钮由 `outline` 改 `ghost + bg-muted/40`（无硬框），完成图标由 `text-green-600` 改 `text-emerald-600 dark:text-emerald-400`；④ 用户（移动端）、权限组、域名、邮箱（移动端）、别名（移动端）、全部邮件（移动端）、发送审计（移动端）、投递队列（移动端）列表卡统一 `rounded-lg bg-muted/40 p-4`；⑤ 权限分类块/权限选项/账号配额编辑器改 `border-border/70 bg-muted/20`，选项行补 `hover:bg-muted/40`（禁用时保持不可点态）；用户详情配额行、管理端邮件详情元信息与附件区改软底，附件行改白色填充行；⑥ 设置标签条、邀请码表格外壳、DNS 记录卡、两个说明框的 100% 边框收到 `border-border/70`；邮件同步的最近错误行改 `bg-destructive/5`。
- 验证：`npx prettier --write` → `pnpm run check`（宿主 node 26.12.1 + pnpm 10.28.2；shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）rc=0。新探针 `/root/.hermes/cache/scratch/verify-admin-surface.cjs` 9/9：概览瓦片与信息行 `border-width 0` + 软底、首次配置按钮透明边框 + 软底、域名行无边框、Stat 数值 `tabular-nums`、1440 无横向溢出、深色瓦片 oklab L=0.257 非亮块、390 用户卡无边框软底且无溢出；浅/深/移动三张截图人工复核层次正常。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无重复直项、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：备份与恢复表面（仅 GitHub，未部署）

- 目标：管理端「备份地点」整块（`backup-*.tsx` 11 个文件）是最后没跟上前几轮表面语言的模块——两张主卡是 `rounded-xl border bg-background`（无阴影、100% 实边），子面板（加密/计划/保留/Drive 授权/云端发现/覆盖恢复）是裸 `border` 描边，说明块与状态块一律 `rounded-md border p-3`，任务行同样是描边按钮；与刚收口的管理端概览/列表（`border-border/70` + `bg-muted/*` 软底 + `--panel-shadow`）不是一套语言。只改外观，不动栅格、字段顺序、按钮尺寸与任何交互。
- 改动：
  - 两张主卡（`backup-destinations-section.tsx`、`backup-upload-panel.tsx`）改为 Card 语言：`rounded-lg border border-border/80 bg-card shadow-[var(--panel-shadow)]`；头部与左栏分隔线收到 `border-border/70`，移动端地点选择条同色。
  - 子面板（加密/计划/保留/Drive 授权/云端发现/覆盖恢复）统一 `border-border/70 bg-muted/40`；`drive-client` 块改 `border-border/70 bg-background` 形成子层级。
  - 说明/状态/单行任务块从描边改为软底：`rounded-md bg-muted/60 p-3`（任务列表行、采集摘要、manifest 清单、云端索引条目、计划与密码说明全部同套），`border-*` 归零。
  - 地点选中行由白底实边改 `bg-card + --control-shadow`；左栏列表列 `bg-muted/60` 让选中白卡浮起来；详情头部 12×12 图标块改 `bg-muted/50 + ring-1 ring-border/50`（与统计面板指标块同套）。
  - 「覆盖恢复」不可逆警告从灰描边改为暖色块 `border-amber-200 bg-amber-50/80 text-amber-950` + 深色变体，并补 `TriangleAlert` 图标（纯颜色提示对色弱不友好）；这是本模块唯一保留的彩色块。
  - 数据排版：地点只读字段、计划周期/下次触发、任务时间、manifest、云端索引清单统一 `tabular-nums`。
- 验证：`npx prettier --write` → `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。新探针 `verify-backup-surface.cjs` 26/26：主卡 border alpha 0.8 + panel-shadow、头部/分隔线发丝、左栏灰底、选中行控件阴影、图标块 border 0 + ring、字段 tabular-nums、计划/覆盖恢复子面板灰底 + 发丝线、任务行透明边框 + 软底、计划弹窗说明块 border 0 + 软底、任务详情软底块与清单等宽、覆盖恢复警告为暖色（oklab b>0.02）、1440/390 无横向溢出、深色主卡与子面板 oklab L<0.4、控制台无 pageerror。浅/深/移动/警告四张截图人工复核：层次成立、无重叠错位、无刺眼白块。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5（含外部邮箱顺序与三角）、`mail-menu-keyboard` 6/6（键盘菜单/焦点恢复）。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：入口与认证表面（仅 GitHub，未部署）

- 目标：登录/注册卡片用 `bg-background`，实测 computed 与页面底色完全相同（都是 `rgb(249,250,251)`），只靠阴影分界；认证加载骨架还是 232px + `animate-pulse`（真实侧栏 255px + shimmer），首屏会跳一下；AuthError 是裸文字；404 图标块与详情空态语言不一致，主按钮图标还多了一层 `mr-2` 和 Button 自带 `gap-2` 叠加。
- 改动：登录/注册 `auth-card` 改 `border-border/80 bg-card`（并移除被 `.auth-card` 非分层 CSS 覆盖、实际不生效的 `shadow-[var(--panel-shadow)]`），登录「或」分隔线改 `bg-border/60`；`components/auth-states.tsx` 的 AuthLoading 重写为 255px `bg-sidebar` 骨架（头像/账户/写邮件/系统文件夹/标签分组/底部 + 内容标题与 10 行列表），统一用 `Skeleton` shimmer，移动端隐藏侧栏；AuthError 改为认证卡 + 红色警示图标 + 全宽重试；`pages/not-found.tsx` 图标块改 `size-16 border-border/70 bg-muted/80` + `text-brand/70`，页面 `bg-muted/20`，404 数字 `font-semibold tabular-nums`，去掉主按钮重复的 `mr-2`。
- 验证：`npx prettier --write` + `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。新回归 `apps/web/scripts/auth-entry-visual-regression.cjs` 7/7：登录卡浅色 computed `rgb(255,255,255)`（改动前 `rgb(249,250,251)`，与 body 同色）、深色卡面亮度高于页面但 <60、注册卡同白、404 图标块 1px 发丝边 + oklab 蓝色分量 -0.19、登录/注册/404 三页 390 无横向溢出、骨架侧栏 255px 且带 `linear-gradient`、390 下侧栏 `display:none`。AuthError 用 32s 超时等待截图验证浅/深两套；浅/深/移动截图人工复核。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无重复目标、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：入口空状态面板（仅 GitHub，未部署）

- 目标：`NoMailboxState` 与 `PermissionEmptyState`（无邮箱前台权限 / 无邮件查看权限 / 无定时发送 / 无发送队列 / 暂无邮箱）是空态体系里最后两块没跟上语言的表面——仍是 `rounded-lg border border-dashed` 裸边 + 48px 灰圆 + 灰图标，与列表空态、详情占位、404 的「虚线软底 + 64px 发丝图标块 + 品牌色图标」不是一套。只改外观，不动布局、文案与交互。
- 改动（`pages/mail.tsx` 两处）：面板加 `mail-empty`（260ms 浮入）与 `rounded-xl border border-dashed border-border/80 bg-muted/20`；图标容器 `size-12 rounded-full bg-muted` → `size-16 rounded-xl border border-border/70 bg-muted/80`，图标 `h-5 text-muted-foreground` → `h-7 text-brand/70`。
- 验证：`npx prettier --write` 无改动 → `pnpm run check` 全链通过（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。新回归 `apps/web/scripts/mail-access-empty-state-regression.cjs` 4/4：虚线 1px + 软底 alpha 0.2、图标块 64×64 发丝边、图标品牌蓝、`mail-empty-in` 入场、1280/390 无横向溢出、深色面板 alpha 0.2 不发光。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5（含外部邮箱顺序与三角）、`mail-menu-keyboard` 6/6、Shift 无蓝框 + 右键菜单无归档/移入回收站直项、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-11-30 UI 视觉迭代续：邮件列表状态标记（仅 GitHub，未部署）

- 目标：列表行里「什么需要我注意」有四种颜色语言——未读在紧凑行是黄色实心信封（全站除星标外唯一一处黄色），已读日期与未读日期同色，验证码 chip 是中性描边（整行唯一的 100% 实色边框，却又是最该点的元素），「全部/未读」分段控件与内部分隔线也是 100% 实线。只改外观，不动行高、栅格、列宽与任何交互。
- 改动：`components/mail-message-row.tsx` ① 紧凑行未读信封 `fill-yellow-200 text-yellow-500` → `fill-brand/10 text-brand`，已读 `MailCheck` 降到 `text-muted-foreground/60`；② 未读行的日期（紧凑 `formatDate`、桌面 `formatListDate` 与底部日期列）由 `text-muted-foreground` 提到 `text-foreground/75` 并补 `tabular-nums`；③ 验证码 chip 默认态 `border-border bg-transparent hover:border-foreground/25 hover:bg-accent` → `border-brand/25 bg-brand-soft/60 text-brand-strong hover:border-brand/40 hover:bg-brand-soft`，「已复制」的 emerald 态不动；④ 紧凑行 hover `bg-accent/50` 对齐桌面行的 `bg-accent/40`。`pages/mail.tsx`：桌面「全部/未读」分段容器 `border-border` → `border-border/70 bg-background/60`、内部分隔线同档、未选中 hover `bg-accent/60`、选中态补 `font-medium`；紧凑头「当前生效筛选」chip 由 `bg-accent text-foreground` 改品牌软底（与桌面筛选触发器同一语言）；分页脚范围与页码补 `tabular-nums`。
- 验证：`npx prettier --write`（两文件 unchanged）→ `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build）。新探针 `/root/.hermes/cache/scratch/verify-list-state-marks.cjs` 11/11：桌面未读日期比已读深（rgb 对比）、分段容器 border alpha 0.7、选中段品牌软底、chip 品牌软底（alpha 0.6）+ 发丝边（alpha 0.25）+ 文字 `rgb(30,79,184)`、1440/390 无横向溢出、移动端未读信封 `rgb(59,115,237)` 且已读图标无彩度、深色 chip 为暗块（oklab L 0.28）。红绿对照：同一探针在改动前构建上 7/11（日期同色、分段 alpha 1、chip 底透明、未读图标 oklch 黄色）。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无归档/移入回收站直项、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-12-01 UI 视觉迭代续：列表/详情的非内容态（仅 GitHub，未部署）

- 目标：邮件列表和详情面板的「载入 / 空 / 出错」三态是最后一块没跟上表面语言的区域——列表骨架是三条通用灰块（`border-b p-4`，桌面行 73px 而骨架只有 55px，加载完跳高度）；列表空态还是 40px 灰圆图标，与入口空态/详情空态的 64px 发丝瓦片+品牌色不是一套；列表与详情的错误态是裸文字+重试，没有落点。
- 改动：`pages/mail.tsx` ① `MessageSkeleton` 按两种列表模式分别排：详细模式三行（发件人+日期 / 主题 / 摘要，`px-3 py-1.5` + `space-y-2`，实测 73px 与真实 `mail-list-row` 等高）、紧凑模式两行网格；行线统一 `border-border/60`，容器 `aria-hidden`；② `MailEmptyState` 图标由 40px `rounded-full bg-muted` 灰圆改为 56px `rounded-xl border border-border/70 bg-muted/80 text-brand/70` 瓦片，图标 24px（`emptyMailIcon` 与两处调用同步 h-5→h-6）；删除 `index.css` 里只给它用的 `.mail-empty-icon` inset ring；③ 列表错误态复用 `MailEmptyState`（`TriangleAlert` + 「重试」按钮），外层 `role="alert"`；④ 桌面详情加载骨架改为与真实详情同结构（标题/动作占位、元信息软底、正文四行），去掉 100% `Separator`；详情错误态同一 56px 瓦片 + `role="alert"`。
- `components/mail-detail.tsx`：紧凑详情加载骨架同套（标题/动作 + 元信息软底 + 正文行），「邮件不存在」占位改为 `mail-empty` + 56px 瓦片 + `MailX`；移除已无用的 `Separator` 导入。`scripts/mail-empty-state-regression.cjs` 的过期定位器 `.text-center.text-sm.text-muted-foreground` 在当前空态结构上匹配不到（HEAD 上已失效），改为 `.mail-empty` 读取文案，断言不变。
- 验证：`npx prettier --write`（三文件 unchanged）→ `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2421 modules）。新回归 `apps/web/scripts/mail-noncontent-states-regression.cjs` 8/8：骨架 6 行 + 行线 alpha 0.6 + 73px 与真实行一致（差 0px）、空态瓦片 56×56 + 品牌蓝图标 + 入场动画、错误态 `role=alert` + 重试、详情骨架 8 块且无 `<hr>`、390 无横向溢出、深色空态瓦片亮度 <0.35。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5（侧栏 255/外部邮箱顺序/三角）、Shift 无蓝框、右键菜单无归档/移入回收站直项、头像加载中不闪首字；同轮回归 `mail-empty-state` 2/2、`mail-access-empty-state` 4/4、`verify-list-state-marks` 11/11、`verify-send-status-visual` 6/6、`mail-menu-keyboard` 6/6。未构建镜像、未推 GHCR、未碰生产。

## 2026-12-01 UI 视觉迭代续：状态语义色收口（仅 GitHub，未部署）

- 目标：全站「状态」几乎都用品牌蓝 `Badge default`（正常/启用/已启用/已绑定/已配置/可用），身份徽章（超级管理员）也是同一块蓝，状态与身份、交互语义完全拉不开；停用/未启用只在蓝与灰之间差一档，表格里扫读困难。只改外观，不动布局、字段、按钮与交互。
- 改动：新增 `components/status-badge.tsx` 的 `StatusBadge`（tone = success / warning / danger / info / muted，20px 高，柔和色块 + 发丝边 + 1.5px 圆点，深色用 950/50 暗块），与发送队列/协议能力同一套语言；`info` 保留品牌软底给「运行中/已接受」这类进行中状态。
- 管理端（`pages/admin.tsx`）：用户状态、2FA（盾牌图标、无圆点）、域名状态与 DNS、邮箱状态、别名状态、发送审计事件（已投递=绿、已接受=品牌、重试=琥珀、失败=红）、投递队列状态、Maildir 配置/worker 状态与 `MaildirStatusBadge` 全部换成语义色；「账号已停用，权限暂不可用」改琥珀提示。
- 个人中心（`pages/profile.tsx`）：账号状态、2FA、Linux.do 绑定、外部账号启用状态、同步记录（ok=绿 / failed=红 / 其它=琥珀）、客户端「已启用」、API Token（可用=绿 / 过期=琥珀 / 禁用=灰）、转发地址验证、收件规则、邮箱共享（生效=绿 / 即将到期=琥珀 / 过期或撤销=红 / 对方退出=灰）、Telegram 卡片启用状态。
- 未改布局/结构/交互，未动 `.mail-html`。验证：`npx prettier --write` 四文件 → `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2422 modules）。新探针 `apps/web/scripts/status-badge-semantics-regression.cjs` 9/9：管理端「正常」浅绿底/绿字 + 20px + 圆点、「超级管理员」仍是品牌蓝、2FA 绿且用盾牌图标、「停用」灰、DNS 正常绿/未检测灰；个人中心账号状态绿、角色仍蓝；深色状态底亮度 <0.35、文字对比 >0.15、角色蓝未被改掉。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、`mail-menu-keyboard` 6/6、Shift 无蓝框 + 右键菜单无重复直项、头像加载中不闪首字、`verify-admin-surface` 9/9、`mail-noncontent-states` 8/8、`mail-send-status-visual` 6/6。未构建镜像、未推 GHCR、未碰生产。
- 待收口：`backup-*` 的状态徽章仍是旧 secondary/outline（已配置/未配置、需要恢复、上传任务状态），下一轮按同一 `StatusBadge` 收口。

## 2026-12-01 UI 视觉迭代续：备份模块状态徽章收口（仅 GitHub，未部署）

- 目标：`backup-*` 是全站最后一块状态徽章仍是旧 `Badge secondary/outline` 的模块——「计划已启用」「备份密码已设置」「已经授权/需要授权」「已配置/未配置」「任务成功/失败」在浅色下是无色灰片、深色下靠边框辨认，与上一轮管理端/个人中心的语义色（绿/琥珀/红/品牌/灰）不是一套。只改外观，不动布局、字段、按钮与任何交互。
- 改动：`backup-maintenance-panel.tsx`（覆盖恢复状态：失败/需人工恢复=danger、完成=success、排队/准备/维护中=info、状态连接中断=warning、待确认=muted）、`backup-drive-authorization.tsx`（已授权=success、需要授权=warning）、`backup-encryption-settings.tsx`（密码已设置=success、未设置=muted）、`backup-drive-client-settings.tsx`（OAuth 客户端已配置=success、未配置=muted；「服务器环境变量」从 outline 改为 secondary 标签）、`backup-schedule-panel.tsx`（计划已启用=success、未启用=muted）、`backup-upload-panel.tsx`（任务列表/详情/逐地点结果按 status 分档：succeeded=success、partial=warning、running=info、failed/interrupted=danger、queued/cancelled=muted），全部换用 `components/status-badge.tsx` 的 `StatusBadge`。长任务状态可能换行，用 `h-auto whitespace-normal py-0 leading-[18px]` 保证单行仍为 20px；保留策略、地点数量、存储类型仍是配置/标签，继续用 `Badge secondary`。
- 验证：`npx prettier --write` 六文件 unchanged → `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2422 modules）。新探针 `/root/.hermes/cache/scratch/verify-backup-status-badges.cjs` 36/36：计划/密码/任务成功为绿、恢复失败为红、Drive 需要授权为琥珀、未启用计划与未配置为灰、OAuth 已配置为绿、任务详情头与逐地点结果同档；所有徽章 20px 高 + 6px 圆点 + 圆点与文字同色 + 1px 发丝边；深色块亮度 <90、语义不变；1440/390 无横向溢出、无 pageerror。同轮回归：`verify-backup-surface` 26/26、`status-badge-semantics` 9/9、`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、`mail-menu-keyboard` 6/6、Shift 无蓝框、头像加载中不闪首字。未构建镜像、未推 GHCR、未碰生产。

## 2026-12-01 UI 视觉迭代续：反馈层节奏与浮层表面（仅 GitHub，未部署）

- 目标：把应用里最后两类“反馈”收进同一套语言——① 全站 77 处 Tailwind `transition-*` 用的还是框架默认 150ms + `cubic-bezier(0.4,0,0.2,1)`，而按钮/对话框又各自写 `ease-out`（另一起点曲线），文档里“统一 `--ease-out-quart`”实际只作用于手写 CSS；② 破坏性确认弹窗只有文字和实心红按钮，没有任何语气提示；③ Toast 表面用页面底色 `bg-background`，浮在白色内容上反而比卡片暗，描述 `opacity-90` 与标题几乎同档。
- 改动：① `index.css` 把 `--ease-out-quart` / `--ease-spring` 移进 `@theme`，并设 `--default-transition-duration: 200ms`、`--default-transition-timing-function: var(--ease-out-quart)`，所有 Tailwind 过渡默认继承；核心组件（`ui/{button,switch,dialog,sheet,sidebar}.tsx`、`mail-message-row` 验证码 chip、`mail-attachment` 行、统计/配额进度条）由 `ease-out` 改 `ease-out-quart` 具名工具类。② `confirm-dialog.tsx`：`destructive` 时标题左侧 32px 红色警示瓦片（`TriangleAlert`，`red-50/red-700` + 深色 `red-950/50/red-300`），390 居中 / `sm` 左对齐，标题仍是 `DialogTitle` h2、不引入 `DialogDescription`。③ `ui/toast.tsx`：表面 `bg-background/95` → `bg-card`（默认变体不再覆盖底色），描述 `opacity-90` → `text-muted-foreground`（破坏性保留 `text-destructive-foreground/85`），`ToastAction` 边框收到 `border-border/70`。④ 顺带把 `mail-detail` 同会话/翻译块、`domain-collection-dialog` 本地投递任务块、`mail-attachment` 预览容器、`profile` 只读 code 行剩余的裸 `border` 收到 `border-border/70`（任务块补 `bg-muted/40`）。
- 未改布局/结构/交互，未动 `.mail-html`。验证：`npx prettier --write`（profile 有换行整理）→ `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build）。新回归 `apps/web/scripts/confirm-toast-feedback-regression.cjs` 9/9：按钮过渡 0.2s + `cubic-bezier(0.22,1,0.36,1)`；弹窗警示瓦片 32px 且前景背景均为红色系（深色瓦片不发光）、标题 h2 且 1440 左对齐 / 390 居中、无 `aria-describedby`；错误 Toast 浅色为白卡片（255,255,255）、深色为暗卡片，标题与描述明度差 >6。截图 `feedback-confirm-{1440,1440-dark,390}.png`、`feedback-toast-1440.png` 人工复核。八项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5（探针等待 120→260ms 以覆盖新的 200ms 过渡）、`mail-menu-keyboard` 6/6、Shift 无蓝框 + 右键菜单无归档/移入回收站直项、头像加载中不闪首字、外部邮箱顺序 + 三角、`verify-list-state-marks` 11/11。未构建镜像、未推 GHCR、未碰生产。
- 已知未做：223 处 `toast({...})` 全部走默认态，错误/成功只看标题，无红/绿语义；要给 tone 必须改调用点，留作后续独立轮次。

## 2026-12-01 UI 视觉迭代续：侧栏节奏统一 + 邮件行尾操作固定栅格（仅 GitHub，未部署）

- 目标（红线 9/10 实测未达标）：① 三处侧栏菜单项实测不一致——邮件 36px / 左右 12px，个人中心与管理端只有 32px / 8px，列表累加后两处比邮件页少 4px 一项；② 桌面邮件行把星标与更多按钮 `absolute` 叠在日期上（实测重叠 20px），日期在 hover 时 `opacity 1→0`，星标浮现即造成「日期消失、按钮横跳」；③ 验证码 chip 高 24px，把所在行从 73px 撑到 77px，列表节奏被打断。
- 改动：`components/ui/sidebar.tsx` 菜单按钮基类由 `h-8 p-2` 改为 `h-9 px-3`（`gap-2` 不变），`pages/mail.tsx` 邮件侧栏项同步为 `h-9 px-3`；`components/mail-message-row.tsx` 桌面行右簇改为「日期 68px 右对齐 + 星标 20px + 更多 20px」的固定 flex 槽位（`gap-0.5`），删除 `absolute` 叠层与 hover 淡出日期，未星标按钮只做 opacity 占位；验证码 chip 收到 18px（`h-[18px] leading-4`），不再撑高行。只改表面，不动布局宽度、字段、按钮尺寸与交互。
- 验证：prettier + `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build 2422 modules）。新增两条回归：`sidebar-rhythm-regression.cjs`（三页各取前 3 项断言 36px / 12px padding / 8px 图标间距 / 40px 顶部节距）与 `mail-row-end-actions-regression.cjs`（四行行高均 73px、日期列 x 全等、日期-星标-更多依次不重叠且非 absolute、hover 前后盒子零位移、日期 opacity 保持 1、未星标按钮 opacity 0 占位、chip 18px、390 日期与星标不重叠且无横向溢出）。红绿：同一组探针在 HEAD `50ed6c3` 构建上分别报 `profile/账户资料: 菜单项高度应为 36px` 与 `行高不一致：73, 73, 77, 73`，新构建 3/3+1/1 通过。旧红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、`mail-menu-keyboard` 6/6、Shift 无蓝框、外部邮箱顺序 557<637 且三角 `-90deg`/`none`、头像加载中不闪首字、`verify-list-state-marks` 11/11。1440 浅/深 + 390 浅/深截图复核：日期/星标/更多在位，验证码 chip 深色下清晰、不裁切。未构建镜像、未推 GHCR、未碰生产。
- 兼容性备注：`ui-radius-regression.cjs` 仍断言全局 6px，但当前设计 token 已由后续提交收紧为 4px（`--radius: 4px`），该探针在 HEAD 上本就红，属既有失效用例，本轮未改视觉 token 也未改该探针。

## 2026-12-01 UI 视觉迭代续：阅读页头部去卡化 + 内容内缘对齐（仅 GitHub，未部署）

- 参考取舍：借 Linear「结构被感受而不是被看见」（去掉多余容器，用间距与字阶分层）、Vercel 发丝线与次级信息内联、Superhuman 阅读页的高密度头部；不借它们的深色主界面、命令面板、全单选按钮操作栏（本产品保留有文字的明确按钮）。
- 目标：① 阅读页元信息是 152px 高的多行卡片（发件人、发件人地址、收件人、投递邮箱、接收时间、标签各占一行，收件地址还做成 pill），短邮件里比正文更重；② 操作栏 8 个等权按钮挤成一排，回复组 / 整理组 / 删除没有空间分组；③ 三处内缘不一致——阅读页 header `p-5` vs 正文 `p-6`、列表分页 `px-3` vs 列表行/搜索 `sm:px-4`、写信移动端工具栏 `px-3` vs 字段/页脚 `px-4`。
- 改动：`mail-detail.tsx` 的 `MessageMetaPanel` 改为「40px 头像 + 姓名/地址两行 + 右对齐接收时间 + 单行 meta（收件人/抄送/密送/投递邮箱/发送时间/标签 chips）」；去掉外层圆角边卡与 `MessageMetaRow` 的 5rem 标签列；投递地址已出现在收件人里不再重复一行；地址从 pill 改内联文本；根节点加 `data-message-meta` 供几何回归。桌面与紧凑详情操作栏按「返回 | 回复组 | 整理组 | 删除」插入 1px 竖向发丝分隔；主题加 `min-w-0 flex-1 tracking-tight`，1440 保持单行。阅读页 header 内缘统一 `p-5 sm:p-6` 与正文 `p-6` 对齐；列表分页与桌面邮件行都补 `sm:px-4`，与搜索/表头统一 16px（原来行 12px）；写信移动端两条工具栏 `px-3` → `px-4` 与字段/页脚一致。
- 验证：prettier + `pnpm run check` rc=0（shadcn 规则、ESLint、prettier --check、tsc、vite build）。新回归 `apps/web/scripts/mail-detail-header-density-regression.cjs` 12/12：1440 元信息块 68px（原 152px）、主题单行、操作栏 2 条竖线、主题与元信息同左缘、无横向溢出；390 元信息块 68px、姓名/地址/收件人/标签仍在、无横向溢出。1440 浅/深 + 390 浅/深截图复核：头像/姓名/地址/日期层级清楚，标签 chip 与 + 同基线，正文起始上移。十项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`verify-brand-selection` 5/5、`mail-menu-keyboard` 6/6、Shift 无蓝框、外部邮箱顺序/三角、头像加载中不闪首字、`verify-list-state-marks` 11/11、`sidebar-rhythm` 4/4、`mail-row-end-actions` 1/1。未构建镜像、未推 GHCR、未碰生产。

## 2026-12-01 UI 视觉迭代续：写信窗口与账户资料（仅 GitHub，未部署）

- 参考取舍：借 Linear「结构被感受而不是被看见 / 不让次要元素争抢注意力 / 收细分隔线」、Superhuman 写信的专注面（少而固定的工具、键盘优先、界面退到内容之后）、Vercel/Stripe 设置页的近似定义列表（标签在上、值在下、发丝分隔、无嵌套卡片）、SaaSUI 设置页清单（分组、窄内容列）。不借它们的深色主界面、命令面板、紫色发光与营销式大留白。参考来源均为公开设计文章/设计清单，改动只在现有语言内收口。
- 写信窗口目标：1312px 宽、编辑器行宽 1310px 的写信面过宽；三个字段行 57px、格式工具条在桌面默认常开（57px + 20 余个控件），首屏一半是工具不是内容；字段标签 16px 比工具栏还重；移动端工具栏附件提示挤在日程旁。
- 改动：`mail-compose-dialog.tsx` ① DialogContent 宽度 `82rem` → `64rem`（1440 下 1312→1024，编辑器行宽 1022）；② `formatOpen` 默认 `false`，删除 `useIsMobile` 自动展开 effect（格式按钮仍可手动开合）；③ 主工具栏 `min-h-11/py-2` → `min-h-10/py-1.5`，附件上限提示从描边 chip 收到 11px `text-muted-foreground` 纯文本；④ 格式工具条 `min-h-14/py-2/bg-muted/40` → `min-h-12/py-1.5/bg-muted/30`；⑤ 输入框 `h-10` → `h-9`；⑥ 底部操作栏改 `pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]`，桌面 `sm:pt-4 sm:pb-4`，移动端补安全区。`mail-composer-parts.tsx` 的 `ComposeField`：`min-h-14/gap-2/py-2` → `min-h-12/gap-1/py-1.5`，标签 `text-base` → `text-sm`、`sm:w-20` → `sm:w-16`（桌面字段行实测 48px）。
- 账户资料目标：主内容 1152px 太宽、表单输入被拉到 520px；第一张卡是只读配额，真正的账户编辑被压到第三张；配额是外层卡里再套 5 个描边小卡，使用情况是 5 张独立大数字卡；角色/状态/创建时间是三条通栏灰条，标签与值隔了 900px。
- 改动（`pages/profile.tsx`）：① 个人中心主栏 `max-w-6xl` → `max-w-4xl`（1440 下 1152→896），页面 header 内层加同宽 `mx-auto max-w-4xl px-6` wrapper，标题与卡片同左缘（实测 x 均为 423.8）；② `ProfileOverview` 顺序改为「账户信息 → 账号配额 → 使用情况 → 界面设置 → 双因素认证 → 修改密码 → Linux.do SSO → 后台管理」；③ 配额卡去掉内部描边瓦片，改为 2/3/5 列无边框指标行（桌面每列 `lg:border-l + pl-4`、首列无分割线，值与单位同一基线）；④ 使用情况由 5 张卡合并为一张带标题的卡，使用与配额相同的 5 列栅格与分割线，容量进度条保留；⑤ 账户信息的角色/状态/创建时间由三条通栏灰条改成 3 列「标签在上、值在下」，表单随窄栏填满（输入实测各 416px，间距 16px）。
- 未改接口、交互流程与功能；未动 `.mail-html`；未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产。
- 验证：三文件 `npx prettier --write` 后 `pnpm run check` rc=0（check:shadcn → ESLint → prettier --check → tsc → vite build，2422 modules）。新增 `apps/web/scripts/compose-profile-density-regression.cjs`：旧构建（HEAD eb67055 镜像 `lanqin-email:survey`）9/20，新构建 20/20；失败项覆盖写信宽度/字段行高/工具栏单行/格式默认收起/格式开关、账户 header 对齐/卡片同宽/卡间距/配额与使用栅格对齐/元信息单行/移动端账户卡在前。旧构建失败值：写信 1312、字段行 57、工具栏 51+57、账户卡宽 1104、首卡为「账号配额」；新构建对应 1024、48、45、848、账户信息。红绿均用同一产物 + mock API，不依赖真实后端。
- 十项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` 4/4、`verify-brand-selection` 5/5（外部邮箱顺序/三角、侧栏 255）、`verify-list-state-marks` 11/11、`mail-row-end-actions` pass、`status-badge-semantics` 9/9、`verify-stats-visual` 8/8、`mail-menu-keyboard` pass（Shift 无蓝框/键盘焦点）、`mail-noncontent-states` 8/8、`mail-mobile-actions` pass；写信回归 `compose-lifecycle` 9/9、`compose-async` 15/15、`mail-compose-draft-attachments` 1/1、`mail-compose-autosave-lifecycle` 4/4。`verify-external-imap-ui.cjs` 已被 scratch 清理，外部邮箱顺序与三角改由 `verify-brand-selection` 覆盖。
- 已知：`mail-external-organize-roles-regression.cjs` 在改动前的旧构建与改动后同样失败（「回收站镜像存在时『移入回收站』必须保留」），是既有探针/mock 问题，不是本轮回归，未改。模板里仍可能出现的空引用由页面自身兜底，不在本轮范围。
- 下一轮候选：① 写信移动端工具栏两行分组（按「撤销/插入/日程/表情」与「格式/预览/签名」分组或窄屏收字），以及写信编辑器长行宽是否加阅读列；② 个人中心其余 tab（API Token、收件规则、邮件清理）在新 896px 栏下的密度与空态；③ 管理端表格行高与筛选条（上一轮只收了外壳）；④ 登录 / 邮件列表 / 阅读页已在近几轮覆盖，暂不重复。

## 2026-12-01 UI 视觉迭代续：写信工具栏单行、Token/清理层级、管理端筛选条（仅 GitHub，未部署）

- 参考取舍：借 Superhuman「flow 三原则」的「移除一样东西 / 让下一步动作明显」（写信工具栏去掉常驻的附件上限文案，常用动作保持可见）；借 Stripe Filter controls「筛选条与 DataTable 同一行、计数/清零就近」（管理端把结果计数并入筛选行）；借 Linear「settings 也要有层级，而不是设置项堆叠」（账户卡片标题与计数归位、创建动作收口在表单末尾）。不借它们的键盘优先隐藏按钮、chip 化筛选与自定义主题。
- 目标（上一轮遗留的三个候选）：① 390px 写信主工具栏换行成 2 行 81px，第一行混着「附件 25.0 MB」状态文字，第二行只剩 4 个动作，左右重量失衡；② API Token 的「创建 Token」按钮排在授权范围之前，三个「撤销」都是实心红块；清理页三个动作完全同质，两个不可逆操作与归档长得一样，且不使用已有的 folder 计数；③ 管理端用户列表的「显示 N / M」独占一行，搜索框 570px 占筛选条一半。
- 改动：① `mail-compose-dialog.tsx` 主工具栏 `flex-wrap` → `flex-nowrap overflow-x-auto`（隐藏滚动条），390 下单行 45px；附件上限文本从工具栏移入「插入 → 附件」菜单项右侧；`ToolbarTextButton` 与「插入/表情」触发器在 `sm` 以下只显示图标（保留 title/aria-label），桌面端仍保留文字；「格式」与右侧「预览/签名」之间加发丝分隔，右侧组 `ml-auto` 贴右；格式工具栏同样改单行横向滚动。② `profile.tsx` API Token：按钮移到授权范围下方右侧；「撤销」改 `variant=outline` + `border-destructive/30` 危险描边（与发送队列取消/详情删除同语言）；创建卡标题改「创建 Token」，数量徽标从创建卡移到「已创建的 Token」标题旁。③ 邮件清理：三个动作改为「图标瓦片 + 标题 + 数量」行，归档中性软底、两个清空动作 `border-destructive/25 bg-destructive/5` 红字红图标；数量取 `stats.byFolder`（归档显示「N 封已读」，垃圾/回收站显示「N 封邮件」）。④ `admin.tsx` 用户筛选条：搜索框 `xl:max-w-md`、计数并入同一行右端（`xl:ml-auto`，`tabular-nums`），列/行/操作列未动（实测行高 59px、表头 40px、表格 1086/1086 不溢出，属合理密度，不改）。
- 验证：`npx prettier --write` 后 `pnpm run check` rc=0（check:shadcn → ESLint → prettier --check → tsc → vite build，2422 modules）。新增 `apps/web/scripts/ui-detail-density-regression.cjs` 10/10：390 工具栏 45px 单行且无溢出/上限文字不在工具栏/菜单含 25.0 MB/图标 aria-label 齐；1440 文字标签在、右组右缘差 0；Token 按钮在授权范围下方、撤销背景非红且文字红；清理三项数量 168/6/7 且两项危险色；管理端 1280/1440 筛选条 36px 单行、计数右贴边、无横向溢出。红绿：同一探针在 HEAD `8b36671` 构建 0/10（工具栏 81、右组 gap 405、按钮在 scopes 上方、撤销背景 rgb(221,44,44)、清理无数量、计数独立成行），新构建 10/10。
- 红线复跑（10 项）：`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` 4/4（三页 36px/12px/8px，40px 节距）、`mail-row-end-actions` pass（四行 73px、chip 18px、390 日期/星标不重叠）、`verify-brand-selection` 5/5、Shift 无蓝框且右键菜单无重复（`check-shift-focus`）、头像加载不闪首字（`check-avatar-flash`）、NIPPON 12 色前后端同序（`labelPalette`/`LABEL_PALETTE` 逐项一致）。P0 #10 另用四行 mock（未读未星/未读星标/已读未星/已读星标）在 1440/390/1440-dark 截图复核：未读是蓝色描边信封（非黄块）、星标固定行尾不压日期、四行日期列对齐、390 无溢出。
- 未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产；工作树仅上述 4 个源文件 + 1 个新回归脚本。
- 下一轮候选：① 个人中心「收件规则」tab（规则列表 + Telegram 卡片）在 896px 栏下的密度与空态；② 管理端表格移动卡片（用户/邮箱/队列）与筛选控件在 390 下的节奏；③ 写信收件人行 cc/bcc/分别发送的分组（桌面右端拥挤、移动端三行）；④ 数据统计页深色下的图表可读性。

## 2026-12-01 UI 视觉迭代续：收件规则 / 管理端移动 / 写信收件人（仅 GitHub，未部署）

- 参考取舍：借 Linear「Settings are not a design failure / 新 settings 页」（主任务先于集成配置、分组与标题承担说明，不靠标题下小字）、Stripe Filter controls（筛选与计数同一工具栏，计数不单独占行）、Superhuman 移动端「重要动作一眼可及」（收件人行开关保持单行、可见状态）、Brainy「The Settings Page Problem」（渐进披露，低频配置后置）。不借它们的设置搜索/命令面板、chip 化筛选、全隐藏式按钮。
- 目标（上一轮遗留的三个候选，实测确认）：① 「收件规则」tab 把 Telegram 通知和转发邮箱验证排在规则列表之前，真正主任务被推到第三张卡；新建规则按钮悬浮在两卡之间；规则行状态/动作徽章紧跟可变长标题，三行之间不对齐；② 390 管理端顶栏「用户」与页内 h1「用户」重复，统计第二行因「双因素认证已启用」换行高 94px、第一行 78px；筛选搜索 + 3 个全宽下拉 + 计数占 4 行 196px，首条用户卡到 645px 才出现；邮箱卡主邮箱与归属邮箱重复、配额/名称与状态同为描边 chip；③ 390 写信收件人「抄送/密送」无激活态、与「分别发送」同排无分组，占位 `name@example.com，多个地址用逗号或空格分隔` 过长。
- 改动：① `profile.tsx`：规则列表升为第一张卡，标题带数量徽章、新建规则移入卡头；转发验证第二、Telegram 第三；规则行改 `grid-cols-[minmax(0,1fr)_auto_auto]` 三行「名称 / 条件 标签+摘要 / 动作 标签+摘要」，状态与删除固定右列，摘要 `truncate` + `title`；状态/动作不再用 badge 堆叠；删除图标改默认灰、hover 红，补 aria-label/title；转发等待验证从 muted 改 warning；移除两张卡标题下的说明小字（shadcn 规则）。② `admin.tsx`：`<md` 隐藏页面 h1（顶栏已显示模块名）；用户统计 `auto-rows-fr` + Stat `h-full`、第 4 卡标签收短为「双因素已启用」；筛选条改「搜索 + 计数同排 / 角色+状态两列 / 双因素整行」，1440 `xl:contents` 回落单行、计数 `xl:order-last`；用户卡权限组加显式「权限组」标签，displayName 为空时不重复显示邮箱；邮箱卡标题改「邮箱列表」、归属行加「归属 · 」、名称/配额改同行弱化文本（只有状态保留徽章）。③ `mail-compose-dialog.tsx`：抄送/密送 `aria-pressed` + `bg-foreground/15 ring-1 ring-inset ring-border` 激活态；密送与分别发送之间加 1px 竖线；复选框容器去圆角内边距；收件人占位改「邮箱地址，多个用逗号分隔」。
- 验证：`npx prettier --write` 后 `pnpm run check` rc=0（check:shadcn → ESLint → prettier --check → tsc → vite build 2423 modules）。新增 `apps/web/scripts/rules-admin-compose-density-regression.cjs` 47/47：规则顺序/卡头新建/三条行等高且条件动作标签各一次/无「动作 动作」/状态列与删除列对齐/删除默认非红 hover 红/等待验证 amber/390 无横溢；管理端无重复 h1/统计四卡等高/搜索与计数同中心线/角色状态同排 + 双因素整行/首卡 <560/权限组标签/邮箱标题与归属；写信 aria-pressed、激活底与白底不同、发丝边、密送-分别发送分隔线、占位文案、390 无横溢。红绿：同一探针跑生产旧镜像 `lanqin-email:dense`（.215）16/47，新构建 47/47；旧构建失败含规则顺序、无独立条件/动作标签、管理端重复 h1、统计卡不等高、筛选四行、邮箱标题重复、占位文案长、抄送无 aria-pressed。旧探针 `ui-detail-density` 因筛选 DOM 从「flex 容器」改为「grid 容器」误报，已把定位改成 `search.closest('.grid')` + 取含「位用户」的 status，重跑 10/10（这是探针修正，不是视觉回退）。
- 红线复跑（10 项）：`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` 4/4（rc=0）、`mail-row-end-actions` pass、`verify-brand-selection` 5/5、Shift 无蓝框 + 右键菜单无重复（`check-shift-focus` rc=0）、头像加载不闪首字（`check-avatar-flash` rc=0）、`status-badge-semantics` 9/9、`mail-noncontent-states` rc=0、`mail-send-status-visual` 6/6、`mail-mobile-actions` rc=0、`compose-profile-density` 20/20。截图：rules 1440/1440-dark/390/390-dark，admin-users 1440/390/390-dark，admin-mailboxes 390，compose 1440/390/390-dark；vision 复核规则行三行等高、无重复标签、右侧列对齐，管理端首屏直接见首条用户，写信激活态与分隔线可见。
- 未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产；工作树 4 个源文件 + 2 个回归脚本（新增 1、修正 1）+ backlog。
- 下一轮候选：① 管理端「全部邮件 / 发送审计 / 投递队列」390 的筛选与卡片节奏（本轮只覆盖用户/邮箱）；② 个人中心其余 tab（API Token、邮件清理）在 390 的密度（本轮只覆盖收件规则）；③ 规则详情只有删除、没有编辑入口，属后端能力缺口，先不做假入口；④ 数据统计页深色图表可读性。

## 2026-12-01 UI 视觉迭代续：管理端三个数据面的工具条化（仅 GitHub，未部署）

- 参考取舍：借 Stripe Filter controls 的「筛选条与 DataTable 同层、筛选前置于数据」（docs.stripe.com/stripe-apps/patterns/filter-controls）与 Stripe Empty state 的「空态就近给出下一步」；借 Vercel 审计日志的「单色、紧凑表格、颜色只表达含义」；借 Linear「Don't compete for attention you haven't earned」——页面标题只属于页面，不再在卡片里重复一遍。不借它们的 chip 化筛选、命令面板、日期范围弹层（本分支不新增交互组件）。
- 目标（三天数据页实测）：① 页面 h1 与卡片头重复写「全部邮件/发送审计/投递队列」；② 390 下筛选全是全宽控件，全部邮件 3 行、发送审计 5 行，首卡被推到 y≈330/400；投递队列的筛选又在卡头右侧，三页位置不一致；③ 收件人与邮箱地址在本地投递时完全重复（桌面两列、手机三行），发送审计卡片标题与徽章都写事件；④ 两个日期筛选是裸 date，没有可见的起止标识。
- 改动：`pages/admin.tsx`
  - 全部邮件：删除 CardHeader；工具条改「搜索 + 36px 描边刷新」一行、「邮箱/文件夹」两列（xl 单行）；表格删除独立「收件人」列（别名/未注册等地址不同时在邮箱格内补「收件人：…」），邮箱格补「归属：…」（仅与 mailboxAddress 不同才显示），时间列 `tabular-nums`，末列补「操作」表头并右对齐；手机卡片改「发件人 / 邮箱 /（归属）/（收件人仅在差异时）」`text-xs` 节奏，日期从 outline 徽章改为 muted `tabular-nums` 文本。
  - 发送审计：删除 CardHeader；工具条改「搜索+刷新」/「邮箱+事件」两列/「起止日期」两列，390 从 5 行压到 3 行；日期框加固定「起」「止」前缀（aria-label/title 仍为开始/结束日期，实测前缀右缘 8px 内不压文本）；表头「邮箱」→「发件邮箱」；手机卡片标题改首收件人，徽章只表达事件，多收件人在时间行显示「· N 个收件人」，副标题加「发件邮箱：」。
  - 投递队列：删除 CardHeader；筛选移入内容区工具条，390 两列等宽、sm 起 140/120px；取消按钮由 ghost 改为 outline + `border-destructive/30 text-destructive`（与列表破坏性次操作同一语言）。
- `components/protected-layout.tsx`：移动端顶栏标题改用 `adminSectionLabels[adminSection]` 回退（发送审计/投递队列不在顶层导航，之前只在卡片标题显示；去掉卡头后若顶栏仍是「系统管理」会造成移动端无页名）。
- 验证：prettier → `pnpm run check` rc=0（shadcn/ESLint/prettier/tsc/vite 2423 modules）。新回归 `apps/web/scripts/admin-data-surfaces-regression.cjs` 24/24：三页 1440 标题唯一、工具条单行且右缘与表格一致（1391）、刷新 36px 描边、390 顶栏名称正确、首卡 y=189/237/141、筛选两行等宽（148）、别名行才出现收件人/归属、审计多收件人事件只出现一次且数量在时间行、日期前缀不重叠、队列取消危险描边、深色徽章无发光。十项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` pass、`mail-row-end-actions` pass、`verify-brand-selection` 5/5、`check-shift-focus` pass（Shift 无蓝框/右键菜单无重复）、`check-avatar-flash` pass、`status-badge-semantics` 9/9、`mail-noncontent-states` pass、`verify-list-state-marks` 11/11、`rules-admin-compose-density` 47/47、`ui-detail-density` 10/10、NIPPON 12 色前后端同序。截图 `ship-admin-{messages,sendaudit,queue}-{1440,390,1440-dark}.png`，vision 复核通过。
- 未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产；工作树 2 个源文件 + 1 个新回归脚本 + backlog。
- 下一轮候选：① 管理端「概览」统计卡与快捷入口在 390 的密度；② 管理端用户/邮箱卡片与表格行操作的按钮形态收口；③ 发送审计 Message-ID 复制入口（属交互新增，需先确认）；④ 数据统计页深色图表可读性。

## 2026-12-01 UI 视觉迭代续：管理端概览与数据统计的数字表面（仅 GitHub，未部署）

- 参考取舍：借 Linear 2026 refresh「Don’t compete for attention you haven’t earned / Structure should be felt not seen」——减少重复瓦片与图标数量、让支撑信息后退；借 UI Patterns（envydesign.jp）「概览仪表盘手机端数字卡两列、四张卡不用滚动即可比较」；借 Vercel Geist Gauge「用条形表达 quota/ratio，旁边必须有命名标签与数值，不只靠颜色」；借 Stripe《Designing accessible color systems》与图表布局指南「先给数字再看图、图表元素要有足够非文本对比」。不借 Linear 的 dark-first/键盘态、Vercel 的营销留白、Stripe 的图表库与分类色板。
- 目标（实测确认）：① 管理端概览是两排同构瓦片——4 张 KPI 卡（90px）+「系统状态」卡里 4 个灰瓦片；「系统状态」卡 1440 实测 392px 高但内容只有一行，底部约 250px 空白，与右侧 5 行「首次配置」强行等高；390 下 4 张 KPI 卡单列 372px，把系统状态/首次配置整体推到首屏之外。② 数据统计顶部四指标是 4 张独立卡，390 单列 380px，而同页「使用情况」已经是 2 列；深色下文件夹条/容量条轨道 `bg-muted` 与卡面几乎同色，ring 底轨 `muted-foreground/20` 也偏弱。
- 改动（`pages/admin.tsx`）：① 新增 `OverviewMetrics`：8 项指标（用户/域名/邮箱账号/存储 + 活跃用户/活跃邮箱/别名转发/未读邮件）合并为一张 Card 的栅格带（`data-overview-kpi` / 每个 `data-overview-metric`），桌面 4×2、手机 2×4；单格 `px-4 py-3`、标签 `text-xs leading-4`、数值 `text-lg sm:text-xl xl:text-2xl`，分隔线 `border-border/70` 按索引控制（不用 `divide-x`）。② `OverviewSection` 从两行 `xl:grid-cols-[1fr_420px]` 改成一行 `xl:grid-cols-2 items-start`：左「系统状态」卡合并原 DNS 状态 + 运行提示两个小节（内部 `text-xs font-medium` 小节标题 + 发丝分隔），右「首次配置」保持 5 条清单；删除独立的 `InfoBox` 用法（组件仍给 Maildir 用）与 `Globe2`/`Mailbox` 图标导入。③ 桌面指标带 155px、下方两卡自然高（约 70px 底边差，不再有卡内 250px 空白）；390 指标带 293px、系统状态 y≈406，8 项指标全部进首屏。
- 改动（`components/mail-statistics.tsx` / `pages/profile.tsx`）：④ 数据统计四指标由 4 张 Card 收成一张栅格带（`data-stats-metric`，`grid-cols-2 xl:grid-cols-4`），图标 14px + 标签 12px 同行、数值 `text-lg sm:text-xl`；桌面 848×73、手机 358×147（原约 380px）。⑤ 文件夹条轨道 `bg-muted` → `bg-foreground/15`（浅/深色都可见）；阅读圆环底轨 `text-muted-foreground/20` → `text-foreground/20`；同页「使用情况」容量条与数据统计存储条轨道一起改 `bg-foreground/15`（4px/6px 高度不变）。未改接口、交互流程、字段与 `.mail-html`。
- 验证：宿主 `npx prettier --write` 三文件 → `npx tsc -b` + `npx vite build` 通过；Docker `node:26-bookworm-slim` + `pnpm@12.23.0` 跑 `pnpm run check` 到 vite build（2422 modules）rc=0（含 check:shadcn/ESLint/prettier --check/tsc）。新回归 `apps/web/scripts/metric-surfaces-density-regression.cjs` 20/20：概览 1440 一卡 8 格、4×2 行内顶部对齐、单格 284×76、整带 155、两卡并排顶部 284、系统状态含两个小节、无横向溢出；概览 390 2×4、单格 178、整带 293、系统状态 y=406、无溢出；数据统计 1440 四格同一行（212px/格）、整带 73、图标 14px/数值 20px；390 2×2、整带 147、标签单行 16px；深色三条轨道 computed 均为 `oklab(... / 0.15)` 或 `foreground/20`，不再是 `bg-muted`。十项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` pass、`mail-row-end-actions` pass、`verify-brand-selection` 5/5（外部邮箱顺序/三角/侧栏 255）、`check-shift-focus` pass（Shift 无蓝框、右键菜单无重复直项）、`check-avatar-flash` pass、`status-badge-semantics` 9/9、`verify-list-state-marks` 11/11；NIPPON 12 色前后端仍同序。截图 `shots-1201b-final/{overview,stats}-{1440,1440-dark,390}.png` 与 `shots-1201b-dark-mobile/{overview,stats}-390-dark.png`，vision 复核：8 项指标 157.4 MB 不换行、栅格线不过重、系统状态两小节清楚、深色无发光块。
- 未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产；工作树 3 个源文件 + 1 个新回归脚本 + skill 参考文档 + backlog。
- 下一轮候选：① 管理端用户/邮箱卡片与表格行操作的按钮形态收口；② 数据统计页「文件夹分布」与「阅读状态」两卡在 1440 的横向比例（左侧 2/3 的条形很长、右侧圆环偏空）；③ 发送审计 Message-ID 复制入口（属交互新增，需先确认）；④ 登录 / 邮件列表 / 阅读页已在近几轮覆盖，暂不重复。

## 2026-12-01 UI 视觉迭代续：管理端行操作收口 + 数据统计右栏重排（仅 GitHub，未部署）

- 参考取舍：借 Linear 2026 refresh「Don’t compete for attention you haven’t earned / Structure should be felt not seen」——行尾动作不抢行内容、同一动作只保留一个可预期位置；借 Stripe Action buttons / DataTable `rowActions`「动作固定在行尾、溢出菜单收纳次要动作」；借 Stripe Filter controls 与 Lists「工具栏/列表同一密度档，动作与数据同层」；借 UX StackExchange 行操作讨论「低频动作进 overflow，避免一排等权按钮」。不借它们的深色主界面、chip 化筛选、命令面板与全隐藏式行操作。
- 目标（实测确认）：① 管理端三张表的行尾动作不是一套——用户表是可变宽文字按钮（50/74px）+ 36px 图标，邮箱/别名表只有 36px 图标且靠左（右缘 1371 vs 用户表 1383），两个单图标按钮无 aria-label；② 用户表行高 53/59/65/85 跳变，邮箱列「邮箱数量 N + 每个地址 badge」把两邮箱用户撑高，登录邮箱在用户列与邮箱列重复；`超级管理员` 与 `默认账号` 两个 badge 在 135px 列里换行；③ 数据统计右栏 272×646 只有一个 176px 圆环 + 两行数字，底部约 250px 空白；存储卡被挤到全页最底、首屏看不到；文件夹行是「名称/数量 + 条 + 未读/大小」三行，7 行里 5 行有「未读 0」噪声；深色条轨道 15% 几乎看不见。
- 改动（`pages/admin.tsx`）：① `UserActions` 文字按钮固定 `w-[4.75rem] px-0`、图标统一 `h-8 w-8 text-muted-foreground`，集群加 `data-row-actions="user"`；`MailboxActions` / `AliasActions` 触发器改 32×32、补 `aria-label`/`title`、外层 `flex justify-end`（`data-row-actions` mailbox/alias）；邮箱/别名表最后一列表头补 sr-only「操作」。② `UserMailboxCell` 从「数量行 + 最多两个地址 badge」改为单行「首个地址 + `+N`」，全部地址进 `title`；单邮箱且等于登录邮箱时显示「同登录邮箱」；`RoleBadge` 的「默认」标记移到 badge 外、与角色同基线；用户列包 `min-h-9`，有无显示名都占两行高度。结果：1440 用户行全部 53px，文字/图标按钮 76/32、右缘 1383 与邮箱/别名表一致。
- 改动（`components/mail-statistics.tsx` / `pages/profile.tsx`）：③ 主栅格保持 2:1，但右栏改为 `flex flex-col justify-between` 两张卡——「阅读状态」圆环 176→128、图例改环右侧两行（品牌/中性 6px 圆点 + 已读/未读数字同字号），「存储用量」从页底移入右栏并压缩（值 `text-xl`、状态 12px、附件行 `pt-3`）；1440 左右两栏同高 442，存储信息进首屏。④ 文件夹行改为「名称 + 非零未读 + 主值 + 次值」单行 + 6px 条，删除第三行 meta；间距 `space-y-5` → `3.5`，7 行从约 75px/行降到 ≤40px。⑤ 文件夹/容量条轨道 `bg-foreground/20 dark:bg-foreground/30`、圆环底轨 `text-foreground/25 dark:text-foreground/35`；`StatsSummary` 容量条同步 dark/30。行加 `data-folder-row`、右栏加 `data-stats-split`、阅读卡加 `data-read-state-card`。
- 验证：prettier + `pnpm run check` rc=0（check:shadcn → ESLint → prettier --check → tsc → vite build 2422 modules）。新增 `apps/web/scripts/admin-row-stats-density-regression.cjs` 10/10：用户行高全 53、行尾按钮 [76,32] 同左缘、右缘 1383、身份 badge 单行且「默认」外置、单邮箱显示「同登录邮箱」；邮箱/别名行 32×32、同右缘、有 aria-label；统计左右栏等高 442、圆环 128、7 条文件夹行均 2 个子元素且 ≤40px、环心与图例中心 502/502、深色轨道 alpha ≥0.25。旧探针按新设计修正两处：`metric-surfaces-density` 的四条轨道断言从字面 `/0.15`、`/0.2` 改为「可见 alpha 区间」（不改代码迁就旧值）；`verify-stats-visual` 的「阅读卡两条分割线」改为「图例两值 + 2 个圆点 + 无重新引入粗分割线」；`verify-list-state-marks` 的未读态从「首个 svg 颜色」改为读未读点/已读透明点（原探针读取的是星标图标，10/11 假红）。十项红线复跑：`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` pass、`mail-row-end-actions` pass、`verify-brand-selection` 5/5、`check-shift-focus` pass、`check-avatar-flash` pass、`status-badge-semantics` 9/9、`verify-list-state-marks` 11/11；另 `verify-stats-visual` 8/8、`metric-surfaces-density` 20/20、`admin-data-surfaces` 24/24、`rules-admin-compose-density` 47/47、`ui-detail-density` 10/10、`compose-profile-density` 20/20。截图 `final3-admin-{users,mailboxes,aliases}-{1440,390,1440-dark}.png`、`final3-profile-stats-{1440,390,1440-dark,390-dark}.png`（390 另含 scrolled 阅读/存储卡），vision 复核：用户表行高与动作列对齐、身份单行、邮箱列不再重复；统计右栏两卡等高、圆环不压字、文件夹行紧凑；深色轨道可辨、无发光块。
- 未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产；工作树 3 个源文件 + 1 个新回归脚本 + 1 个旧探针修正 + backlog。
- 下一轮候选：① 发送审计 Message-ID 复制入口（属交互新增，需先确认）；② 管理端备份页在 390 的密度与状态分组；③ 数据统计无邮件/无容量上限时的空态与危险态；④ 管理端移动端用户卡把权限组/创建时间改为渐进披露（避免首卡比第二卡高）。

## 2026-12-01 用户反馈：外部邮箱排序 / 标签菜单 / 主按钮黑块（.218 已上线）

- 用户原话要点：外部邮箱不能调顺序，希望跟标签/文件夹一样可拖；菜单里的标签文字要和其它项对齐；标签色标要跟侧栏一致；图二的近黑「写邮件」按钮与整体画风不一致，丑。
- 外部邮箱账户排序：新增 `external_imap_account_order(user_id,account_id,position,created_at)`，两个账户查询改为 `LEFT JOIN` + `COALESCE(position, 1e9)`；新增 `POST /api/me/external-imap-account-order`，只接受当前用户自己的账户、去重后整表替换。前端 `draggingExternalAccountId` + `externalAccountDropTarget`，按鼠标落在行上半/下半算 before/after，`shadow-[inset_0_±2px_0_hsl(var(--brand))]` 画插入线；乐观更新 `mail-external-accounts`，失败回滚并 toast。未改外部账户的增删改/同步逻辑。
- 标签菜单：色标外层从 8px 圆点直接当 flex 子项改为 `flex h-4 w-4 items-center justify-center` 容器，内部改为 10px 方形 `rounded-[2px]`；侧栏标签、邮件行标签徽章、详情标签与菜单统一为方形，这样与标签管理面板一致，也不再是圆点。颜色继续走 `labelDotColor`（Nippon 12 色），不再另造一套；勾选仍只在 active 时放右侧 `ml-auto text-brand`。
- 主按钮：用户纠正——不是要换颜色，而是不要拟物。`components/ui/button.tsx` 默认 variant 改为冷黑/墨色 `--button-ink`（浅色 `222 30% 13%`、深色 `220 14% 20%`）+ `shadow-none`，去掉 `--control-shadow` 的内高光、hover 高光和 `active:scale`；不再使用品牌蓝。
- 验证：prettier + `pnpm run check` rc=0（shadcn/ESLint/prettier/tsc/vite build 2423 modules）；Go `gofmt` + `go test ./internal/app -run 'TestExternal|Test.*Account'` 通过；新增 `TestExternalIMAPAccountOrderPersists`（POST 后 GET 顺序为 B,A）通过。Playwright mock 8/8：勾选行品牌底、侧栏 255、外部邮箱在文件夹上、折叠-90°、写邮件按钮为冷黑且无 inset 高光、标签色标 rgb(142,53,74) 且 10px 方形/文字偏移 37px、Gmail 拖到 Outlook 后 POST `["acc2","acc1"]`、移动抽屉 overlay/blur 不移除。
- 截图 `ui-feedback-1201.png`；2026-12-01 已构建/推送 `.218` 并部署生产：healthy、readyz 200、web 200，36 文件夹/226 邮件，`external_imap_account_order` 已建；回滚 `.env.bak-before-218`、`docker-compose.yml.bak-before-218`、`/data/lanqin.db.before-218`（600，49356800 B）。源码 commit `bab5db3`（排序/菜单）+ `4345fb6`（冷黑扁平按钮/方形色标）+ `df831c8`（记录）已 push GitHub `ui/dense`。

## 2026-12-01 主按钮 hover / press 手感（.219 已上线）

- 用户原话要点：白色图标按钮 hover 有反应，黑色按钮反应太淡看不出来；黑色按钮没有白色按钮四周那种阴影；按下去没有动效、手感生硬。
- 改动：主按钮从 `shadow-none` 改为外投影 `--button-ink-shadow`（浅色 `0 1px 2px hsl(222 32% 12% / 0.16)`，hover `0 3px 8px -2px …/0.26`；深色单独一套），hover 背景从 `222 25% 19%` 提到 `222 26% 24%`（深色 `220 12% 31%`）；按下 `active:translate-y-0.5 active:scale-[0.98] active:bg-[hsl(var(--button-ink-active))] active:shadow-none active:duration-75`。只做外投影，不引入内高光/渐变，保持扁平。
- 验证：`pnpm run check` rc=0；Playwright 9/9，新增 `primary-hover-and-press-feedback`：hover 背景 `rgb(45,55,77)` 对比静止 `rgb(23,29,43)`，外投影由 `0 1px 2px` 变 `0 3px 8px`；按下 translate `0px 2px`、scale `0.98`、阴影收起；截图 `ui-button-hover-1201.png` / `ui-button-press-1201.png`。
- 本地镜像 `.219` 构建（`sha256:230ae679f991b7d1b6d402c82fbe41b262d1e0c7f37100ab15984e3f15bcc2a0`）；2026-12-01 已推 GHCR 并部署生产：healthy、readyz 200、web 200，36 文件夹/226 邮件，`external_imap_account_order` 已建、CSS 含 `--button-ink-*`；回滚 `.env.bak-before-219`、`docker-compose.yml.bak-before-219`、`/data/lanqin.db.before-219`（600，49356800 B）。commit `75513da`（风格）+ `f1f5c45`（记录）已 push GitHub `ui/dense`。

## 2026-12-01 按钮动效全变体一致（本地 .220，未部署）

- 用户指出：动效不能只改黑色按钮，所有按钮要保持一致。
- 改动：把 `active:translate-y-0.5 active:scale-[0.98] active:shadow-none active:duration-75` 以及 `disabled:active:translate-y-0 disabled:active:scale-100` 提到 `buttonVariants` 的 base；default 只保留自己的颜色/外投影，outline/secondary/destructive/ghost 各自补 `active` 背景（outline 再补 `active:border-brand/40`），link 显式覆盖回 `active:translate-y-0 active:scale-100`。hover 阴影/背景仍按变体区分，节奏统一。
- 验证：`pnpm run check` rc=0；Playwright 10/10，新增 `detail-buttons-share-hover-press`，逐一测「回复 / 全部回复 / 转发」的 hover 背景或阴影变化、press translate/scale、`transitionDuration<=0.1s`、外投影收起；截图 `ui-outline-hover-1201.png` / `ui-outline-press-1201.png`。
- 本地镜像 `.220` 构建（`sha256:c3b0fb577c501498603fa4225207c684290367356a2678ce87b0d0d4c4f888a1`）；生产仍 `.219`，未推 GHCR、未部署。commit `375b9b1` 已 push GitHub `ui/dense`。后台 cron 的邮件工具条 WIP 已 `git stash`（`cron mail toolbar WIP 2026-12-01 13:50`），未混入 `.220`。

## 2026-12-01 UI 视觉迭代续：认证入口 / 统计空态 / 备份详情（仅 GitHub，未部署）

- 参考取舍：借 Linear 认证页（uitaste.dev/library/linear-auth；标题 18px、品牌 logo + 单一任务、等比递减间距）——把登录标题从 30px 收到 20px、加 40px 品牌图标块、去掉背景漂移光斑；借 Vercel Geist「Draw each border once / 单色、发丝线、颜色只表达含义」（vercel.com/geist/colors）——认证卡片换成面板阴影 + 1px 边框，不再用 24px/70px 大投影；借 Stripe Empty state（docs.stripe.com/stripe-apps/patterns/empty-state）「没有数据时只给一个空态，不要满屏 0」——空邮箱隐藏 0% 环与全 0 指标，只留一处「暂无邮件数据」；借 OpenShip Backups 与 UX Patterns Guide 的渐进披露（openship.io/docs/dashboard/backups；uxpatternsguide.com 备份设置对比）——备份详情把「执行」前置、短字段两列、计划/保留改发丝分隔行，不再卡片套卡片。不借它们的多步向导、chip 筛选、命令面板。
- 认证：新增 `components/auth-shell.tsx`，`/login` 与 `/register` 共用同一品牌块（40px 发丝图标 + 20px 标题）与 1px 卡片；`index.css` 删除 `ui-orb-drift` 与 `.auth-orb-*`，`.auth-card` 动画 520ms→200ms、阴影改 `--panel-shadow`；`auth-states.tsx` 的错误卡同步去掉光斑；表单间距 20/16/8，主按钮 `mt-1`，注册/登录链接改前景色下划线。实测 390：h1 30→20px、卡片 414→398、光斑 2→0、动画 0.52→0.2s。
- 数据统计：`mail-statistics.tsx` 空邮箱早退为单个 176px 空态卡（图标 + 一处「暂无邮件数据」），不再渲染四指标带、0% 圆环与两张空图表；`profile.tsx` 空邮箱不渲染「使用情况」全 0 卡；容量 ≥90% 时顶部 `容量 95.8%` 标签同步 `text-destructive`；附件行文案从「附件 388 个附件」改为「附件 388 个」。实测 390 空态：重复文案 2→1、split 643px→无、全 0 指标 4→0。
- 备份地点：详情头部改单行「图标/名称/类型+凭据状态 + 编辑/更多」，移动端操作组右对齐；「立即执行」从字段之后移到启用开关下方，说明文字并排；S3 端点/最近成功整行，桶/区域、前缀/寻址两列（`grid-cols-2`，宽字段 `col-span-2`）；删除独立「凭据已加密」块与底部说明块；`backup-schedule-panel` / `backup-retention-panel` 外壳从 `rounded-lg border bg-muted/40` 改为 `border-t border-border/70 pt-4`（仍是两个独立面板，只是视觉上成为详情内的设置行）。实测存储卡 390 1205→832px、1440 892→703px；1440「从云端发现备份」1126→937px。
- 验证：`npx prettier --write` 后 `pnpm run check` rc=0（check:shadcn → ESLint → prettier --check → tsc → vite build 2423 modules）。新增 `apps/web/scripts/auth-stats-backup-density-regression.cjs` 17/17；同一探针跑旧镜像 `lanqin-email:dense` 4/17（失败项：光斑 2≠0、标题 30px、动画 0.52s、无下划线、空态 0≠1、容量标签 rgb(87,99,117)、备份 1 列、执行按钮在字段后、无分隔行、390 高度 1073、1440 高度 829、发现卡 top 1102）。红线复跑：`auth-entry` 7/7、`sidebar-width` 18/18、`shell-layout` 4/4、`sidebar-rhythm` pass、`mail-row-end-actions` pass、`ui-detail-density` 10/10、`status-badge-semantics` 9/9、`metric-surfaces-density` 20/20、`admin-row-stats-density` 10/10、`admin-data-surfaces` 24/24、`rules-admin-compose` 47/47、`compose-profile-density` 20/20、`verify-brand-selection` 5/5、`check-shift-focus` pass、`check-avatar-flash` pass、`verify-list-state-marks` 11/11、`verify-stats-visual` 8/8。截图 `sprint-ship-{login,register,stats-empty,stats-danger,backups}-{1440,390,1440-dark}.png`；vision 复核：登录无光斑/品牌块紧凑、空态单卡、备份字段两列与执行前置、深色分隔行可辨。
- 未构建镜像、未推 GHCR、未碰 `/opt/lanqin-email` 与生产；工作树 9 个源文件 + 1 个新回归脚本 + backlog。
- 下一轮候选：① 数据统计「文件夹分布」条形按数量/容量切换时右侧次值弱化，减少同时读两组数；② 备份页左侧地点列表在只有 1–3 项时的空白与 16rem 宽度；③ 管理端用户/邮箱卡片与表格行操作形态收口；④ 登录 2FA 步骤的返回与提示文案层级。
## 2026-12-01 发件人品牌图标（.221 已上线）

- 目标：列表/详情用本地品牌图标替换首字母，浏览器不请求任何第三方图片；未知品牌和免费邮箱继续用首字母。参考用户方案：域名映射 + 本地 SVG + 同源接口，不跑 15k 次在线 API、不在 BWG/DMIT 上做可能触发滥用的批量请求。
- 数据：LogoHub 包内 14,957 个 SVG 已落到 `logos/`（141MB，`.gitignore` 忽略）；`scripts/build-sender-logo-map.py` 从 `index.csv` + `llms-full.txt` 生成映射，过滤成 5,620 个注册域 / 19,292 个名称，所有值都校验本地文件存在；GitHub、Google、Microsoft、Apple、Amazon、腾讯云、DMIT、Gate、AdsPower、Ciallo 等手工覆盖。只保留注册域，解析时逐级匹配父域，避免 `support.apple.com` 被产品页误配。
- 后端：新增 `GET /api/mail/sender-avatar`（`mail.access` + `mail.read`），按域名优先、名称精确/单词兜底；免费邮箱和 ESP 直接 404。SVG 走 XML token 清洗（script/foreignObject/iframe/object/embed/on*/外部 href），响应带 CSP、nosniff、same-origin、30 天 immutable 缓存和 ETag；PNG/ICO 也支持。
- 前端：`SenderAvatar` 列表 28px、详情 40px；未知/加载失败回退 `accountInitial`；设置页「显示发件人图标」开关默认开（localStorage，同浏览器即时生效）。列表紧凑行按开关动态收放 28px 网格列。
- 验证：Bero 本机临时 API 实测 Microsoft/Google/GitHub/Apple 子域/腾讯云/DMIT/AdsPower/Gate 200，Gmail 404，ETag 304；Go 定向用例 `TestResolveSenderLogoSlug` / `TestSanitizeSenderLogoSVG` 通过，`go build ./...` 通过；`pnpm run check` rc=0；Playwright 12/12（新增桌面列表/详情与 390 手机品牌图标用例）。截图 `ui-sender-avatar-1201.png` / `ui-sender-avatar-mobile-1201.png`，vision 复核无挤压/遮挡。
- Bero 构建 `.221`：`sha256:1fc05fcda5d3dcdbb82d164813b33767ef2a6188f65260501943b8c60d90f71b`（556427726 B）；镜像内 `nginx -t`/`postfix check`/`doveconf -n` 通过，前端产物含 `sender-avatar`；临时容器实测 Microsoft/Aliyun 200、Gmail 404。已推 GHCR 并上线 BWG `.221`：`/opt/lanqin-email/logos` 14,957 文件/141MB，compose 只读挂载 `./logos:/app/logos:ro`，`LANQIN_SENDER_LOGO_DIR=/app/logos`；容器 healthy、readyz 200、web 200、未登录图标接口 401，DB 48 文件夹/232 封。回滚：`.env.bak-before-221`、`docker-compose.yml.bak-before-221`、`data/lanqin.db.before-221`。

## 2026-12-01 13 条交互修复（.222 已上线）

- 用户点名 13 条：收件箱列表不显示发件人 logo；右键标未读要点两次；外部邮箱总收纳+加号；文件夹右键去掉无用移动项与三点按钮；标签右键菜单替代铅笔；外部邮箱右键菜单；手机长按菜单/长按拖拽；个人中心头部与分组标题对齐/字形；三处侧栏 active 框长短不一；侧栏宽度缓存；写信输入框底色；右侧弹层从左侧滑入；紧凑布局去掉全部/未读。
- 关键根因：详情自动补标的 effect 在用户手动标未读后又发一次 `markRead(true)`；`markRead`/`markExternalRead` 的 `onMutate` 现在把目标 id 写入 `autoReadMessageRef`，详情补标跳过该 id。Playwright 实测第一次请求 `{"read":false}` 后 1.5s DB 仍为 false。
- 移动端：450ms 长按激活手势，未移动则打开对应右键菜单，移动则按 `data-touch-*` 落点排序；`touchend` preventDefault + 500ms 点击抑制，避免菜单打开后补发 click。消息行单独 500ms 长按 hook。CDP 实测文件夹/标签/外部邮箱拖拽顺序持久化，消息长按菜单可用。
- 侧栏：三处 active 统一 254×36、图标 x=12/文字 x=36；后台分组 `p-0 pr-px`，分组标题统一 12px/600；宽度存 `lanqin:sidebar-width`（231–367，默认 255），拖动 320px 后刷新/切页保持。
- 样式：写信收件人/主题/发件人输入 `bg-muted/70 + border-border/50`；Dropdown/Select/Tooltip 去掉横向 `slide-in-from-*`，保留触发原点 zoom/fade；紧凑布局删除「全部/未读」按钮，筛选下拉继续承担。
- 验证：`pnpm run check` rc=0（2426 modules）；`TMPDIR=/tmp go test ./...` 全绿；生产 `.222` healthy、readyz 200、web 200、未登录标签重命名路由 401、产物含 `lanqin:sidebar-width`；DB 48 文件夹/233 封/3 标签。回滚 `.env.bak-before-222`、`docker-compose.yml.bak-before-222`、`data/lanqin.db.before-222`（600，48MB）。

## 2026-12-01 破坏性按钮去高光 + Nippon 蘇芳（.223 已上线）

- 用户截图反馈删除标签确认框的红色按钮仍有拟物高光，且要求换 NIPPON COLORS 的日系高级色。
- 色值：浅色实心底 `蘇芳 #8E354A`（HSL `345.8 45.6% 38.2%`，白字对比 7.29:1），hover `苺 #B5495B`（`350 42.5% 49.8%`，4.94:1），active `#7A2C3F`（`345.4 47% 32.5%`）；深色底 `346 42% 48%`、hover `350 43% 55%`、active `346 45% 40%`。
- `buttonVariants.destructive` 去掉 `--control-shadow` / hover 投影，改 `shadow-none`；`ConfirmDialog` 警示瓦片从写死 `red-50/red-700` 改为 `border-destructive/20 bg-destructive/10 text-destructive`。全局 `text-destructive`/`bg-destructive` 同步换色，其他实心删除按钮一致。
- 验证：Bero 本地 Playwright 打开删除标签确认框，计算样式 `box-shadow` 五层全透明，底色对齐 Nippon `#8E354A`；截图 vision 复核无高光/渐变/内阴影；`pnpm run check` rc=0（2426 modules）。
- 上线：`.223` 已推 GHCR，digest `sha256:7e850f6992a184f735afb9b8098549256b7c874d09a8cc85fafaecc03ddfa3ec`；BWG `LANQIN_IMAGE` 已切、容器 healthy、RESTARTS=0、readyz/web 200；线上 CSS 实测含 `--destructive:345.8 45.6% 38.2%`；DB 48 文件夹/233 封/3 标签，`PRAGMA integrity_check` ok。回滚：`.env.bak-before-223`、`docker-compose.yml.bak-before-223`、`data/lanqin.db.before-223`（600，49,356,800 B）。

## 2026-12-01 手机长按/拖拽真机兼容修复（.224 已上线）

- 现象：Android/iPhone 上长按文件夹/标签/外部邮箱/邮件行不弹自定义菜单，长按后拖拽也不排序；桌面与 Chromium touch 模拟正常。
- 根因三层：① React 的 `onTouchMove` 在 iOS 是 passive，`preventDefault()` 拦不住滚动，长按激活后手势被页面滚动/`touchcancel` 吃掉；② 激活前 8px 阈值对真手指抖动太紧，长按常在计时器到点前被清掉；③ HTML5 `draggable` 在移动端与自定义 touch 手势抢事件，iOS 还会先弹系统文字 callout。
- 修法：长按激活后在行元素挂原生 `touchmove`（`passive:false`）拦截滚动；激活前阈值 12px、邮件行 14px；touchend 时总位移 ≤14px 且无落点仍打开菜单；移动端关闭 `draggable`；行加 `select-none` + `-webkit-touch-callout:none`。
- 验证：iPhone 13 模拟（`hasTouch`）长按标签带 7px 抖动仍出「打开标签/重命名标签/删除标签」；拖拽标签「客户 2026」到「账单」前，顺序从 `账单,待办,客户` 变为 `客户,账单,待办`；邮件行带 4px 抖动出「打开邮件/标为未读」等菜单；控制台无 passive 警告；Android Pixel 7 触摸模拟同样能出长按菜单。`pnpm run check` rc=0（2426 modules）。
- 上线：`.224` 已推 GHCR，digest `sha256:7640338926d53a11efde72fb2ec1a53444c9cd4716c37c8581cd4da6369e0b8b`；BWG `LANQIN_IMAGE` 已切、容器 healthy、RESTARTS=0、readyz/web 200；线上 bundle 含 `data-touch-label` 与 `passive:!1`；DB 48 文件夹/233 封/3 标签。回滚：`.env.bak-before-224`、`docker-compose.yml.bak-before-224`、`data/lanqin.db.before-224`。

## 2026-12-01 移动端抽屉克制磨砂 + 颜色渐变（.225 已上线）

- 用户选定 A（克制磨砂）并要求加颜色渐变；明确只换表面材质/颜色，不改圆角、宽度、间距和组件结构。
- 实现：仅给邮箱移动端 `SheetContent` 加 `.sidebar-glass`，内部 `Sidebar` 在移动端改 `bg-transparent`；保留 320px 宽、4px 圆角、原布局。表面为冷蓝→中性→浅玫瑰的低饱和渐变，`backdrop-filter: blur(20px) saturate(1.38)`；`.dark` 给暗色渐变。
- 验证：Pixel 7 模拟计算样式 `border-radius:4px`、宽 320px、背景为三层渐变；截图 vision 确认布局未变、文字可读；`pnpm run check` rc=0（2426 modules）。
- 上线：与三项移动端交互修复一起进 `.225`，BWG 容器 healthy、readyz/web 200、线上 CSS 含 `sidebar-glass`；回滚点 `.env.bak-before-225`、`data/lanqin.db.before-225`。

## 2026-12-01 移动端三点交互修正（.225 已上线）

- 收件箱长按：Android 原生 `contextmenu` 也会触发右键 handler，`openMessageContextMenu` 顺手 `setSelectedId` 导致菜单和详情同时出现。移动端所有原生 contextmenu 直接交给 touch 手势，消息长按只走 `openMessageMenuAt`，不再选中邮件。
- 外部邮箱：手机点击账号不再 `openExternalFolder(..., "INBOX")`，只展开并把 `selectedExternalAccountId` 设为该账号以拉取文件夹；用户再点具体文件夹才进邮件视图。
- 侧边栏拖拽：长按 `contextmenu` 在移动端 suppress，菜单只在 touchend 且总位移 ≤14px 时打开；拖到目标行只排序，不弹菜单。
- 验证：Pixel 7 触摸模拟长按邮件后列表仍 13 行、菜单打开；外部账号点击后抽屉仍打开；标签拖拽过程中/结束后菜单文本均不存在；`pnpm run check` rc=0（2426 modules）。
- 上线：`.225` digest `sha256:1d8a7224620f71c10f8019a963e3401836d4f0470f1d9173654d66f57b1f4f00`，healthy、RESTARTS=0、readyz/web 200；回滚 `.env.bak-before-225`、`docker-compose.yml.bak-before-225`、`data/lanqin.db.before-225`。

## 2026-12-01 磨砂去渐变并增强透明（.226 已上线）

- 用户反馈 `.225` 的冷暖渐变观感不协调，且抽屉太实、看不出透明；只保留单色磨砂，不改 4px 圆角/320px 宽度/布局。
- 实现：`.sidebar-glass` 改为单色 `rgba(249,250,251,0.38)` + `backdrop-filter: blur(24px) saturate(1.02)`；暗色 `rgba(24,28,34,0.46)`；无 background-image。
- 验证：Bero Pixel 7 截图确认底层邮件列表形状透出、文字可读、计算圆角 4px/宽 320px；线上 CSS 为 `background-color:#f9fafb61`（0.38）；`pnpm run check` rc=0。
- 上线：`.226` digest `sha256:1516d93724298336cb68965914922fdf0a088f9df798264ef848805a0a1a87b8`；容器 healthy、RESTARTS=0、readyz/web 200；回滚 `.env.bak-before-226`、`data/lanqin.db.before-226`。

## 2026-12-01 撤回磨砂/渐变（.227 已上线）

- 用户认为 `.226` 的磨砂透明效果难看，要求所有磨砂/渐变全部撤掉，保留原侧栏设计。
- 回退：删除 `.sidebar-glass` CSS；移动端邮箱抽屉恢复原 `SheetContent` 类；`Sidebar` 恢复 `bg-sidebar`，不再 `bg-transparent`。保留 `.225` 的三项移动端交互修复。
- 验证：镜像内 `grep sidebar-glass` 为 `GLASS_REMOVED`；`pnpm run check` rc=0（2426 modules）；线上 CSS/JS 无磨砂类。
- 上线：`.227` digest `sha256:2b3f131f666399ccc22ac4f5a8509c91a87a8cf96eb12ab9ea05ddc82d42ad04`；容器 healthy、RESTARTS=0、readyz/web 200；回滚 `.env.bak-before-227`、`data/lanqin.db.before-227`。

## 2026-12-01 收件箱未读点/侧栏加号/三点菜单（.228 已上线）

- 用户要求未读蓝点移到勾选框下面并让发件人对齐；同时去掉外部邮箱/文件夹/标签三个加号，以及收件箱邮件行的三点菜单。
- 实现：CompactMessageRow 左侧改为固定 w-4 竖向槽，勾选框在上、未读点在下；发件人统一起点。移除侧栏三处 Plus 按钮；移除 Compact/MessageRow 的 MoreVertical 按钮及对应 onMenu props，邮件右键/长按菜单保留。
- 验证：Pixel 7 截图确认未读点在下、发件人左对齐、行内三点消失；`pnpm run check` rc=0（2426 modules）。
- 上线：`.228` digest `sha256:e8d855d528eaa7f4ecfa792086cb86574983a7c864d23731d89b70eacbcb013a`；容器 healthy、RESTARTS=0、readyz/web 200；回滚 `.env.bak-before-228`、`data/lanqin.db.before-228`。

## 2026-12-01 详情发件人对齐 + 营销邮件手机排版（.229/.230 已上线）

- 用户指出详情页发信人（姓名/地址）被头像缩进，和主题、正文左缘不一致；Cloudflare 这类通知邮件正文在手机上仍有排版问题。
- 发件人块：`MessageMetaPanel` 改为文字列在前、头像放右侧，姓名/地址/收件人与 `h1`、iframe 正文统一从内容边（Pixel 7 下 x=16）起排。
- HTML 正文：营销邮件常用 `table width=650` 和 `td padding 40px`，仅加 `max-width` 仍会被 min-content 撑开；注入 `table { width:100%!important }`、`td/th { white-space:normal!important }`，并在窄屏把横向 padding >24px 的元素压平。实测 Cloudflare 通知 iframe `scrollWidth=380`、正文段落 x=0（+ iframe 16 = 16），无横向溢出。
- 验证：Pixel 7 + 真实 Cloudflare HTML 样本；`pnpm run check` rc=0；`.230` 镜像自检后上线，容器 healthy、RESTARTS=0、WEB=200；`data-lq-mobile-flush` 在生产 bundle 命中 2 处。
- 回滚：`.229` 仅发件人块、`.230` 含正文兼容；BWG `.env.bak-before-229`/`.env.bak-before-230`、`data/lanqin.db.before-230`（49,356,800 B）。

## 2026-12-01 详细列表发件人对齐（.231 已上线）

- 用户截图指出列表里发件人比主题/正文更靠右：`MessageRow` 把未读点放在发件人前作为 flex item，主题和正文没有这个占位，导致发件人右移 14px。
- 修法：把未读点移到独立的左侧 6px rail（在复选框之后、正文列之前），发件人/主题/正文共用同一个起点；`CompactMessageRow` 原本已有同样 rail，保持不变。
- 验证：详细模式 1024px 下三行起点均为 `x=322`，未读点可见且不压字；`pnpm run check` rc=0；`.231` 已上线 healthy、RESTARTS=0、readyz/web 200。
- 回滚：`.env.bak-before-231`、`data/lanqin.db.before-231`（49,356,800 B）。

## 2026-12-01 详情头像恢复左侧（.232 已上线）

- 用户反馈 `.229` 把详情页头像移到右侧不习惯，要求回到发件人左边；保留 `.231` 的详细列表未读点 rail。
- 修法：`MessageMetaPanel` 恢复头像在左、文字列在右；主题/正文位置不变，发件人文字随头像缩进。
- 验证：Pixel 7 详情页头像可见在左，meta 根节点 x=16；`pnpm run check` rc=0；`.232` 上线 healthy、RESTARTS=0、readyz/web 200。
- 回滚：`.env.bak-before-232`、`data/lanqin.db.before-232`（49,356,800 B）。

## 2026-12-01 星标高级色与未读栏（.233 已上线）

- 用户嫌星标亮黄丑，要求 Nippon 高级色；勾选框在手机上偏上，要求桌面/手机均与发件人齐平，未读点居中放在框下，并收紧左侧空白。
- 星标：新增 `--star` / `--star-hover` token（浅色 `#BA9132` 黄橡，深色提亮），`mail-star-active` / `mail-star-hover` / `mail-star-color` 统一替换所有黄星。
- 未读栏：Compact 行左 padding 12→8、列间距 12→8，文字起点 x40→32；复选框加 `mt-1.5`，与发件人垂直中心齐平；未读点用 absolute + inset/m-auto 在 16px 列内水平居中，置于框下。
- 验证：Pixel 7 下 checkbox/sender center 均 y=175，dot center x16；详细列表 1024 checkbox/sender cy 均 16；点击星标 computed `rgb(186,145,50)`；`pnpm run check` rc=0；生产 CSS 含 `--star:41.9`。
- 回滚：`.env.bak-before-233`、`data/lanqin.db.before-233`（49,356,800 B）。

## 2026-12-01 星标 #F7D94C 与未读点最终对齐（.234 已上线）

- 用户嫌 #BA9132 太深，指定 #F7D94C；并要求电脑/手机复选框都与发件人齐平，未读点在框下居中、不能贴框。
- 星标：token 改 `--star: 49.5 91.4% 63.3%`（#F7D94C），active computed `rgb(247,217,76)`。
- 未读栏：Compact 桌面网格去掉独立 dot 列，checkbox+dot 收进同一左 rail；dot 用 absolute 放在 checkbox 下方 4px，自身 16px 框内居中。手机 self-start、桌面 grid self-center，保证 checkbox 与发件人中心一致。
- 实测：手机 checkbox/sender cy=26，dot cx=16、cy=46；桌面 compact checkbox/sender cy=22，dot cx=288、cy=42；详细列表 checkbox/sender cy=16。
- 验证：`pnpm run check` rc=0；`.234` healthy、RESTARTS=0、readyz/web 200；生产 CSS `--star:49.5`。
- 回滚：`.env.bak-before-234`、`data/lanqin.db.before-234`（49,356,800 B）。

## 2026-12-01 未读点与标题齐平（.235 已上线）

- 用户明确未读点要和邮件标题同一水平线。此前点是“在勾选框下方”，但比标题高 8px（手机）/1px（桌面详细）。
- 修法：Compact 手机点下移 8px（`mt-3`，桌面 `sm:mt-1` 保持）；详细列表点下移 1px（`mt-[5px]`）；横向仍在 16px 勾选框列内居中。
- 实测：手机 subject cy=54、dot cy=54，dot cx=16；1024 详细 subject cy=37、dot cy=37，dot cx=282；`pnpm run check` rc=0。
- 上线：`.235` digest `sha256:ad54e8667ef8f56d072718aede5d81fdb259372e2a1b9db71a7994d1a3c10b3f`，healthy、RESTARTS=0、readyz/web 200；回滚 `.env.bak-before-235`、`data/lanqin.db.before-235`。

## 2026-12-02 LQ-001/LQ-002 授权修复（未部署）

- LQ-001：标签组标题与标签项的右键/长按菜单增加「新建标签」；选择后复用既有 `NewLabelButton` 编辑器，不恢复侧栏加号。桌面/移动、空标签、重复名、失败回滚、键盘与权限共 33 项回归全过。
- LQ-002：阅读器不再把所有表格强制 100%；`normalizeMailFrameLayout` 记录原始定宽，内联宽度改 `min(原宽,100%)`，全局只保留 `max-width` 与 `min-width:0`。79 项回归全过；同一脚本指向冻结旧快照为 25/79（54 项失败），证明修复前表格被拉伸。
- 验证：`pnpm run check` rc=0（2426 modules）；未改 LQ-003 的 td padding；未 push GHCR、未部署 BWG。

## 2026-12-02 邮箱管理页去历史入口与重排（未部署）

- 用户反馈 `/profile?tab=mailboxes` 还有「历史」功能且页面排版乱。移除外部账号「历史」入口、选中账号状态、同步历史查询和单文件夹同步面板；`api.externalImapSyncRuns` / `syncExternalImapFolder` 客户端方法一并删除。
- 邮箱账号改为单列行，当前邮箱不再重复显示「设为当前」；外部账号主操作只留「测试 / 同步 / 编辑」，文件夹显示、重新授权、启停、删除收进「更多操作」；OAuth 添加方式独立成行，账号列表加「已接入账号 · N」分组标题。
- 回归：`profile-external-edit-regression.cjs` 4/4；`profile-mailboxes-layout-regression.cjs` 9/9（桌面/手机无历史入口、无 `/runs` 请求、无横向溢出）；`pnpm run check` rc=0。未部署。

## 2026-12-02 验证码截断与 TG 推送版式（.236 已上线）

- 根因：`extractVerificationCode` 先把关键词后的文本按 24 字截断再取数字，Meta 邮件「验证码来登录…登录码 362185」被截成 `36218`；`登录码` 又不在关键词里。改为保留完整文本、只丢弃起始位置超过窗口的匹配，并补 `登录码`；前后端同步修改。
- TG 推送改为发件人、标题、正文：发件人只留名称，去掉收件人和发件人邮箱，验证码不再单独占行（仍保留「复制验证码」按钮）；发件人与标题加粗，正文前留空行。
- 验证：`go test ./...` 全绿；`TestExtractVerificationCode` 新增 Meta 用例返回 `362185`；前端 `node --experimental-strip-types` 实测 6 位；`pnpm run check` rc=0。已部署 .236。

## 2026-12-02 数据统计页消除中间空白（.237 已上线）

- 用户反馈 `/profile?tab=stats` 中间有空白。根因是本地默认文件夹里有一串 0 封 0 B 的行，把「文件夹分布」左卡拉到 492px，右列两张卡用 `justify-between` 把「存储用量」推到最底部，中间留下约 89px 空洞。
- 改法：分布列表过滤 `count=0 && bytes=0` 的空文件夹；右侧 rail 去掉 `justify-between`，保留普通 `gap-4`；外层 grid 保持默认 stretch，左卡与右列底边对齐。手机端邮箱选择与刷新按钮同一行。
- 验证：新增 `stats-empty-folders-layout-regression.cjs` 6/6（1440 行数=6、右列卡间 gap=16、左右底边差=0、390 工具条同一行、无横溢）；`metric-surfaces-density-regression.cjs` 20/20；`verify-stats-visual.cjs` 8/8；`pnpm run check` rc=0。已部署 .237。

## 2026-12-02 侧栏右键菜单统一（未部署）

- 文件夹/标签右键顺序统一为「打开 / 刷新 / 重命名 / 新建 / 删除」；标签组标题只保留「新建」，系统文件夹不能重命名/删除。邮件右键菜单明确不出现「新建文件夹」。
- 文件夹重命名新增 `POST /api/mail/folders/{id}`：同时更新 folders.name/role、Maildir 的 `.名字` 目录和 messages.raw_path；目标重名 409，系统文件夹 400。
- 回归：`sidebar-context-menu-order-regression.cjs` 5/5；`mail-label-create-menu-regression.cjs` 33/33；新增 `TestRenameMailFolderMovesMaildirAndRawPath`；`pnpm run check` rc=0。未部署。

## 2026-12-02 审查报告第二轮修复（LQ-003/014/015/018/026/029/036/064/065/081/082/086，未部署）

- LQ-003 手机留白压平只看横向分量：`mail-content.ts` 的判定抽成 `lib/mobile-padding.ts`，按 1/2/3/4 值 shorthand 取 left/right（`padding: 32px 16px` 不再清零左右）。7 项单测 `scripts/mobile-padding.test.mjs`。
- LQ-014 AVIF 附件可预览：前端 `imageMime` 白名单补 `avif`，与后端 inline 白名单一致。
- LQ-015 srcset 按规范分词：新增 `lib/srcset.ts`，data URI 内部逗号不再当分隔符；混合候选只删远程那条，纯 data: 的 srcset 原样保留。6 项单测 `scripts/srcset.test.mjs`。
- LQ-018 只填 Cc/Bcc 可即时发送：To 去掉 HTML `required`，改为提交前业务校验「至少一个收件人」，与后端/定时发送口径一致。
- LQ-026 远端文件夹名路径穿越：`sanitizeRemoteFolderLocalName` 逐段丢弃 `..`/`.`/空段与控制字符；`ensureMaildirFolderDirs` 增加 `pathIsUnderRoot` 兜底，根外目录直接报错不再创建。
- LQ-029 SMTP 收件人上限回 552 5.5.3（原 452 4.5.3 让客户端无限重试）。
- LQ-036 `isUniqueViolation` 改看 SQLite 扩展错误码（2067/1555），CHECK/NOT NULL/FK 不再被当成「已存在」。
- LQ-064 远端直连内嵌图：BODYSTRUCTURE 写入 `ContentID`、带 Content-ID 的无名 inline 部件不再丢弃；远端附件接口按 `?inline=1` 做白名单+魔数校验。
- LQ-065 英文 Gmail All Mail：新增 `externalIMAPIsAllMailRemote`（快照 role=All 优先、名称兜底），主映射与彻底删除两处硬编码中文名替换。
- LQ-081 注册页默认选中第一个域名，避免隐藏必填下拉静默拦住提交；无选中且存在域名时抛可见错误。
- LQ-082 注册失败重置 Turnstile（清 token + 递增 reset key 重挂载 widget），与登录页一致。
- LQ-086 `/api/mail/threads` 的会话计数改用 `localThreadCountExpr`（带共享范围），参数顺序为 COUNT 在前、WHERE 在后；`TestSharedListThreadCountHonorsShareScope` 补 threads 断言（owner 3 / 共享方 1）。
- 验证：`go vet` + 全量 `go test -parallel 2 ./...`；`pnpm run check` rc=0；新增 Go 用例 `review_fixes_test.go`（552、唯一冲突分类、文件夹名净化、Maildir 越界、远端 Content-ID）。未部署、未推 GHCR。

## 2026-12-02 审查报告第三轮修复（LQ-031/047/048/049，未部署）

- LQ-047 Telegram 队列在投递前复核账号与权限：worker claim 后重新读用户，停用/收回 `mail.rules.manage`/`mail.access`/`mail.messages.read` 或邮箱已不在该用户名下时删除排队项、不发送（fail-closed）。用例 `TestTelegramQueuedNotificationNotSentAfterUserDisabled`（停用后 0 次投递 + 队列清空；重新启用正对照 1 次）。
- LQ-048 消息头参与 200 字预算：发件人截 60 字、主题截 80 字，超长主题不再让整条推送突破预算/Telegram 4096。用例 `TestTelegramHeaderFitsBudget`。
- LQ-049 webhook 永久 4xx 不再写 `delivered_at`：改为把 `attempt_count` 顶到上限，队列投影成 failed，管理员可在修好端点后手动重试（原实现显示「已投递」且无重试按钮）。用例 `TestStatusWebhookPermanentFailureIsFailedNotDelivered`。
- LQ-031 `allowInsecureHttp` / `publicBaseUrl` / `publicHostname` 纳入超管判定，与 SMTP 中继、注册开关同口径。用例 `TestTransportSecuritySettingsRequireSuperAdmin`（委派管理员 403、无关字段 200、超管 200）。
- 验证：`go vet ./...` + 全量 `go test -parallel 2 ./...`。未部署、未推 GHCR。

## 2026-12-02 审查报告第四轮修复（LQ-020/060/063，未部署）

- LQ-060 设置保存不再用旧快照覆盖并发修改：`save.mutationFn` 先 `fetchQuery` 重新读一次设置，未挂载标签页的字段改用这次快照回填（当前标签页仍以表单值为准）。
- LQ-063 保存失败回滚开关：抽出 `applySettingsState`，`onError` 时用当前服务端快照把 15 个 Switch 状态复位（不 invalidate，避免重挂表单丢掉其它标签的未保存编辑）。
- LQ-020 隐藏文件夹读取 fail-closed：`externalIMAPHiddenFolderSet` 改为返回 `(map, error)`，同步路径读失败直接中止本轮；列表接口降级为空集并留日志。用例 `TestHiddenFolderReadFailureReturnsError`。
- 验证：`go vet` + 全量 `go test -parallel 2 ./...` 12 包；`pnpm run check` rc=0。未部署、未推 GHCR。

## 2026-12-02 审查报告第五轮修复（LQ-016/017/058，未部署）

- LQ-016 草稿附件冲突回滚只删本次写下的附件：新增 `deleteWrittenDraftAttachments`（按本次 `written` 路径删行+文件），5 处失败分支不再用「旧快照补集」`deleteAttachmentsExcept`，CAS 冲突失败方不会删掉胜者刚保存的附件。用例 `TestDraftConflictRollbackKeepsWinnerAttachments`。
- LQ-017 详情拉取失败不再静默降级：`withFullBody` 失败返回 null，回复/全部回复/转发改为提示「原文加载失败」并停止打开编辑器；`attachmentFilesFromMessage` 对 `hasAttachments=true` 但明细为空的行标为缺失。
- LQ-058 投递期间续租：`startSendLeaseRenewal` 每分钟把 `lease_until` 往后推（租约 15 分钟），被接管/终态即停；避免慢链路大附件被 `recoverStaleSendQueueItems` 重新入队、收件人收到两封。用例 `TestSendQueueLeaseRenewalKeepsActiveDelivery`。
- 验证：`go vet ./...` + 全量 `go test -parallel 2 ./...` 12 包；`pnpm run check` rc=0。未部署、未推 GHCR。

## 2026-12-02 审查报告第六轮修复（LQ-028，未部署）

- 分别定时发送单批上限 50：`maxScheduledBatchRows`，超过返回 400 提示改用普通群发。每行都带一份完整附件 payload，之前没有批次上限。用例 `TestScheduledBatchRowCapRejectsOversizedBatch`（50 行拒绝 / 49 行通过）。
- `refreshPendingScheduledSendContent` 改两段式：先取 id，再逐条读 payload→改→写回，峰值内存从「整批 payload」降到单条；正文/收件人未变化且附件未改时跳过 UPDATE。避免草稿自动保存时几十 MB 常驻 + 全批重写 WAL。
- 验证：`go vet ./...` + 全量 `go test -parallel 2 ./...` 12 包。未部署、未推 GHCR。

## 2026-12-02 审查报告第七轮修复（LQ-080，未部署）

- 删除用户 / 删除邮箱要求操作者当前密码：后端 `adminDeleteReauth` 读 DELETE body 的 `currentPassword` 走 `requireAdminReauth`（空体/错密码 401），与创建用户、重置密码同门槛；API token 的 v1 路由不受影响。
- 前端 `ConfirmDialog` 复用 `requirePassword`：用户/邮箱删除确认框要求输入当前密码；`api.deleteUser/deleteMailbox` 带 body。
- 兼容性：管理员 DELETE 现在需要请求体；既有脚本式调用会被 401 拒绝（报告已提示该取舍）。
- 验证：`go vet` + 全量 `go test -parallel 2 ./...` 12 包；`pnpm run check` rc=0；用例 `TestAdminDeleteUserRequiresCurrentPassword`（无密码/错密码 401 且用户仍在，正确密码 200）。未部署。

## 2026-12-02 审查报告第八轮修复（LQ-022，未部署）

- 外部导入件彻底删除的 twin 范围：`applyMessageDelete` 在删主行之前先取 `externalIMAPAccountIDsForMessage` 快照并传给 `applyMessageDeleteTwins`；映射读失败则跳过 twin 清理（fail-closed）。批量路径用删除前的 `externalAccounts` 快照。
- 影响：删 A 账号的副本不再把同 Message-ID 的 B 账号副本远端 MOVE/EXPUNGE，也不再把本地 Sent 副本移进回收站。
- 用例 `TestDeleteTwinsScopeUsesSnapshotBeforeMappingRemoval`（模拟映射摘除后 twin 未被删）。
- 验证：`go vet` + 全量 `go test -parallel 2 ./...` 12 包。未部署、未推 GHCR。

## 2026-12-03 审查报告第九轮修复（LQ-004/051/053/055/056，未部署）

- LQ-004 CI 监听 `main` 与 `ui/dense`（工作分支此前完全不跑门禁）。
- LQ-051 `docker-compose.dev.yml` 删除 api 服务下重复的 `volumes:`（Compose 解析直接失败）；删除失效的 `dev-up-postgres`/`dev-up-mysql`/`dev-up-all` 目标；`Dockerfile.dev` Go 1.27.4；dev web 换 node:26 + `npm i -g pnpm@12.23.0`，不再走 corepack。
- LQ-053 `CONTRIBUTING.md` / `docs/native-deployment.md` 对齐 go.mod/package.json/CI：Go 1.27.4、Node 26、pnpm 12.23.0；clone 指向本 fork；README 圆角 6px → 4px。
- LQ-055 删除未维护的 `Dockerfile.optimized`、`make docker-build-optimized` 与 `.dockerignore` 条目。
- LQ-056 `compose-config` job 渲染全部受支持组合（base/build/backup、stack/build/backup、dev）；`docs/backup-admin.md` 改成实际覆盖范围，删除已不存在的 MySQL/PostgreSQL 组合描述。
- 验证：本地逐条 `docker compose ... config --quiet` 全过；ci.yml 用 PyYAML 解析通过；无 Go/前端代码改动。未部署。

## 2026-12-03 审查报告第十轮修复（LQ-006/023/024/025，未部署）

- LQ-006 导入时复制远端 `\Flagged`：`importExternalIMAPMessage` 设置 `stored.IsStarred`，列表显示与 maildir S 旗标一致，下一轮扫描不会把星标改回去。用例 `TestExternalImportCopiesRemoteStarFlag`。
- LQ-023 入库地址只规范域、不删 local part：新增 `normalizeAddressHeader`，From 与 To/Cc 解析不再套用本系统邮箱名的 `normalizeEmail`（`o'brien` 不再变 `obrien`）。用例 `TestMailParsePreservesExternalLocalPart`。
- LQ-024 正文部件带 `name=`/`inline; filename=` 不再当附件：只有 `Content-Disposition: attachment` 的文本才算附件，正文不再整段丢失。用例 `TestMailParseTreatsNamedHTMLAsBody`。
- LQ-025 单部件 base64 失败不再让整封邮件永不入库：附件跳过、正文保留可读部分。用例 `TestMailParseSurvivesBrokenPartEncoding`。
- 过程中发现并修正：`mime.ParseMediaType` 的第一个返回值才是 disposition，不能取 `params["disposition"]`（首版改动导致 .txt 附件被当正文，全量测试抓到 4 个失败后修复）。
- 验证：`go vet` + 全量 `go test -parallel 2 ./...` 12 包全绿。未部署、未推 GHCR。

## 2026-12-03 审查报告第十一轮修复（LQ-009，未部署）

- 非文件夹视图「全部已读」逐封标记改为「逐封吞错 + 计数」：任何一封失败不再让整个操作 reject，已成功的部分照常刷新，toast 报「已标记 N，M 封失败」。
- 验证：`pnpm run check` rc=0（tsc/eslint/prettier/vite）。未部署。

## 2026-12-03 审查报告第十二轮修复（LQ-045，未部署）

- 删除 `backupEncryptionView.EnvironmentKeyConfigured`：`saveBackupEncryption` 只支持 password 模式，key 模式没有保存/消费入口，这个字段永远是 false；同时移除前端 `api-types.ts` 字段、测试 fixture、`docs/API.md` 契约描述。保留 `backupEncryptionRecord.Mode=="key"` 的旧记录兼容读取。
- 用例 `TestBackupEncryptionUnavailableWithoutServerKey`：没有服务端密钥时接口 503，避免再出现「看起来支持、实际没实现」的字段。
- 验证：`go vet` + `go test -run Backup ./internal/app` 61s 全绿；`pnpm run check` rc=0；`backup-ui.test.mjs` 通过。未部署。

## 2026-12-03 审查报告第十三轮修复（LQ-010，未部署）

- 页脚与空态跟随「本页可见条数」：`MailPagination` 的 `itemCount` 改传 `visibleMessages.length`（桌面与紧凑列表都改），0 可见时显示 `0 / 总数` 而不是 `21–20 / N`；本页邮件全被客户端过滤（打开即标已读）时，空态改为「本页没有符合筛选的邮件，可翻到下一页」。
- 验证：`pnpm run check` rc=0。未部署（未做浏览器截图，逻辑直接由派生数据决定）。

## 2026-12-03 审查报告第十四轮修复（LQ-011/012，未部署）

- LQ-011 移动端侧栏菜单被模态 Sheet 挡住：三个打开入口统一走 `openAfterSidebarClosed`——Sheet 打开时先关闭它，等 260ms（退场动画、body pointer-events 恢复）再挂菜单。长按后第一下点击不再只关菜单。
- LQ-012 双指手势取消长按：`useLongPressMenu` 的 touchstart/touchmove 在多指时清 timer（不动 fired，避免菜单已开时丢 click 保护）、touchcancel 清 fired；侧栏 `beginTouchGesture`/`moveTouchGesture` 多指时 `clearTouchGesture()`。
- 验证：`pnpm run check` rc=0。未做浏览器合成触摸复现（审查用的 m03 fixture 不在仓库里），这两条是代码级修复。

## 2026-12-03 审查报告第十五轮修复（LQ-013，未部署）

- 文件夹/标签排序增加键盘与读屏入口：右键/长按菜单新增「上移 / 下移」，边界项自动禁用；走既有 `reorderCustomFolder` / `reorderLabel`，与拖拽同一条持久化路径。
- 验证：`pnpm run check` rc=0。未部署。
- **2026-12-04 按要求移除，勿再补回**：用户明确不要这个入口。已删 `sidebarMenuEntries` 里的 move-up/move-down 两条 entry、`SidebarContextMenu` 与 `LabelContextMenu` 的 `onMoveUp`/`onMoveDown`/`canMoveUp`/`canMoveDown` 四组入参、辅助函数 `customFolderNeighbor`/`moveCustomFolder`/`labelNeighbor`/`moveLabelBy`，以及 lucide `ArrowUp`/`ArrowDown` 导入。拖拽排序（`reorderCustomFolder`/`reorderLabel`/`reorderExternalAccount`）保持不动。今后审查再提「键盘排序入口」一律跳过。

## 2026-12-04 审查报告第十六轮修复（LQ-037/005/008/027/021/038/087/039，未部署）

- LQ-037 启动重建全表扫：`rebuildStyleSheetMessageBodies` / `rebuildHTMLOnlyMessageSnippets` 前置「行数指纹」标记（`startupRepairFingerprint` = `v1:COUNT(*)`，存在 `system_settings`），数据没变化就跳过整表扫；新邮件入库后指纹变化会自动重跑，不再出现「打了标记就永远不修新数据」。用例 `TestStartupRepairMarkerSkipsSteadyStateAndRerunsAfterNewMail`。
- LQ-005 紧凑行未读点在 `sm` 断点垂直居中：`mail-message-row.tsx` 加 `sm:top-1/2 sm:mt-0 sm:-translate-y-1/2`，移动端布局不动。
- LQ-008 删除标签的乐观更新按邮件记 `labels` 字段（`touchedLabels`），失败只回滚这几封的标签，不再整体回写缓存快照；删掉已无引用的 `MessageCacheSnapshot` / `snapshotMessageCaches` / `restoreCachedMessage`。
- LQ-027 maildir 缺失文件检查按文件夹取 `raw_path`（`folder_id=?`，catch-all 单独走 `folder_id IS NULL AND mailbox_id IS NULL`），不再为同步一个文件夹扫全库。
- LQ-021 外部 IMAP 内联正文读取限长取 `min(2 MiB, maxMessageBytes)`（`externalIMAPInlineBodyUIDs` + `collectFetchBuffersLimited`）。**部分修复**：ENVELOPE 元数据分支仍是 `Fetch(...).Collect()`，go-imap 在解析器内读 literal，没法在库外限长；超大字段风险只能靠服务端配合。
- LQ-038 搜索不再因为附件名 `OR LIKE` 让 FTS 失效：三处查询改成 `m.id IN (FTS 命中 UNION attachments.filename LIKE)`，FTS 走索引、附件名单独补一条。
- LQ-087 搜索多词按 AND 切分（`{cols} : "词"` 逐词连接），引号内不切；任一词不足 3 个字符（trigram 下限）或没有词时退回整串短语，保持旧语义且不丢词。
- LQ-039 Reply-To 回填标记从「每封一行 `system_settings`」改成 `messages.reply_to_checked_path` 列（`migrateReplyToHeaderMarkers` 迁移旧标记后清理）。
- 验证：`go vet` + 全量 `go test -parallel 2 ./...` 12 包全绿（`ok internal/app 270.9s`）。

## 2026-12-04 审查报告第十七轮修复（LQ-041/042/043/052/054/071/074/072，未部署）

- LQ-041 恢复请求复用终态 job：同 requestId + 同指纹但 job 已终态时返回 409 `backup_restore_finished`，不再静默返回旧结果；前端 `backup-upload-panel` 在失败后重新生成 requestId 再允许重试。
- LQ-042 artifact 保留数 14 → 20，必须大于 pending job 上限 16，否则排队中的 job 源 artifact 被裁掉后报 `artifact_unavailable`（注释写明这条依赖）。
- LQ-043 interval 计划保存不再重置相位：同周期同单位且旧计划启用时沿用旧 `AnchorAt`，避免每次保存把锚点平移到 now。
- LQ-052（部分）`deploy/nginx/default.conf` 的 `/api/` 关 `proxy_buffering`/`proxy_cache` 并把超时提到 1h（SSE 与长任务）；`docker-compose.stack.yml` 不再发布 443（conf 只 listen 80，TLS 由宿主反代）。**未改镜像默认值**：本仓库只产出 all-in-one 镜像，`ghcr.io/al-xjh/lanqin-email-{api,web,...}` 不存在，改成自建 tag 只会 pull 失败；改为在 `deploy/.env.example` 注明 split stack 默认跑上游镜像、不含本仓库修复。
- LQ-054 `deploy/postfix/entrypoint.sh` 启动前清 `/var/spool/postfix/pid/master.pid`（容器重启后残留 pid 会让 `postfix check` 失败）。
- LQ-071 品牌图标只认域名：`resolveSenderLogoSlug` 有域名时只按 `m.Domains` 后缀匹配，匹配不到就返回空，**不再回退显示名匹配**（防任意域名伪造品牌徽标）；`host==""` 才走显示名。免费邮箱名单补 aliyun/mail.ru/zoho/189/21cn/gmx/yandex/aol/fastmail/tuta 等。
- LQ-074 白/黑名单互斥：新增同作用域时自动删掉对侧那条，响应带 `removedOpposite`，前端额外提示并按需刷新对侧列表。
- LQ-072 白名单命中但仍三项认证全失败时不豁免：`messageAuthAllFailed` 看 `auth_spf/auth_dkim/auth_dmarc`，任一项 pass 才算通过，全 fail 记 Warn 并当普通邮件处理。
- 验证：`go vet` + 全量 `go test`（同上一次门禁）+ `pnpm run check` rc=0。

## 2026-12-04 审查报告第十八轮修复（LQ-061/062/084，未部署）

- LQ-061 删收件规则改成事务：同事务内删该规则未投递的 `telegram_notification_outbox`、把该规则 `send_queue` 里 queued/failed 的转发置 canceled（sending 不动，避免删掉正在投递的行）。
- LQ-062 删除仍被规则引用的转发地址返回 409 并列出规则名（`forwardAddressReferencedRules` 扫 `mail_rules` 的 move/forward 动作）。
- LQ-084 删除文件夹时返回仍指向它的规则名，前端在成功 toast 里提示「仍有 N 条收件规则指向该文件夹，新邮件到达时会重新创建它」。
- 验证：同上一次门禁。

## 2026-12-04 审查报告第十九轮修复（LQ-040/044/046/067/068/033，未部署）

- LQ-040 备份快照纳管 `data/avatars/*` 与 `data/favicon.ico`：新增 `collectBackupBranding`，kind=`branding`，恢复侧 `validateReport` 放行该 kind 并约束目标必须在 `data/avatars/` 或 `data/favicon.ico`。
- LQ-044 备份 job/discovery 历史清理：`pruneBackupHistory` 在 `cleanupExpiredRows` 里按 30 天删终态 job（跳过 restore、跳过 registry 里活跃/待定/最近成功的），同步删 `<id>.` 前缀的 discovery 记录；解密失败的行保守跳过。
- LQ-046 恢复前大小预检不再只靠 discovery：`BackupRestoreDialog` 用 `discoveryEntry.bytes || artifact.bytes` 判定，`BackupUploadPanel` 把 `restoreMaxBytes` 传进去。
- LQ-067 恢复工作区 8 条目上限独立错误码 `backup_restore_workspace_limit`（413 + 中文文案），不再和「备份地点/配置大小超限」共用一句提示。
- LQ-068 恢复提交时对 destinations 只读比较（`backupCASCompare`），不再用随机 nonce 重封装后再比 revision：内容没变就不该因为重加密把 revision 抖掉，另一标签页的合法提交也不会被误判冲突。
- LQ-033 设置保存不再重挂整棵表单树：`<form>` 去 key，key 只挂在字段容器上；`MailTemplatesPanel` 移出 formKey 容器（仍常挂载 hidden），模板未保存内容不会被静默丢弃。
- 验证：`go vet` + 全量 `go test` + `pnpm run check`（含 tsc/build）全绿。

## 2026-12-04 审查报告第二十轮修复（LQ-034/078/079/069/085，未部署）

- LQ-034 测试 SMTP 支持直接用未保存的配置：`smtpTestRequest` 加可选 `smtpHost/smtpPort/smtpUsername/smtpPassword/smtpRequireTLS`；**带覆盖时仅超管可用**（等于允许服务端向任意主机发信）；密码留空沿用已保存值。前端只提交与已保存值不同的字段，普通管理员照旧测已保存配置。
- LQ-078 用户列表快捷改角色/停用只提交 `{role, disabled}`：`displayName` 与权限组改为「不提交=保持原值」，不再用行快照把并发改过的显示名写回去。
- LQ-079 改邮箱归属前先看影响：新增 `GET /api/admin/mailboxes/{id}/transfer-impact`（导入件/外部账号/待发/生效共享计数），确认框逐条列出将被删除或撤销的量。
- LQ-069 `<style>` 里写的 class/id/标签 padding 在手机上同样压平：新增 `mobileFlushSelectors(css)`（剥注释、跳过 @ 规则整块、只收单 class/id/标签这类简单选择器），`normalizeMailFrameLayout` 给命中元素打 `data-lq-mobile-flush`。自测 10 条（含 @media/@import/伪类/复合选择器/`padding:32px 16px` 不该压）全过。
- LQ-085 `docs/openapi.json` 每个 operation 声明所需 scope（32 个，含 `/attachments/{id}` 新增 `head`），删除全局默认 security；`bearerAuth` 描述列出 12 个 scope 与缺 scope 的 403 文案。`/delivery-events` 仍是 HMAC、`security: []`。
- 验证：`go vet` + 全量 `go test` + `pnpm run check`（含 `tsc -b && vite build`）全绿。

## 2026-12-04 审查报告第二十一轮修复（LQ-083/059，未部署）

- LQ-083 规则「日期」条件不再用进程时区：新增 `LANQIN_RULE_TIMEZONE`（IANA 名称），`ruleDateLocation()` 优先用它、留空才跟随 `time.Local`；`ruleDateConditionMatches` 与 `parseRuleDateValue` 都改走它，非法时区记 Warn 并退回进程时区。`deploy/.env.example` 与 all-in-one 镜像默认 `Asia/Shanghai`（容器进程时区是 UTC，不设会把 CST 00:00–08:00 的邮件算到前一天）。用例 `TestRuleDateConditionUsesConfiguredRuleTimezone`（UTC 12-01T20:30Z 命中 `on 2026-12-02`，并把 `time.Local` 改成别的时区验证不被影响）。
- LQ-059 审查报告里没有该节（正则匹配不到标题），无可修内容。
- 验证：见下「门禁」。

## 待决裁 / 跳过（13 条，按报告编号）

产品口径或工程量原因没有动，逐条给出建议，等确认后再做：

- LQ-007 星标视图不含外部导入件的星标（低）。**建议**：`/mail/starred` 补 `EXISTS(external_imap_messages … is_starred=1)` 并入计数；口径上要不要让「星标」跨外部账号统一，得你定。
- LQ-019 远端文件夹改名/删除后旧镜像与映射不收敛（中）。**建议**：每轮 LIST 后与 `external_imap_folder_states` 对账，用 UIDVALIDITY 相同 + Message-ID 高度重叠识别改名，消失的标 orphan 并停止对旧名做远端操作。工程量最大的一条，建议单独立项。
- LQ-030 共享续期「保持当前」把过期变永久、恢复已撤销的过期共享返回假成功（中低）。**建议**：不提交有效期=保持原值（含已过去），`expiresInDays:0` 才表示永久；恢复时 `expires_at` 已过直接 400 让用户重选。属于语义变更，要你确认前端交互。
- LQ-032 已存密钥无法清除（低）。**建议**：加 `clearSecrets:["smtpPassword", …]` 或 `DELETE /api/admin/settings/secrets/{name}`，前端「已设置」旁给清除按钮。「留空=不变」不能改成「留空=清空」，需要为 5 个 secret 各测「不变/覆盖/清除」15 条路径，所以没有直接改。
- LQ-035 极老库 messages 重建迁移丢列/重编 UID（中低）。**建议**：重建时按 `PRAGMA table_info` 生成列清单显式复制 `imap_uid/imap_modseq/draft_token/reply_to/auth_*/from_name`，并改用显式 schema 版本标记触发。只在极老库升级时命中，改动风险高，建议单独验证。
- LQ-050 Telegram 设置保存不验当前密码（中低/安全）。**建议**：改 bot token 或 chat ID 时要求 `currentPassword`（可选 TOTP），复用 `beginReauth`/`recordReauthFailure` 限速；测试发送不必二次认证。要不要给普通用户加这道坎，得你定。
- LQ-057 跨文件夹去重把邮件留在「先处理」的文件夹（中高）。**建议**：命中去重且当前是 INBOX 时把本地行改到 INBOX 镜像并补跑一次 `applyInboundControls`；更彻底的做法是外部视图按映射过滤而不是 `messages.folder_id`。会动到同步与去重的核心路径，建议单独立项。
- LQ-066 无 Trash 角色的账号删除只动本地（低）。**建议**：目标解析失败时明确提示「该账号没有回收站，只能在服务器客户端删除」并拒绝；或允许但标「仅本地」并写审计。
- LQ-070 「清空回收站」对落在系统 Trash 的外部导入件只删本地（低）。**建议**：改走按账号+远端文件夹分组的 `externalIMAPDeleteManyOnServer`，成功后再删本地行；上下文语义上要不要真的删远端，需要你定。
- LQ-073 黑名单依赖 Spam 镜像，缺 Spam 角色时静默失效（低）。**建议**：目标解析失败写 Warn + 界面上明确提示「该账号没有垃圾邮件文件夹，仅在本地标记」；可与 LQ-057 一起做。
- LQ-075 DMARC `rua` 指向不存在的 `postmaster@`（低）。**建议**：建域名时可选创建 `postmaster@`（保留前缀放行系统创建），或 DNS 面板改成从现有邮箱下拉选，没有可用邮箱时给警告。
- LQ-076 SPF/DMARC 检测只验「记录存在且唯一」，不验是否授权本机（低）。**建议**：SPF 解析机制列表确认 `mx`/`a`/`ip4`/`include` 覆盖 `PublicHostname`，`-all` 且无授权直接判失败；DMARC `p=none` 只给警告不全绿。会让现有「全绿」结果变严格，属诊断口径变更。
- LQ-077 联系人没有写信/自动补全入口（低）。**建议**：写信收件人输入框接 `GET /api/me/contacts` 做本地联想；不做就先把标签标成「预留」，别让用户以为能用。

## 2026-12-04 本轮门禁修正（LQ-038/LQ-062/LQ-067/LQ-039/LQ-071）

全量门禁第一次跑出 10 个失败，逐类处理：

- LQ-038 两处新写的 SQL 转义层数写错：`open_api_handlers.go:654` 少了左引号，`admin_handlers.go:1193` 直接写了 4 个反斜杠（运行时 2 个）。SQLite 的 `ESCAPE` 只接受单字符，两处都会 500；统一改成 Go 双引号字符串里 `ESCAPE '\\'`（运行时 `ESCAPE '\'`）。反引号原始字符串里本来就是一个反斜杠，未动。
- LQ-062 改了删除语义：`TestMailRuleAutomaticForwardQueuesOnceAndKeepsInboxCopy` 现在先断言删除被引用的转发地址返回 409，再删规则、再删地址，原「删除后不再转发」的断言保留。
- LQ-067 拆了错误码：`TestBackupRestoreWorkspaceRejectsLiveOverlapAndRetainedDataLimit` 的期望从 `errBackupLimit` 改为 `errBackupRestoreWorkspaceLimit`。
- LQ-039 换了存储位置：`TestReplyToBackfillStartupRetriesAndPreservesRows` 不再读 `system_settings` 里的 `replyToHeaderChecked:<id>`，改读 `messages.reply_to_checked_path`（失败/不安全样本该列为空，成功读到无 Reply-To 的样本值为 raw_path）。
- LQ-071 去掉显示名回退：`TestResolveSenderLogoSlug` 的 `aliyun.com` 现在是免费邮箱（返回空）、`example.com` + "Microsoft Account Team" 不再借显示名出 Microsoft 徽标（返回空）。

- 复跑门禁：`go vet ./...` + 全量 `go test -parallel 2 ./...` 12 包全绿；`pnpm run check`（shadcn/eslint/prettier/tsc + vite build）通过。未部署。

## 2026-12-04 LQ-035 改为删除老库适配代码

产品尚未上架，不存在从极老 schema 升级上来的实例，因此不走「修好重建迁移」而是直接删掉这段兼容代码：

- 删除 `apps/api/internal/app/app.go` 的 `migrateMessagesForUnregistered`（原 1952–2064 行，113 行）：它检测「缺 `recipient_addr` 或 `mailbox_id`/`folder_id` 不可空」就重建 `messages` 表，重建时按固定列集 `INSERT ... SELECT`，`recipient_addr`/`from_name`/`thread_id` 写死为空，之后 `backfillFolderIMAPUIDs` 还会给 `imap_uid=0` 的行重新编号。
- 同时删掉 `migrate` 启动流程里的调用点。当前 schema（`app.go:577` 起的建表语句）本身就带 `recipient_addr`，新库与近期升级的库都不受影响。
- 门禁复跑：`go vet ./...` + 全量 `go test -parallel 2 ./...` 12 包全绿（internal/app 244s）。未部署。
- 其余「补列」类迁移（`ensureTableColumn`、`migrateDraftTokens`、`migrateMessageThreadingHeaders` 等）保留：它们对我们自己开发库仍可能命中，且是幂等 no-op，删掉只有风险没有收益。

## 2026-12-04 待决裁项直接开工（第一批 4 条）

用户口径：「别一条条给我选项」。除 LQ-019（动同步核心）外，其余按文档推荐项直接做。

- **LQ-066** 无回收站账号的删除改为拒绝。新增 `externalIMAPRemoteTrashState(ctx, accountID) (hasTrash, known bool)`（`external_imap_remote_ops.go:99` 附近）：有文件夹快照且无 Trash 角色时才拒绝，快照缺失（同步没跑过）仍沿用原来的本地删除，避免误伤。单封 `applyMessageDeleteOne` 与批量路径（`mail_bulk_handlers.go:321`、`:539`）都接上，文案常量 `externalIMAPNoTrashMessage`。
- **LQ-070** 清空回收站的确认框加说明：「外部导入的邮件只删除本地副本，原邮箱中的邮件不会被删除」。`profile.tsx` 的 `confirmCleanup` 增加可选 `note` 参数拼进 description。
- **LQ-073** `moveBlockedMessageToSpam` 在 `externalIMAPMoveTargetForMessage` 解析失败时写 `Warn`（账号没有 Spam 角色、只能本地标记），不再静默。
- **LQ-075** DMARC `rua` 不再固定 `postmaster@`：新增 `dmarcReportAddress`，优先取该域名下 `local_part='postmaster'` 的活跃邮箱，否则取最早创建的一个，都没有才回退 `postmaster@`。
- 门禁：`go vet` + 全量 `go test -parallel 2` 12 包全绿（internal/app 274s）；`pnpm run check` 通过（prettier 顺带格式化了 `admin.tsx`/`mail.tsx`/`profile.tsx`）。未部署。

## 2026-12-04 待决裁项第二批：LQ-007/030/032/050/057/076/077

用户口径不变：项目初级阶段，不留旧版兼容，能做彻底就不做折中。

- **LQ-007** 星标跨来源统一。外部导入件原来不进星标视图、不计星标数，星标动作也不回写远端。
  - `external_imap_messages` 增 `is_starred`（`schema_postgres.go:520` 建表 + `migrateExternalIMAP` 补列），导入时由 FETCH FLAGS 的 `\Flagged` 写入（`insertExternalIMAPMessageOnce` 的 INSERT 扩成九列）。
  - `/mail/starred` 不再 `AND NOT EXISTS(external_imap_messages …)`；`loadMailboxTotals` 的星标数改成条件聚合含外部件，总数/未读/占用仍只算本地邮件，避免同一封被镜像重复计数。
  - 新增 `POST /mail/external-accounts/{id}/messages/{remoteId}/star`（`handleExternalIMAPStar`）：local 存储模式按本地邮件 ID 走 `applyMessageStar` 再推远端，remote 直连模式直接 STORE。
  - 远端推送 `externalIMAPSyncStarStateOnServer`/`reconcileExternalIMAPStarState`（`external_imap_remote_ops.go`），每轮同步按 `em.is_starred` 与远端 flagged 集合对账；不受 `sync_read_state` 开关限制——星标是用户显式动作，与移动/删除同级。
  - 前端 `mail.tsx` 新增 `starExternal` + `toggleStar`，外部视图的星标按钮不再禁用；`api.ts` 加 `externalStar`。
- **LQ-030** 共享续期不再把过期变永久。`handleUpdateMailboxShare` 在没有新有效期、且原共享已过期时直接 400（「该共享已过期，请选择新的有效期后再保存」）；`expiresInDays=0` 才是永久。前端 `profile.tsx` 对过期/已撤销/已退出的共享默认选「7 天」并提示；「保持当前」只对仍有效的共享出现。新增 `mailbox_share_renewal_test.go`。
- **LQ-032** 已存密钥可清除。`systemSettingsUpdate` 加 `clearSecrets: []string`，`applySettingSecretClears` 支持 smtpPassword / turnstileSecretKey / linuxDoClientSecret / externalImapSecretKey / externalImapGmailClientSecret / externalImapOutlookClientSecret；未知字段 400。清后有守卫：Turnstile 或 Linux.do 已启用、中继用户名已设置时不许清。前端 `admin.tsx` 新增 `SecretField`（「清除」按钮 → 虚线框 + 撤销），保存时提交 `clearSecrets`。新增 `settings_secret_clear_test.go`。
- **LQ-050** Telegram 设置改目标要验密码。`handleSaveTelegramSettings` 在「换 bot token / 换 chat ID / 由停用改为启用」时要求 `currentPassword`，走 `requireAdminReauth`（自带失败限速）；停用保持免密，方便发现被篡改时立刻掐断。前端 `telegram-settings-card.tsx` 在需要时渲染「当前密码」并禁用保存。新增 `telegram_reauth_test.go`。
- **LQ-057** 跨文件夹去重会把信永久留在「先处理」的文件夹。原因是收件箱视图与侧栏计数按 `messages.folder_id` 取，而 Gmail 的「所有邮件」通常先同步。现在 `insertExternalIMAPMessageOnce` 返回 `(id, reused, err)`：复用了别的文件夹的副本、且当前是 INBOX 时，把本地行 `moveMessageMaildir` 挪进收件箱镜像并补跑 `applyInboundControls`（入站规则与 Telegram 通知不再漏）；「所有邮件」视图按映射取，照旧可见。新增 `TestExternalIMAPInboxArrivalMovesReusedCopyIntoInboxMirror`。
- **LQ-076** SPF/DMARC 检测验授权而不是验存在。`checkDNS` 先解析 `PublicHostname` 的地址，再交给 `spfCheckStatus`：`spfAuthorizes` 展开 `all`/`include:`/`ip4`/`ip6`/`a`/`mx`/`redirect=`（include 链最多 10 次查询，防循环），`-all` 且不含本机地址判失败；`ptr`/`exists`/`exp` 等无法静态求值的机制单独给「请人工核对」。`dmarcCheckStatus` 把 `p=none` 判为未通过（只收报告不拦截）。前端 `diagnostic-messages.ts` 的兜底改成透传后端文案，否则新提示会被吞成「检测通过/未通过」。新增 `dns_check_test.go`。
- **LQ-077** 联系人接进写信。写信的收件人/抄送/密送换成 `RecipientInput`（`components/recipient-input.tsx`）：按联系人姓名或地址过滤，只匹配并替换「正在输入的这一段」，回车/点击选中后写成 `姓名 <地址>`，输入法组合期间的 Enter 不抢。联系人查询 `enabled: open`、`retry: false`（无联系人权限的账号 403 不该刷屏）。后端 `handleCreateContact` 的校验从 `strings.Contains(email, "@")` 换成 `validRecipientAddress`。
- 门禁：`gofmt -l .` 无输出 + `go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` 12 包全绿（internal/app 约 285s）；`pnpm run check` 全绿（shadcn/eslint/prettier/tsc -b + vite build ✓ 664ms）。
- 门禁期间修的三处用例问题（都是新契约带来的期望变化，不是产品代码 bug）：
  - `TestExternalIMAPAllMailFolderDeduplicatesAcrossFolders`：LQ-057 把 `insertExternalIMAPMessageOnce` 改成 `(id, reused, err)`，跨文件夹命中不再插入，断言要改成「复用同一 id 且 `reused=true`」。
  - `TestSettingsSecretClearPaths`：断言写反了——被守卫拒绝的清除操作之后密钥必须仍然是原值。
  - `TestMailboxShareRenewalRequiresNewExpiry`：过期后调用「保持原有效期」的更新仍期待 200，实际按 LQ-030 必须 400；续期只能显式带 `expiresInDays`。另外 7 天有效期正好落在 `mailboxShareStatus` 的 7 天窗口内，状态是 `expiring` 不是 `active`，断言不该等 `active`。
  - 顺带把该用例的 `update` 闭包改成先收 `json.RawMessage` 再解：非 200 时能把后端错误文案打进失败信息，否则只看到一个状态码。

## 2026-12-04 LQ-019 远端文件夹改名/删除对账

同步以前只按 `remote_folder` 名字找 `external_imap_folder_states`，于是远端改名后旧状态行永远留着、旧镜像文件夹冻结不动、新名字又被当成新文件夹建一个空镜像；远端删除后状态行与映射都还在，之后对这封邮件做移动/删除/标已读一律打向一个已不存在的文件夹，每次都失败且没有自愈路径。

- 新增 `apps/api/internal/app/external_imap_folder_reconcile.go`：`reconcileExternalIMAPFolders(ctx, account, folders)`，在 `syncExternalIMAPAccount` 与 `syncExternalIMAPAccountFolder` 的 `ListFolders` 之后调用（后者顺带补了缺失的 `saveExternalIMAPFolderSnapshot`）。
- **改名识别**按 UIDVALIDITY：它由服务器在文件夹创建时随机生成、改名保持不变。只在「一个消失的名字 + 一个没有状态行的新名字共享同一个非零 UIDVALIDITY」时才判定改名；同一 UIDVALIDITY 有多个候选则视为不确定，按删除处理。
- 改名 `renameExternalIMAPFolderState`：事务内把状态行、映射（`external_imap_messages.remote_folder`）、`external_imap_pending_fetches`、`external_imap_deleted_messages`、`external_imap_hidden_folders` 全部挪到新名字；映射跟着挪是安全的，UIDVALIDITY 未变意味着 UID 仍指向同一封信，不用重下一遍邮件。目标名上残留的重复映射（改名被识别之前已按新名字导过几封）先按 `(uid_validity,uid)` 清掉，避免撞主键；新名字那个空镜像文件夹若已无邮件则删除，否则 `folders` 的 `UNIQUE(mailbox_id,name)` 会让旧镜像改不了名。本地文件夹 id 不变，下一轮 `syncExternalIMAPFolder` 按新名字就地改名。
- 删除 `detachExternalIMAPFolder`：清状态行、映射、待重试、墓碑、隐藏标记，本地邮件与本地文件夹保留（用户数据），文件夹名加后缀「（远端已删除）」并处理重名。断开关联后这些邮件在本地当普通邮件用，不再对已消失的远端名字发命令。
- **空 LIST 不动作**：`len(folders)==0` 直接返回，服务器偶发返回空时不能把几千封邮件的映射一起清掉。
- 新增 `apps/api/internal/app/external_imap_folder_reconcile_test.go`：改名跟随（状态行新名字 + 本地文件夹不变 + 映射指向新名字）、删除断开（状态/映射清零、本地邮件保留、文件夹加后缀）、空列表不动。
- 门禁：与第二批同一次全量复跑（`go vet ./...` + 12 包全绿，internal/app 约 285s）。注意该文件的 `time` 导入漏过两次，漏了是 `[build failed]` 而不是用例失败，grep 门禁输出时要用 `lq-vet.sh` 才看得到 `undefined: time`。
- 未验证：没有真实账号做过「远端改名/删除」实验，全部由本地假 LIST 结果覆盖。

## 2026-12-04 上线 .238 与 ESEARCH 零命中热修（.239）

**部署**：`ghcr.io/al-xjh/lanqin-email:v1.3.0-lanqin.238`（源码 `03a91eb`，digest `sha256:52fc8150cafb3f6a74a19e3a5dcc4b66b537ffb296a33f8c9f948edc5a9c617e`）已上生产，容器 healthy，`/readyz` 四项 ready，webmail 200，25/80/443/465/587/993/995 全监听；DB 前后 `messages=279 users=2 mailboxes=3 folders=47 external_imap_messages=131` 一致；回滚点 `.env.bak-before-238` + `/data/lanqin.db.before-238`（600）。上线前用生产库副本在 Bero 起一次性容器验证过迁移（readyz 200、schema ready、`external_imap_messages.is_starred` 与 `messages.reply_to_checked_path` 补列成功）。启动标记 `styleSheetMessageBodiesRebuilt=v1:279` / `htmlOnlyMessageSnippetsRebuilt=v1:279` 正常写入，说明 LQ-037 的一次性全表修复被正确跳过。

**上线后发现（本轮回归）**：Gmail 账号每个文件夹每轮同步刷 `failed to reconcile external imap star state … error="external imap flagged search returned non-static uid set"`。

- 根因：`uidSearchAllOptions()` 对支持 ESEARCH 的服务端带 `ReturnAll`，零命中时服务端只回 `* ESEARCH (TAG "…") UID`，不带 `ALL` 数据项；`imapclient/search.go` 在这种情况下直接返回、`SearchData.All` 保持 nil。`FetchFlaggedUIDs` / `FetchUnseenUIDs` 把 nil 当成「非静态 UID 集合」报错——实际是空集合。Gmail 上没有星标的文件夹必然命中。
- 修法：新增 `staticSearchUIDSet(data *imap.SearchData, kind string) (imap.UIDSet, error)`（`external_imap.go`，`boundedSearchUIDs` 上方）：`data.All == nil` 返回空集合，非 nil 但非静态 UID 集合才报错。两个取集合的函数都改用它，错误信息改成 `fmt.Errorf` 带 kind。
- 回归：`apps/api/internal/app/external_imap_search_test.go` 锁四种输入（nil data / 空 ESEARCH / 静态 UID 集合 / SEARCHRES 与 SeqSet 拒绝）。
- 顺带说明：`FetchUnseenUIDs` 同一 bug 自 `e8f0d98` 就存在（已读回写在「整文件夹全已读」时静默失败），这次一并修掉。
- 门禁：`go vet ./internal/app/` 无输出；全量 `go vet ./...` + `go test -parallel 2 ./... -count=1` 12 包全绿（internal/app 266.874s）。前端未改动，未跑 web gate。

**热修上线**：`v1.3.0-lanqin.239`（源码 `ec58f97`，digest `sha256:fda6f5b24cf5e48016d653b565ef84f070d5cd442766dbb50acd87e52925af3a`）已在生产运行，容器 healthy，`/readyz` 四项 ready，webmail 200。回滚点 `.env.bak-before-239` + `data/lanqin.db.before-239`（`sqlite3 .backup` 生成，49,356,800 B）。上线后 `messages=280 users=2 mailboxes=3 folders=47 external_imap_messages=131`，与上线前一致（+1 是期间新到的信）。

部署后第一轮同步（09:59Z）三个外部账号全部 `ok`，`docker logs` 中 `non-static uid set` 计数为 0，近 5 分钟无 `level=warn`/`level=error`。修复前 Gmail 账号（`ximap_dOj_BW5APdouiq1PWWwZNA`）每轮每文件夹都会刷该 WARN。

## 2026-12-04 Telegram 推送排版改版（B 方案）

用户要求推送排版带格式。方案：主题做标题、第二行「发件人 · 收信时间」、正文放进 `<blockquote>` 引用块，仍是 HTML parse_mode 单条消息（不拆条、不改 200 字预算）。

- `apps/api/internal/app/telegram_notifications.go`：
  - payload 增 `SentAt`（收信时间 RFC3339Nano），`enqueueTelegramNotification` 填充。
  - `telegramHeaderLines(from, subject, receivedAt)`：第一行主题（超 80 rune 截断，空则「(无主题)」），第二行发件人（60 rune）+ ` · ` + `telegramReceivedStamp`。
  - `telegramReceivedStamp`：当天「今天 15:04」，跨天「01-02 15:04」，时区取 `ruleDateLocation()`（`LANQIN_RULE_TIMEZONE`，镜像默认 `Asia/Shanghai`）。
  - `telegramHeaderHTML` 负责 HTML 转义；`telegramMessagePartsAt(from, subject, body, receivedAt, budget)` 把正文包进 `<blockquote>…</blockquote>`，截断提示 `telegramTruncatedHint` 落在引用块外、单独一行。
  - 预算口径不变：`available = budget - headerLen - 5`，按可见字符计（blockquote 标签不占额度），截断后总可见长度仍 ≤ 200。`telegramMessageParts` 保留为 `receivedAt=""` 的薄封装。
- `apps/api/internal/app/telegram_translate.go`：译文重拼 parts 时改用 `telegramMessagePartsAt(..., payload.SentAt, ...)`，译文消息头同样带时间。
- 测试：`telegram_body_test.go`、`telegram_notifications_test.go`、`telegram_translate_test.go` 共 6 处消息头断言改为「主题在前、发件人在后」；走 DB `received_at` 的投递级用例第二行会带时间戳，用前缀断言避免把钟点写死。
- 门禁：`gofmt -l .` 无输出；`go vet ./...` + `go test -parallel 2 ./... -count=1` 12 包全绿（internal/app 325.970s）。前端未改动，未跑 web gate。
- 未验证：没有真实 Telegram 客户端截图核对；结构与用户此前在私聊选定的 B 版预览一致。

## 2026-12-04 上线 .240（推送排版 + 移除上移/下移）

- 镜像 `ghcr.io/al-xjh/lanqin-email:v1.3.0-lanqin.240`（源码 `9a0cba1`，digest `sha256:7fc0d695cf6eed7617b453519ddc34b3140de48db33abbfbfebf82650866e3e6`，size 856），来源 `ui/dense` HEAD。
- 回滚点：`.env.bak-before-240` + `data/lanqin.db.before-240`（容器内 `sqlite3 .backup`，49,356,800 B）。
- 结果：容器第 5 次轮询 healthy；`/readyz` 200 四项 ready；web 200；`messages=280 users=2 mailboxes=3 folders=47 external_imap_messages=131` 前后一致；近 5 分钟无 `level=error`/`panic`。
- 前端确认（`c2dd3ba` 已进包）：镜像内 `assets/*.js` 中「下移」计数为 0；`mail-*.js` 里搜到的「上移」实际是「标签会从所有邮件上移除」这句文案的子串，不是菜单项。
- 推送排版实测：服务器 `smtplib` 发一封自测信到 `xjh@alxjh.cn`（主题「推送排版自测 · 新版消息头」，正文含验证码 864213），25 秒后 outbox 最新行 `tgn_o1BV0diJaHTXO-kdydVpVA` 已 `delivered_at=2026-12-04T10:53:21Z`、`last_error` 空，`payload_json.text` 为 `<b>推送排版自测 · 新版消息头</b>\nxjh · 今天 18:53\n\n<blockquote>…</blockquote>`，`code=864213` 已供「复制验证码」按钮；时区按 `Asia/Shanghai` 折算正确。
- 外部同步：部署后一轮 `external_imap_sync_runs` 两个账号 `ok`；QQ 账号 `ximap_ZMkoDdqXPC6tBC-UBUh2wg` 仍间歇 `oauth xoauth2 authenticate failed: imap: NO User is authenticated but not connected.`（服务商侧，.239 之前就有，下一轮自恢复）。
- 启动日志里的 `skipping imap-created maildir folder with a reserved or unusable name`（Archive/Drafts/Sent/Spam/Trash）是 maildir 扫描的正常跳过，不是回归。

## 2026-12-04 TG 推送最终版式 + 翻译开关/引擎 + 外部邮件深链修复

用户口径（m03311）：推送版式定为

```
新邮件 · 您的账户登录验证码
发件人 · GitHub
正文：
我们检测到来自新设备的登录尝试。……
…
12/04 · 17:41
```

截断只留一个「…」，不再写「…（已截断，完整内容请点「打开邮件」）」。Linux.do 的通知邮件换成 `Linux.do · <主题>` / `回复人 · <昵称>`，并把 Discourse 模板自带的「---／访问话题…回复此电子邮件／要退订」尾巴去掉，按钮文案改「点击查看」、跳话题链接。

- `apps/api/internal/app/telegram_notifications.go`：
  - `telegramTruncatedHint` 改为 `"…"`。
  - payload 增 `Source`、`TopicURL`；`telegramHeaderLabels(source)` 决定「新邮件/发件人」或「Linux.do/回复人」；`telegramHeaderLines(source, from, subject)` 只出两行（时间移出消息头）。
  - `telegramReceivedStamp` 固定绝对时间 `"01/02 · 15:04"`（`ruleDateLocation()`），不再有「今天」这种跨天就错的相对说法。
  - `telegramFooterHTML(receivedAt)` → `<i>12/04 · 17:41</i>`；`telegramMessageContent` / `telegramMessagePartsFor` 统一拼装：头 + 空行 + `<blockquote>正文：\n…</blockquote>` +（截断时）`\n…` + 空行时间。
  - `telegramIsLinuxDoNotification`（按 `@linux.do` 后缀）、`telegramLinuxDoTopic`（正则取 `/t/topic/<id>(/<post>)?`）、`stripLinuxDoFooter`。
  - `enqueueTelegramNotification` 查 `external_imap_messages` 得 `account_id`，走新的 `telegramMessageURLFor(mailboxID, messageID, externalAccountID)` 在深链上加 `externalAccountId`；Linux.do 通知的按钮 URL 换成话题地址。
- `apps/api/internal/app/telegram_translate.go`：入口两道开关 `MailTranslateEnabled && TelegramTranslateEnabled`，关了不翻；重拼 parts 改用 `telegramMessagePartsFor`（带 source/时间）。
- 翻译引擎可配：`config.go` 增 `TelegramTranslateEnabled`、`TranslateProvider`（`builtin`/`ai`）、`TranslateAIBaseURL/Key/Model/Prompt`；新文件 `translate_ai.go` 走 OpenAI 兼容 `/chat/completions`（批量 8 条 / 3000 字 / 30s 超时，只输出等长 JSON 数组），AI 未配全或调用失败自动退回内置免费接口；`mail_translate.go` 的 `translateTexts` 按 provider 分派，缓存键带 provider。
- 设置页接线：`settings_handlers.go` 的 `SystemSettings`/`systemSettingsUpdate`/snapshot/persist/seal 全加这七项，`translateAiKey` 进 `settingSecretClearers`；provider=ai 但缺 key 或 model 直接 400。
- 前端：`apps/web/src/pages/admin.tsx`「邮件」页新增「启用邮件翻译」开关 + 「Telegram 推送自动翻译」+ 「翻译引擎」选择 + AI 基址/Key/模型/提示词；`api-types.ts` 同步字段。

### 外部邮箱邮件推送链接打不开（用户报的 bug）

现象：`https://mail.alxjh.cn/?mailboxId=…&messageId=mail_LPzyWXNsLzz_hCErzVZQsw` 打开提示「请求的内容不存在或无权访问」。

- 根因：该件是 external IMAP 导入件（`messages.folder_id` 指向「外部 · QQ邮箱 · 收件箱」）。网页端深链一律 `mailView="folder"`，详情走 `api.message(id)`，后端 `loadMessageForReadRequest` 用 `messageIsExternalImport` 判定后返回 404；external 视图的详情接口是 `/mail/external-accounts/{accountId}/messages/{localMessageId}`，链接里没带 accountId。
- 后端：`telegramMessageURLFor` 补 `externalAccountId` 参数（深链多一个 `externalAccountId=…`）。
- 前端 `apps/web/src/pages/mail.tsx`：深链 effect 解析 `externalAccountId`，有值时 `pendingOpenIdRef.current = messageId` + `setSelectedExternalAccountId` + `setMailView("external")`（切视图会清 selectedId，用 pending 带过去），URL 清理时一并 delete 该参数。

### 门禁

- `gofmt -l .` 无输出；`go vet ./...` + `go test -parallel 2 ./... -count=1` **12 包全绿**（internal/app 275.849s，`API_EXIT=0`）。
- `pnpm run check` 全绿（shadcn/eslint/prettier/tsc -b/vite build ✓ 825ms，`WEB_EXIT=0`）。
- 用例修正（都是新契约带来的期望差，产品代码无问题）：翻译用例的 `&App{}` 是零值 Config，两道开关默认 false，需显式 `updateConfig` 打开；`telegramReceivedStamp` 断言补 `·`；消息头与 `<blockquote>` 之间多了一个空行，断言改成 `lines[2]==""`、`lines[3]=="<blockquote>正文："`；截断时「…」在 `</blockquote>` 之后（且无 footer 时是串尾），断言从 `Contains("\n…\n")` 改成 `HasSuffix("\n…")`。

**未验证**：没有真实 Telegram 客户端截图核对新按钮文案与话题跳转；Linux.do 推送用的是本地样例邮件正文，未等真实新邮件触发。

## 2026-12-04 TG 推送：取消 Linux.do 特殊版式

用户要求取消上一节里给 Linux.do 通知邮件做的整套特殊处理，所有邮件统一走普通版式。

删掉的东西：

- `telegramLinuxDoTopicPattern`（话题链接正则）。
- payload 的 `Source`、`TopicURL` 字段——旧 outbox 行里的这两个键读出来会被忽略，不需要迁移。
- `telegramIsLinuxDoNotification`、`telegramLinuxDoTopic`、`stripLinuxDoFooter` 三个函数（`apps/api/internal/app/telegram_notifications.go`）。
- `telegramSourceMail` / `telegramSourceLinuxDo` 常量与 `telegramHeaderLabels`；`telegramHeaderLines` 签名收成 `(from, subject)`，固定写「新邮件 · 主题」「发件人 · 昵称」。
- `telegramHeaderHTML(from, subject)`、`telegramMessageContent` 去掉 `Source` 字段；`telegram_translate.go` 重拼 parts 时不再传 source。
- `telegramReplyMarkup` 按钮固定「打开邮件」，「点击查看」分支删除。
- `enqueueTelegramNotification` 不再取话题链接、不再剥 Discourse 尾巴、按钮 URL 不再换成话题地址；正文里 Discourse 自带的「---／访问话题…／要退订」会原样出现在推送里。

用例：`TestTelegramLinuxDoNotificationLayout` 换成 `TestTelegramHeaderIgnoresSenderDomain`（`noreply@linux.do` 的信也必须走「新邮件 / 发件人」，正文不删、无收信时间时不出时间行）。

顺带修掉上一轮遗留的 gofmt 问题：`config.go`、`telegram_notifications.go`、`translate_ai.go` 三处未格式化（上一轮提交前漏跑 `gofmt -w`）。

### 门禁

- `gofmt -l .` 无输出；`go vet ./...` + `go test -parallel 2 ./... -count=1` 12 包全绿（internal/app 277.183s，`API_EXIT=0`）。
- 前端未改动，未跑 web gate。

## 2026-12-04 上线 .241

镜像 `ghcr.io/al-xjh/lanqin-email:v1.3.0-lanqin.241`（源码 `b39af45`，digest `sha256:10c5e9102510fd69d70b92acf55e1414aa0b370135a827fa5b0d736c6ca3a50c`，size 856）。带的内容：外部邮件推送深链补 `externalAccountId`、翻译总开关与可配引擎（内置 / AI）、取消 Linux.do 特殊版式。

- 回滚点：`.env.bak-before-241`、`data/lanqin.db.before-241`（容器内 `sqlite3 /data/lanqin.db ".backup …"`，49,356,800 B）。
- 部署：`sed` 改 `LANQIN_IMAGE` → `compose pull` → `up -d`，第 5 次健康轮询 `healthy`；`/readyz` 200（database/schema/storage/workers 全 ready）；web 200。
- 计数前后一致：`messages=282 users=2 mailboxes=3 folders=47 external_imap_messages=132`。
- 日志：近 5 分钟无 `level=error|panic|fatal`（过滤 x509/SSL/shared cipher 噪声后为空）；`non-static uid set` 计数 0。
- 前端资产：`admin-*.js` 含「翻译引擎」，`mail-*.js` 含 `externalAccountId`，确认新前端已生效。

### 端到端验证（Linux.do 特殊版式确实没了）

给 `xjh@alxjh.cn` 发一封 `From: Linux.do <noreply@linux.do>` 的 SMTP 自测信（正文照抄真实的 Discourse 尾巴）。outbox 最新行 `delivered_at=2026-12-04T13:28:40Z`、`last_error` 空，`payload_json.text`：

```
<b>新邮件 · 取消特殊头自测 · linuxdo 域</b>
发件人 · Linux.do

<blockquote>正文：
vipdon 回复了你的话题

看看这个 vps

---

[访问话题](https://linux.do/t/topic/3298994/26)或者回复此电子邮件以进行回复。

要退订这些电子邮件，请[点击此处](https://linux.do/email/uns</blockquote>
…
<i>12/04 · 21:28</i>
```

即：消息头回到「新邮件 / 发件人」，Discourse 尾巴原样进正文（超出 200 字被截断、只留 `…`），按钮是站内「打开邮件」深链。注意 `.240` 及更早入队的旧行仍是老格式（头部带「今天 HH:MM」），那是历史 payload，worker 不重排。

## 2026-12-04 Telegram 推送版式再调整（加粗标签、时间上移、省略号进引用块）

用户要求三点：①「新邮件」「发件人」两个标签加粗，主题与昵称不加粗；②收信时间挪到发件人下面（原来是消息末尾）；③截断的 `…` 放进引用块内。

改后版式：

```
<b>新邮件</b> · 主题
<b>发件人</b> · 昵称
<i>12/04 · 17:41</i>

<blockquote>正文：
（正文）
…</blockquote>
```

实现（`apps/api/internal/app/telegram_notifications.go`）：
- `telegramHeaderHTML(from, subject)` 不再复用 `telegramHeaderLines`（该函数已删），直接拼 `<b>新邮件</b> · 主题` / `<b>发件人</b> · 昵称，主题仍截 80 rune、昵称 60 rune。
- `telegramMessagePartsFor`：时间拼进 `head`（发件人下一行），`…` 由「引用块外」改为「引用块内最后一行」，`</blockquote>` 收尾；预算开销从 5 改为 4（只剩一个空行 + 正文标签 + `…` 换行）。
- 空正文时直接返回 `head`（含时间行）。

用例全部跟随新契约更新（都是断言问题，非产品 bug）：`telegram_body_test.go`（短邮件/顺序/预算/超长/域无关共 5 处）、`telegram_notifications_test.go`（超长断言改成 `HasSuffix("</blockquote>")` + Contains `\n…</blockquote>`；顺序与带时间前缀 2 处）、`telegram_translate_test.go`（2 处）。

门禁：`gofmt -l .` 无输出；`go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` 12 包全绿，internal/app 244.708s，`API_EXIT=0`。前端未改动。

样例输出（探针实跑，可见 96 / 198 字）：

```
<b>新邮件</b> · 您的账户登录验证码
<b>发件人</b> · GitHub
<i>12/04 · 09:41</i>

<blockquote>正文：
XJH，你好：
你的账户正在申请登录，验证码：857149。
如果并非你本人操作，请忽略此邮件。</blockquote>
```

未验证：未截图核对 Telegram 客户端渲染（`<i>` 在引用块外是否真显斜体）。

## 2026-12-04 数据统计页：被自动收入垃圾邮件的次数

需求：数据统计页（个人设置 → 数据统计 → 「使用情况」卡片）增加「垃圾拦截」计数。

实现：
- 新表 `spam_interceptions(id,user_id,mailbox_id,message_id,from_addr,reason,created_at)` + 两个索引（`app.go` 建表列表，`(mailbox_id,created_at)` 与 `(user_id,created_at)`）。用明细表而不是计数器：邮件清空/删除后次数仍然留得住，也方便以后按原因拆。
- `personal_handlers.go`：`moveBlockedMessageToSpam` 改成在 `moveMessageMaildir` 成功之后调 `recordSpamInterception(ctx, messageID, mailboxID, spamReasonBlockedSender)`。没有垃圾文件夹（外部账号远端无 Spam 角色）不记——没真搬进去就不算拦下。
- `MailStats` 新增 `AutoSpamCount int64`（`json:"autoSpamCount"`）；`handleMailStats` 在配额之后按 `mailboxId` 或 user 汇总查 `COUNT(1)`，失败 500。
- 前端 `api-types.ts` 补字段；`profile.tsx` 的 `StatsSummary` 卡片加「垃圾拦截」，容器 `lg:grid-cols-5` → `lg:grid-cols-6`。
- 用例 `spam_interception_test.go`：黑名单导入件搬进镜像垃圾箱后表里有行（reason=`blocked_sender`、from_addr 非空），单邮箱与全量视图都是 1，删掉邮件后仍是 1。

口径：目前只有「黑名单发件人」一条路径会自动把邮件搬进垃圾邮件，所以这就是全部来源。历史邮件不回溯（上线前已经在垃圾箱里的不补记）。

门禁：`gofmt -l .` 无输出；`go vet ./...` + 全量 `go test -parallel 2 ./... -count=1` 12 包全绿（internal/app 见提交记录）；`pnpm run check` 绿（vite build ✓ 648ms）。

## 2026-12-05 十项体验改造（commit 577d1b2）

- 垃圾判定：收信时 `X-Spam-Status: Yes` 记入 `spam_interceptions`（reason=`rspamd`），
  存量按 spam 角色文件夹回填一次（marker `spamVerdictBackfill`）；统计卡「垃圾拦截」改名「垃圾判定」。
- 内联图：`NewHTMLPolicy` 放行 `data:` 图片；存量含 `data:image/` 的邮件重建 body_html
  （marker `dataURIImageBodiesRebuilt`）。
- AI 翻译：密钥指纹 `translateAiKeyHint`；`translateAiThinking`（default/on/off）透传 `thinking`。
- 清理页并入数据统计；统计页删重复三格、平均邮件大小移入存储卡。
- 日系配色：统计用浅葱 #33A6B8/藍 #0D5661，成功绿统一常磐緑 #1B813E（token 化）。
- Switch 几何：h-5/w-9、16px 滑块、4px/2px 同心圆角。

门禁：go vet + go test 12 包绿（internal/app 314.5s），前端 check 绿。未部署。


## 2026-12-07 Telegram 卡片推送 + Mini App（commit b210064）

- 推送改纯文本信头卡片（主题 / ----------- / From / To / Date），正文不再进首条；
  预览/摘要/返回走 callback_query，回复推送消息即回信；outbox 记 `telegram_message_id`/`chat_id`，
  webhook 以 URL secret + `X-Telegram-Bot-Api-Secret-Token` 鉴权。
- Mini App `/tg`：全部/未读、详情、星标、回复、写信；`initData` 验签换 Cookie，只接受私聊绑定；
  保存设置/启动时 `setChatMenuButton`（`web_app` → `/tg`）。
- CSP 三处放行 `https://telegram.org`。
- 门禁：`go vet` + 全量 `go test` 12 包绿（internal/app 323.6s）；前端 `check:shadcn`/`lint`/`format`/`build` 绿。未部署。
- 上线前需在 BotFather 给机器人配置 Mini App 域名 `mail.alxjh.cn`，否则菜单按钮报 `WEBAPP_URL_INVALID`。

## 2026-12-07 Mini App 修复与推送正文卡片（commit 3bc05db）

- 推送恢复 HTML 卡片：`<b>主题</b>` / `<code>发件人</code>` / `<blockquote>正文</blockquote>` / `<code>时间</code>`；
  正文最多 12 行，超出时第 13 行只留 `…`；按钮「预览」改「展开」，展开上限 3000 rune；发送与编辑按 `parse_mode=HTML`。
- Mini App：`initData` 增加 URL hash/search 的 `tgWebAppData` 兜底；官方 SDK 自托管到 `apps/web/public/telegram-web-app.js`，
  `index.html` 改引 `/telegram-web-app.js`，CSP 三处删除 `https://telegram.org`。
- Mini App 界面改用本仓 token（后台淡蓝、4px 圆角、紧凑列表）；写信可从 `access !== "read"` 的邮箱里选发件人，
  `SendPayload` 增加 `from`，沿用 `authorizedSender` 的 `send_as_grants`/别名校验；回复带 `inReplyTo`/`references`。
- 修 eslint `preserve-caught-error`（`miniapp.tsx` 抛错加 `cause`）；更新 Telegram 卡片、翻译、通知与 initData 用例。
- 门禁：`go vet ./...` + 全量 `go test -parallel 2 ./...` 12 包绿（internal/app 375.2s）；
  前端 `check:shadcn`/`lint`/`format:check`/`build` 全绿（`✓ built in 926ms`）。
- 未部署；生产仍 `.269`。

## 2026-12-08 无用代码清理（commit dd51e90）

- A 组：删除 23 个完全无引用函数，并清掉长链接占位符机制残留（`protectLongLinks` / 三个正则 / `takeTelegramChunk` 哨兵）。
- B 组：21 个生产死函数（仅测试引用）移到各包 `zz_dead_test_helpers_test.go`；删除已禁用的 `migrateLegacyBootstrapMailbox` 及其测试。
- C 组：删除前端零引用符号（`MailboxPushRequest`、`hasMailAccess`、`languageOptions`、`setStoredLanguage`、`api.threads`）与 4 个未用 tiptap 依赖。
- D 组：去掉 85 个仅本文件使用的 `export`，并清掉随之产生的未使用本地别名/函数。
- E 组：83 个 `apps/web/scripts` 回归脚本归档到 DE-Bero `/root/archive/lanqin-web-scripts-archive-20261208.tar.gz`，仓库只留 `check-shadcn.mjs`。
- F 组：i18n 恒等层按审计报告标记为高风险，保持不动。
- 门禁：`go vet ./...` 通过；12 个 Go 包全量测试通过（`internal/app 350.494s`）；前端 `check:shadcn` / `eslint` / `prettier` / `build` 全绿。
- 变更量：154 files changed，+254 / −16,572。未部署。
