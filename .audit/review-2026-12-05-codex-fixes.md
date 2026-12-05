# codex 批量修复与复查记录（2026-12-05）

## 起点

`.audit/review-2026-12-04.md` 里第二轮审查共 829 条，已手工修 161 条、延后 1 条，
剩 667 条（中 309 / 低 358）未动。人工逐条修太慢，改用 `codex-cli 0.174.0`
（模型 `deepseek-v4.1-flash`，走 workbuddy 网关）批量复核 + 批量修复。

## 第一步：667 条逐条复核（只读）

- 干净树：`git archive 30eb49b` 解到 `/root/.hermes/cache/scratch/lq-verify-head`，
  不带工作区里的未提交改动，避免半成品污染判断。
- 按文件聚合成 96 批（每批 ≤10 条、≤3 个文件），prompt 只要求输出
  `[{"id","verdict","line","evidence","reason"}]`，verdict ∈ REAL/FALSE/UNCLEAR，
  REAL 必须摘代码原文，FALSE 必须说明误报依据，不允许提修复方案、不允许改文件。
- 结果：**REAL 344（52%）、FALSE 314（47%）、UNCLEAR 9**。
  中危 309 条里 REAL 186 / FALSE 119 / UNCLEAR 4；
  低危 358 条里 REAL 158 / FALSE 195 / UNCLEAR 5。
  FALSE 里 41 条标了 `FALSE(轻微)`（事实成立但影响可忽略），不计入误报。
- 交付：`lanqin-codex-verify-20261205.md`（667 行逐条表 + 抽检 + 按文件分布）。
- 抽检 4 条亲自核对：R2-304、R2-728、R2-619 判 REAL 成立，R2-551 判 FALSE 成立
  （侧栏顺序来自 `apps/web/src/components/protected-layout.tsx` 硬编码数组）。
- codex 报的行号有偏移（R2-728 报 168，实际 `dns_handlers.go:223`），以摘录为准。

## 第二步：批量修复

- 182 个任务批次跑完，**341 条已修、3 条明确跳过**：
  - R2-118 类：Dkim 私钥移库要同时改 `deploy/rspamd/sync-dkim.sh`，跨部署边界；
  - age 加密库只有 string 接口，个别「禁止 string 传递」类建议不适用；
  - 域集合迁移重放已在 `domain_collection.go` 里容忍，属重复报。
- 规模：208 个文件、+5644 / −2001。

## 第三步：门禁与手改

第一次 `go vet` / `go test` 红了 7 处，全是批量改动的连带损伤，逐条修：

1. `apps/api/internal/app/local_delivery.go` catch-all 投递把 `MailboxID/FolderID`
   填成了原邮箱，写库被校验拒绝 → base 清空这两个字段。
2. `apps/api/internal/app/database.go` SQLite 连接池被放开到 20 并发 →
   `database is locked`，SQLite 固定 `SetMaxOpenConns(1)/SetMaxIdleConns(1)`。
3. `apps/api/internal/app/delivery_queue_handlers.go` 分页游标越界从 400 被改成
   返回 200 空页，恢复 400。
4. `apps/web/src/pages/register.tsx` useMemo 依赖被删导致重复注册请求，还原。
5. reauth 在途计数原来挂包级全局、跨用例串味 → 挂到 `App` 上
   （`app.go` 新增 `reauthInFlightMu`/`reauthInFlight`，
   `login_rate_limit.go` 新增 `func (a *App) reauthInFlightSubjects() map[string]*reauthInFlight`）。
6. 另有三处编译修复（未用 import、类型不匹配）。

`regexp` 之外还核过几个高风险点：`router_auth.go` 的 collectionMu 收窄后
每个 handler 都自带 defer 解锁、无早退漏解锁；`imap_metadata.go` 的
`newUIDValidity` 改走 `system_settings('imap.uid_validity')` + `INSERT ... ON CONFLICT
... RETURNING` 持久化高水位；`mail_handlers.go` SSE 用
`http.NewResponseController(w).SetWriteDeadline(time.Time{})` 清写超时；
`app.go` New 里 SQLite 走 `migrate`、非 SQLite 走 `initializeExternalSchema`。

