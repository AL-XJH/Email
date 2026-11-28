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
- [ ] OAuth refresh token 过期后的重授权提示（外部 IMAP OAuth）——下一轮模块 1。
- [ ] 会话 Cookie 属性、CSRF、登录限流——下一轮模块 7；先看 `auth-policy` 与 2FA reauth。
- [ ] 移动端右键/长按菜单可用性——模块 8。
- [ ] `清空回收站` 只清系统 Trash，不含外部镜像回收站（设置 → 清理当前邮箱）。是否要连带远端 expunge 需产品决定，未动。

## 硬约束

- 不碰用户真实邮件做破坏性实验；需要写操作时用测试实例或只写回归测试。
- 每轮最多发一个补丁版本；发布前 `go vet` + 全量 `go test` + `pnpm run check`。
- 发布必须留 `.env.bak-before-<ver>`、`/data/lanqin.db.before-<ver>`，报告 digest。
- 改动前先看 `lanqin-email-ops` 技能，遵循现有部署脚本与回滚流程。
- 报告要写：模块、发现的问题、证据（命令/前后数据/测试名）、版本与 digest、未验证项。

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
