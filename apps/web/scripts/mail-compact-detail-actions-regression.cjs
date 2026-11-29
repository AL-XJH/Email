// 紧凑/移动端详情页与列表头的整理入口回归：
//  - 触屏详情页的「更多操作」必须能移动到文件夹、移入/移出垃圾邮件与回收站；
//  - 紧凑列表头必须有「全部已读」（此前只有桌面分栏布局有）。
// 全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_compact"
const INBOX_ID = "mail_compact_inbox"
const TRASH_ID = "mail_compact_trash"
const permissions = [
  "mail.read",
  "mail.send",
  "mail.manage",
  "mail.organize",
  "mail.settings",
  "mail.blocked_senders.manage",
  "mail.labels.manage",
  "mail.messages.read",
  "mail.messages.send",
  "mail.messages.organize",
  "mail.messages.drafts",
  "mail.messages.schedule",
  "mail.attachments.download",
  "mail.labels.manage",
  "mail.signatures.manage",
]

function row(id, subject, folder, extra = {}) {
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
    isRead: false,
    flags: { seen: false, flagged: false },
    hasAttachments: false,
    folder,
    ...extra,
  }
}

const inboxRow = row(INBOX_ID, "alpha", "Inbox")
const trashRow = row(TRASH_ID, "old mail", "Trash")

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const record = (name, fn) => async () => {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    }
  }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const errors = []
  const calls = { moves: [], readAll: [] }
  const folders = [
    { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 1 },
    { id: "fld_archive", name: "Archive", role: "archive", totalCount: 0, unreadCount: 0 },
    { id: "fld_receipts", name: "Receipts", role: "receipts", totalCount: 0, unreadCount: 0 },
    { id: "fld_spam", name: "Spam", role: "spam", totalCount: 0, unreadCount: 0 },
    { id: "fld_trash", name: "Trash", role: "trash", totalCount: 1, unreadCount: 0 },
  ]
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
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
    if (p === "/api/mail/folders") return json(200, { items: folders })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/me/stats")
      return json(200, { unread: 1, total: 2, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/me/external-imap-accounts") return json(200, { items: [] })
    if (p === "/api/mail/read-all") {
      calls.readAll.push(JSON.parse(req.postData() || "{}"))
      return json(200, { updated: 1, remaining: 0 })
    }
    if (p === "/api/mail/messages") {
      const folder = url.searchParams.get("folder") || "Inbox"
      const items = folder === "Trash" ? [trashRow] : [inboxRow]
      return json(200, { items, total: items.length, page: 1, pageSize: 30 })
    }
    if (p.endsWith("/move")) {
      calls.moves.push({ path: p, body: JSON.parse(req.postData() || "{}") })
      return json(200, { ok: true })
    }
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = id === TRASH_ID ? trashRow : inboxRow
      return json(200, {
        ...item,
        bodyHtml: "<p>hi</p>",
        bodyText: "hi",
        attachments: [],
        labels: [],
      })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))

  const openInbox = async () => {
    await page.goto(`${base}/?mailboxId=${MB}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    })
    await page.getByRole("button", { name: /Sender alpha/ }).waitFor({ timeout: 20000 })
  }

  const openDetailMenu = async () => {
    await page.getByRole("button", { name: "更多操作" }).first().click()
    await page.getByRole("menu").waitFor({ timeout: 5000 })
  }

  await record("compact-header-read-all", async () => {
    await openInbox()
    const button = page.getByRole("button", { name: "全部已读" })
    await button.waitFor({ timeout: 10000 })
    await button.click()
    await page.waitForFunction(() => true)
    await new Promise((r) => setTimeout(r, 400))
    assert.equal(calls.readAll.length, 1, "紧凑列表头的「全部已读」应当发出一次 read-all")
    assert.equal(calls.readAll[0].folder, "Inbox", "read-all 要带当前文件夹")
    assert.equal(calls.readAll[0].mailboxId, MB, "read-all 要带当前邮箱")
  })()

  await record("detail-menu-move-to-folder", async () => {
    calls.moves.length = 0
    await openInbox()
    await page.getByRole("button", { name: /Sender alpha/ }).click()
    await openDetailMenu()
    await page.getByRole("menuitem", { name: "移入垃圾邮件" }).waitFor({ timeout: 5000 })
    await page.getByRole("menuitem", { name: "移动到" }).click()
    await page.getByRole("menuitem", { name: "Receipts" }).click()
    await page.waitForFunction(() => true)
    await new Promise((r) => setTimeout(r, 400))
    assert.equal(calls.moves.length, 1, "详情页「移动到」应当发出一次 move")
    assert.equal(calls.moves[0].body.folder, "Receipts")
    assert.ok(calls.moves[0].path.includes(INBOX_ID), "move 要指向当前邮件")
  })()

  await record("trash-detail-offers-untrash", async () => {
    calls.moves.length = 0
    await openInbox()
    await page.getByRole("button", { name: "打开导航" }).click()
    await page.getByRole("button", { name: "已删除" }).first().click()
    await page.getByRole("button", { name: /Sender old mail/ }).waitFor({ timeout: 10000 })
    await page.getByRole("button", { name: /Sender old mail/ }).click()
    await openDetailMenu()
    await page.getByRole("menuitem", { name: "移出回收站" }).click()
    await page.waitForFunction(() => true)
    await new Promise((r) => setTimeout(r, 400))
    assert.equal(calls.moves.length, 1, "回收站详情「移出回收站」应当发出一次 move")
    assert.equal(calls.moves[0].body.folder, "Inbox", "移出回收站目标应为收件箱")
  })()

  await ctx.close()
  await browser.close()
  for (const result of results) console.log(JSON.stringify(result))
  const failed = results.filter((r) => !r.pass)
  if (errors.length) console.error("pageerrors:", errors)
  if (failed.length) process.exit(1)
}

main()
