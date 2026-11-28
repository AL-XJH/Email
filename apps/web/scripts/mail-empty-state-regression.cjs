// 空状态文案回归：搜索/筛选没有命中时不能显示「收件箱暂时为空」——文件夹里
// 明明有邮件，报成空箱会让用户以为整箱被清空了。
// 红：.191 及更早；绿：本次构建。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_empty_state"
const permissions = ["mail.read", "mail.send", "mail.organize"]

function row(id, subject, isRead) {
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
    isRead,
    flags: { seen: isRead, flagged: false },
    hasAttachments: false,
    folder: "Inbox",
    labels: [],
  }
}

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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const errors = []
  const inbox = [row("m_read", "beta invoice", true)]
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    const search = new URL(req.url()).searchParams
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
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/starred") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/mail/messages") {
      const q = (search.get("q") || "").trim()
      const filter = search.get("filter") || "all"
      if (q !== "" || filter !== "all") {
        return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
      }
      return json(200, { items: inbox, total: inbox.length, page: 1, pageSize: 30 })
    }
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = inbox.find((m) => m.id === id) || row(id, "x", true)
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
  const emptyText = () =>
    page.locator(".text-center.text-sm.text-muted-foreground").first().innerText()
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector('[aria-label="Sender beta invoice"]', { timeout: 20000 })

    await record("search-empty-does-not-claim-empty-inbox", async () => {
      const input = page.getByPlaceholder("搜索发件人、主题、内容...")
      await input.fill("zzz-no-match")
      await page.waitForTimeout(700)
      const text = await emptyText()
      assert.equal(text, "当前搜索没有匹配的邮件", `搜索无结果文案=${JSON.stringify(text)}`)
      assert.ok(!text.includes("收件箱暂时为空"), "搜索无结果不能报「收件箱暂时为空」")
    })

    await record("filter-empty-does-not-claim-empty-inbox", async () => {
      await page.getByPlaceholder("搜索发件人、主题、内容...").fill("")
      await page.waitForTimeout(600)
      await page.getByRole("button", { name: "未读", exact: true }).click()
      await page.waitForTimeout(600)
      const text = await emptyText()
      assert.equal(text, "当前筛选条件下没有邮件", `筛选无结果文案=${JSON.stringify(text)}`)
      assert.ok(!text.includes("收件箱暂时为空"), "筛选无结果不能报「收件箱暂时为空」")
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
