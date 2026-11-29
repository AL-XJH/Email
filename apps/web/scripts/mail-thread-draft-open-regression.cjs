// 会话面板里的草稿不在当前列表页时，openMessage 只按 id 在 allMessages 里找，
// 找不到 folder 就 setSelectedId 打开只读详情；面板里的「编辑草稿」同理点了没
// 反应。修复后 onSelect 把已知的 MailMessage 一起传下去。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/mail-thread-draft-open-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_thread_draft"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.messages.drafts"]

function row(id, subject, extra = {}) {
  return {
    id,
    subject,
    snippet: subject,
    size: 1024,
    from: "Sender <sender@example.test>",
    to: ["a@example.test"],
    cc: [],
    receivedAt: "2026-01-02T00:00:00Z",
    isStarred: false,
    isRead: true,
    flags: { seen: true, flagged: false },
    hasAttachments: false,
    folder: "Inbox",
    labels: [],
    ...extra,
  }
}

const parent = row("m_parent", "thread parent", { threadId: "t1" })
const draft = row("m_draft", "draft subject", { threadId: "t1", folder: "Drafts" })

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const record = (name, fn) =>
    fn().then(
      () => results.push({ name, pass: true }),
      (e) => results.push({ name, pass: false, error: e.message })
    )
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const errors = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me") {
      return json(200, {
        user: {
          id: "u",
          role: "admin",
          email: "admin@example.test",
          displayName: "A",
          permissions,
          permissionGroupIds: [],
          permissionGroups: [],
          disabled: false,
          protected: true,
          twoFactorEnabled: false,
          mailboxCount: 1,
          mailboxQuotaBonus: 0,
          mailboxesCreatedTotal: 1,
          createdAt: "2026-01-01T00:00:00Z",
          limits: {},
        },
        preferences: { showRemoteImages: true },
      })
    }
    if (p === "/api/public/settings") return json(200, { siteTitle: "回归" })
    if (p === "/api/mail/mailboxes") {
      return json(200, {
        items: [
          {
            id: MB,
            address: "a@example.test",
            displayName: "A",
            isPrimary: true,
            quotaBytes: 0,
            usedBytes: 0,
          },
        ],
      })
    }
    if (p === "/api/mail/folders")
      return json(200, {
        items: [
          { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 },
          { id: "fld_drafts", name: "Drafts", role: "drafts", totalCount: 1, unreadCount: 0 },
        ],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/mail/external-accounts") return json(200, { items: [] })
    if (p === "/api/me/stats/summary" || p === "/api/me/stats")
      return json(200, { unread: 0, total: 2, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === `/api/mail/messages/${parent.id}/thread`)
      return json(200, { items: [parent, draft], totalCount: 2 })
    if (p === "/api/mail/messages")
      return json(200, {
        items: [parent],
        total: 1,
        page: 1,
        pageSize: 30,
        totalCount: 1,
      })
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").filter(Boolean).pop()
      const item = id === draft.id ? draft : parent
      return json(200, {
        ...item,
        bodyHtml: `<p>${item.subject} body</p>`,
        bodyText: `${item.subject} body`,
        attachments: [],
        labels: [],
      })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  const composerSubject = page.locator("input[name=subject]")
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText(parent.subject).first().click()
    await page.getByText("同会话邮件 (2)").waitFor({ timeout: 20000 })

    await record("thread-panel-draft-opens-editor", async () => {
      await page.getByRole("button", { name: /draft subject/ }).click()
      await composerSubject.waitFor({ timeout: 5000 })
      assert.equal(await composerSubject.inputValue(), "draft subject")
      const body = await page.locator(".ProseMirror").innerText()
      assert.ok(body.includes("draft subject body"), `草稿正文未载入：${JSON.stringify(body)}`)
    })

    await record("draft-detail-edit-button-opens-editor", async () => {
      const cancel = page.getByRole("button", { name: "取消", exact: true })
      if (await cancel.count()) await cancel.click()
      // 深链打开的草稿详情是只读外壳，里面只有「编辑草稿」一个入口；
      // 旧代码 onSelect(selected.id) 在 allMessages 里找不到草稿，点了没反应。
      await page.goto(`${base}/?mailboxId=${MB}&messageId=${draft.id}`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      })
      await page.getByRole("button", { name: "更多操作", exact: true }).waitFor({ timeout: 20000 })
      await page.getByRole("button", { name: "更多操作", exact: true }).click()
      await page.getByRole("menuitem", { name: "编辑草稿", exact: true }).click()
      await composerSubject.waitFor({ timeout: 5000 })
      assert.equal(await composerSubject.inputValue(), "draft subject")
    })

    assert.deepEqual(errors, [], "页面不应有未捕获异常：" + errors.join("; "))
  } catch (e) {
    results.push({ name: "setup", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
  }
}

main()
