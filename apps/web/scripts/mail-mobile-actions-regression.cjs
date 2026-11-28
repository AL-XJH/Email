// 移动端操作入口回归：触屏布局没有右键，列表行必须有一个「更多操作」按钮，
// 且点开后的菜单能完成「移动到文件夹」这类在桌面上只能靠右键的动作。
// 全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_mobile"
const A = "mail_mobile_a"
const B = "mail_mobile_b"
const permissions = [
  "mail.read",
  "mail.send",
  "mail.manage",
  "mail.organize",
  "mail.settings",
  "admin.users",
  "admin.settings",
]

function row(id, subject, receivedAt, extra = {}) {
  return {
    id,
    subject,
    snippet: subject,
    size: 1024,
    from: "Sender <sender@example.test>",
    to: ["a@example.test"],
    cc: [],
    receivedAt,
    isStarred: false,
    flags: { seen: true, flagged: false },
    hasAttachments: false,
    folder: "Inbox",
    ...extra,
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const errors = []
  const moves = []
  const inbox = [row(A, "alpha", "2026-01-02T00:00:00Z"), row(B, "beta", "2026-01-01T00:00:00Z")]
  const folders = [
    { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 2, unreadCount: 0 },
    { id: "fld_archive", name: "Archive", role: "archive", totalCount: 0, unreadCount: 0 },
    { id: "fld_receipts", name: "Receipts", role: "receipts", totalCount: 0, unreadCount: 0 },
  ]
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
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
      return json(200, { unread: 0, total: inbox.length, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages")
      return json(200, { items: inbox, total: inbox.length, page: 1, pageSize: 30 })
    if (p.endsWith("/move")) {
      moves.push({ path: p, body: JSON.parse(req.postData() || "{}") })
      return json(200, { ok: true })
    }
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = inbox.find((m) => m.id === id)
      return json(200, {
        ...(item || row(id, "x", "2026-01-01T00:00:00Z")),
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
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector('button[aria-label="更多操作"]', { timeout: 20000 })
    const menus = page.locator('button[aria-label="更多操作"]')
    assert.equal(await menus.count(), 2, "每一行都要有触屏可点的操作入口")
    await menus.first().click()
    await page.getByText("移动到", { exact: true }).waitFor({ timeout: 5000 })
    await page.getByRole("menuitem", { name: /Receipts/ }).click()
    await page.waitForFunction(() => true)
    await new Promise((r) => setTimeout(r, 400))
    assert.equal(moves.length, 1, "点击「移动到」应当发出一次 move 请求")
    assert.equal(moves[0].body.folder, "Receipts", "move 请求要带上目标文件夹")
    assert.ok(moves[0].path.includes(A), "move 请求要指向当前邮件")
    assert.deepEqual(errors, [])
    results.push({ name: "mobile-rows-expose-actions-menu", pass: true })
  } catch (e) {
    results.push({ name: "mobile-rows-expose-actions-menu", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    console.log(JSON.stringify(results.at(-1)))
    if (!results.at(-1).pass) process.exit(1)
  }
}

main()
