// 收件箱里选中「星标/有附件」筛选时，新到邮件不满足筛选条件、不在当前列表里；
// 旧代码 isPlainInboxView 只看 folder+query，仍把筛选后的列表当作通知源，并且
// 不启用不带筛选的收件箱探针 → 筛选期间的新邮件没有声音/toast/系统通知。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/mail-filter-notification-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_filter_notify"
const permissions = ["mail.read", "mail.send", "mail.organize"]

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
  const oldMail = row("m_old", "old mail")
  const newMail = row("m_new", "filter probe new mail", {
    isRead: false,
    receivedAt: "2026-01-03T00:00:00Z",
    flags: { seen: false, flagged: false },
  })
  let newMailVisible = false
  let probeArmed = false
  let probeAfterFilter = 0
  let filteredRequests = 0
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
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", mailAutoRefresh: true, mailRefreshMs: 5000 })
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
    if (p === "/api/mail/messages") {
      const filter = url.searchParams.get("filter")
      if (filter === "starred") {
        filteredRequests += 1
        return json(200, { items: [], total: 0, page: 1, pageSize: 30, totalCount: 0 })
      }
      if (filter) return json(200, { items: [], total: 0, page: 1, pageSize: 30, totalCount: 0 })
      // 不带 filter 的请求：首屏列表与收件箱探针共用；探针只统计筛选激活之后的。
      if (probeArmed) probeAfterFilter += 1
      const items = newMailVisible ? [newMail, oldMail] : [oldMail]
      return json(200, {
        items,
        total: items.length,
        page: 1,
        pageSize: 30,
        totalCount: items.length,
      })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await record("inbox-list-visible", async () => {
      await page.getByText("old mail").first().waitFor({ timeout: 20000 })
    })
    await record("activate-starred-filter", async () => {
      await page.getByRole("button", { name: /筛选/ }).click()
      await page.getByRole("menuitem", { name: "星标邮件" }).click()
      await page.waitForTimeout(600)
      assert.ok(
        filteredRequests >= 1,
        `筛选后没有带 filter=starred 的列表请求（${filteredRequests}）`
      )
      probeArmed = true
    })
    await record("inbox-probe-runs-with-filter-active", async () => {
      // 旧代码：isPlainInboxView 仍为真 → 探针不启用，永远没有不带 filter 的请求。
      await page.waitForTimeout(6500)
      assert.ok(
        probeAfterFilter >= 1,
        `筛选激活后没有发出不带 filter 的收件箱探针请求（${probeAfterFilter}）`
      )
    })
    await record("new-mail-notifies-during-filter", async () => {
      newMailVisible = true
      await page
        .getByText(/新邮件/)
        .first()
        .waitFor({ timeout: 15000 })
      const text = await page
        .getByText(/新邮件/)
        .first()
        .innerText()
      assert.ok(
        text.includes("filter probe new mail"),
        `通知文案=${JSON.stringify(text)}，期望含主题`
      )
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
