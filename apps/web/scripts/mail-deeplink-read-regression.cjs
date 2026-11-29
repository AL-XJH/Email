// 深链（Telegram 推送「打开邮件」）打开的邮件不在当前列表页时，旧代码只
// setSelectedId、不走 openMessage 的「未读 → 标已读」分支，正文读完角标不减、
// 刷新后仍是未读。本次修复在详情加载后补一次 mark-read。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/mail-deeplink-read-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_deeplink"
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
  let markReadCalls = 0
  const listed = [row("m_on_page", "other mail", true)]
  const target = row("m_unread_offpage", "deep link unread", false)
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
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 2, unreadCount: 1 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/mail/external-accounts") return json(200, { items: [] })
    if (p === "/api/me/stats/summary")
      return json(200, { unread: 1, total: 2, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/me/stats")
      return json(200, { unread: 1, total: 2, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages/m_unread_offpage/mark-read") {
      markReadCalls += 1
      return json(200, { ok: true })
    }
    if (p === "/api/mail/messages") {
      return json(200, { items: listed, total: 1, page: 1, pageSize: 30, totalCount: 1 })
    }
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = id === target.id ? target : listed.find((m) => m.id === id) || target
      return json(200, {
        ...item,
        bodyHtml: "<p>deep link body</p>",
        bodyText: "deep link body",
        attachments: [],
        labels: [],
      })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}&messageId=${target.id}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    })
    await record("deep-link-shows-message-body", async () => {
      await page.getByText(target.subject).first().waitFor({ timeout: 20000 })
      const frameBody = page.frameLocator("iframe").locator("body")
      await frameBody.waitFor({ timeout: 20000 })
      const text = await frameBody.innerText()
      assert.ok(text.includes("deep link body"), `iframe 正文=${JSON.stringify(text)}`)
    })
    await record("deep-link-marks-message-read", async () => {
      await page.waitForTimeout(1200)
      assert.equal(markReadCalls, 1, `mark-read 请求次数=${markReadCalls}，期望 1`)
    })
    await record("listed-mail-open-does-not-double-mark", async () => {
      // 打开列表里那封已读邮件不应额外产生 mark-read。
      await page.getByText("other mail").first().click()
      await page.waitForTimeout(800)
      assert.equal(markReadCalls, 1, `已读邮件不应再发 mark-read，实际 ${markReadCalls}`)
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