最终门禁：`gofmt -l .` 无输出、`go vet ./...` 干净、`go test -parallel 2 ./...`
12 个包全 ok；前端 `pnpm run check`（shadcn 规则 + eslint 0 warning + prettier +
tsc -b + vite build）通过。

## 第四步：三路只读复查

三个只读子代理分别审「邮寄核心 / 备份恢复 / 前端」，产出 JSON findings，逐条自己复核：

修掉的 5 处：

1. `apps/api/internal/app/threading.go` —— codex 把逐条 `QueryRow` 改成单次 IN 查询并
   按 `refs+parents` 前 32 条截断，长线程（References ≥ 32）会丢掉 In-Reply-To 和最近的
   引用，回复落成新线程。改为新增 `func threadLookupOrder(refs, parents []string) []string`
   （parent 优先、References 从新到旧、去重）后再 `capThreadReferenceIDs`，
   回退链恢复 `refs[0]` → `parents[0]` → `normalizeMessageID(messageID)`；
   新增 `threading_reference_limit_test.go`。
2. `apps/api/internal/backup/restore_prepare.go` + `install/materialize.go` —— 恢复侧
   一律禁数据区冒号，而备份侧明确允许附件名带冒号
   （`attachments/msg_1/Report: 2024.pdf`），含冒号附件的备份会整轮
   `ErrUnsafeRestore`。改成平台相关：盘符式首段（`C:`）任何平台都拦、Windows 拦所有
   冒号（ADS）、其余平台数据区放行，mail 作用域仍必须符合 Maildir 旗标语法；
   `install/materialize_test.go` 的原用例同步改成平台相关断言，
   新增 `restore_prepare_test.go`。
3. `apps/web/src/components/backup-upload-panel.tsx` —— 失败后不换 requestId，改归档
   或地点再提交会永久 409（后端按 actor+requestId 定 job id，fingerprint 不同即冲突）。
   恢复「catch 里 `nextRequestId()`」。
4. `apps/web/src/components/backup-encryption-settings.tsx` —— 校验失败分支多了
   `form.reset()`，把刚输入的三遍密码清空。改为只清传给接口的那份副本，DOM 保留。
5. `apps/web/src/components/mail-content.ts` —— `foldMailQuotes` 的 `header`/
   `markerPattern` 把「转发邮件/轉寄郵件/Forwarded Message」也当可折叠引用头，
   带留言的转发原文被默认折叠。两个正则只保留 `原始邮件|原始郵件|Original Message`。

未采纳 1 处：

- `apps/web/src/hooks/use-logout.ts`：审查建议「退出失败也本地清态并跳登录」。
  不采纳。会话 cookie 是 httpOnly，服务端不可达时客户端无法真正注销，旧实现只是
  假退出；保留「破坏性 toast + 让用户重试」更诚实。

另核为非缺陷：`maintenancehost/server.go` 的 `load()` 不置 active 由
`createStateJournal` 的 `O_EXCL` 兜底；`catalog.Publish` 的 `syncDirectory` 失败由
`committed=false` defer 清掉刚 Link 的 `id+".age"`。

## 已知残留

- `queueTimestamp`（`apps/api/internal/app/util.go`）统一为定宽后，历史
  `send_queue` / `delivery_events` 行仍是变宽 RFC3339Nano：已由 `bf61ba6` 的
  `migrateQueueTimestampFixedWidth`（`apps/api/internal/app/queue_timestamp_migration.go`）
  在启动时一次性重写，标记 `system_settings.queueTimestampFixedWidth=v1`。
- 恢复侧冒号策略放宽到「Linux 允许」，若将来支持 Windows 恢复，需按 ADS 语义重审。
- codex 逐条判定的依据以代码摘录为准，行号可能偏移 1–60 行。
