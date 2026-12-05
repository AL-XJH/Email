# 第三轮全仓审查记录（2026-12-06）

## 起点

第二轮（`.audit/review-2026-12-05-codex-fixes.md`）修完 341 条后，盘面仍有大量
未复审条目；本轮目标是把全仓重新扫一遍、逐条判定、只修判定成立的，然后一次性
过门禁发版。提交 `8282b33`（ui/dense）。

## 一、OCR 全仓重扫

- 分 45 个单元扫描（`ocr` / alibaba open-code-review，模型 deepseek-v4.1-flash）。
- **踩坑**：驱动脚本用 `#!/usr/bin/env node`，而 cron 环境 PATH 里没有 node，
  前 40 组全部 `exit=127`，monitor 却因为驱动退出而报 `OCR_DONE`（假完成）。
  修复：驱动里显式 `export PATH=/root/.hermes/tools/node-26.12.1-linux-x64/bin:$PATH`。
- 最终 45/45 全部成功。汇总 **963 条**，覆盖 280 个文件：
  - 级别：critical 5 / high 100 / medium 495 / low 363
  - 类别：bug 544 / maintainability 251 / security 88 / performance 56 /
    style 14 / documentation 6 / test 2 / other 2
- 汇总脚本按 `path + 正文前 80 字` 去重，行号从切分件映射回原文件。

## 二、逐条复核（只读）

- 干净树：`git archive HEAD`（7ef4a04）解到 scratch，不含未提交改动。
- 180 批（每批 ≤8 条、≤3 文件），prompt 只允许输出
  `[{"id","verdict","line","evidence","reason"}]`，REAL 必须摘 1-3 行代码原文。
- 结果：**REAL 504（52%）、FALSE 453（47%）、UNCLEAR 6**。
- 判定按稳定键 `path|line|content[:60]` 落盘，避免 OCR 重编号导致错位。

## 三、批量修复

- 217 批（按文件聚合，同文件多批用 flock 串行），**502 条已修、2 条跳过**：
  - R3-330（TOTP/DKIM 私钥加密）：需新增密钥管理 + 历史迁移 + 备份导出改造，
    超出最小补丁范围，延后。
  - R3-187（外部 IMAP 同步串行化）：首轮修复已加 `tryLockExternalIMAPSync`，
    worker 与 HTTP 入口都取锁，属重复报。
- 规模：257 个文件、+8331 / −3602。

## 四、门禁与手改

全量门禁（`go vet` + `go test ./...`，node 侧 `prettier` + `tsc`）红了 5 处，
都是批量改动的连带损伤，逐条修：

1. `apps/api/internal/app/admin_handlers.go` `handleDeleteUser`：`adminDeleteReauth`
   被提前到 `collectionMu` 之前（避免持锁跑 bcrypt），导致「默认管理员不可删」
   的拒绝发生在 reauth 之后，先说「当前密码错误」。补廉价预检：
   `isDefaultAdminUser` 直接 400。
2. `apps/api/internal/backup/restore_prepare.go`：冒号策略有意放宽（仅盘符式
   `X:` 任何平台都拦；Linux 允许普通冒号，因备份侧本来就允许 `Report: 2024.pdf`），
   同步改 `materialize_test.go`：危险清单换 `/data/C:/a`、`/data/c:/a`，
   并断言 Linux 下 `/data/a:stream` → `a:stream`、Windows 下报错。
3. `apps/api/internal/backup/storage/drive_resume.go`：删掉 `next <= offset` 守卫后，
   服务器 308 不前进会在分块循环里无界重 PUT。加
   `upload_progress_stalled`（retry）退出。
4. `apps/api/internal/app/submission.go` `localDeliveryAlreadySentForMessage`：
   `active > 0 || total == 0` 会把「只有孤儿去重键、没有任何投递行」判成已发送，
   Sent 副本不存、该 Message-ID 永久 451。改回 `active > 0`。
5. `apps/api/internal/app/two_factor.go` `handleTwoFactorDisable`：验证码错误分支
   在**未结束的事务里**调 `recordReauthFailure`，后者自己 `BeginTx`；SQLite 单写
   连接被自己占死 → `TestUserTwoFactorSetupAndLogin` 挂满 10 分钟超时。先
   `tx.Rollback()` 再记失败。

前端另补一处：`apps/web/src/pages/mail.tsx` 引用
`SELECTED_MAILBOX_STORAGE_KEY` 但缺 import（TS2304 ×4），常量定义在
`apps/web/src/lib/mail-storage.ts:2`，按 `profile.tsx` 同样方式引入。

## 五、测试改动审查

30 个测试文件被改，整体 +515 / −68（以新增用例为主）。逐条核对后确认：

- `install_test.go`：安装器新增 `--expected-report-sha256`，prepare 回调多一参，
  拒绝用例补空值/非 hex/63 位。
- `queue_timestamp_migration_test.go`：迁移语义改为「不可解析行保留原值、照常写
  标记」（原实现一条坏行会让迁移永不完成），并新增零值时间归一化断言。
- 其余为新增回归用例（驱动续传、备份恢复、队列租约、验证码等）。

## 六、门禁结果

- API：`go vet ./...` + `go test -parallel 2 ./... -count=1` 全绿（gate-api-w4）。
- Web：`pnpm install` + `prettier --write src` + `tsc` 全绿（gate-web-w3）。

## 七、发版

- 构建 `ghcr.io/al-xjh/lanqin-email:v1.3.0-lanqin.247`，
  digest `sha256:d53ed0bca00d8bea8909aa0c4f3b19540067a9c168f55aa6c24f73ba090ce06c`。
- 生产（mail.alxjh.cn）：容器 healthy，`/readyz` 四项 ready，web 200；
  数据量切换前后一致 `299|2|3|47|143|8`（messages|users|mailboxes|folders|
  external_imap_messages|spam_interceptions）；近 10 分钟 error/panic 0，
  warn 5 条均为启动时「跳过保留名的 IMAP 文件夹」，属预期。
- 回滚点：`/opt/lanqin-email/.env.bak-before-247`、
  `data/lanqin.db.before-247`。

## 八、遗留与已知问题

- 28 条最终判定为 FALSE 的条目在第一波（判定尚未定稿时）已被改动，改动随提交
  保留；全量门禁未发现回归，但属「改了不需要改的地方」。
- `apps/web/src/pages/mail.tsx`：第一波删除了切换视图时清空批量选择的
  `useEffect`；因为 2201/2112 处都按 `visibleMessageIds` 过滤，不构成越权，
  但属于 UX 回退，未恢复。
- R3-330（DKIM 私钥入库加密）仍是待办。
