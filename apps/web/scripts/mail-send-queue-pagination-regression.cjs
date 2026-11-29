// 发送队列分页回归：第一页 30 条之后必须能靠 cursor 继续加载更早的任务，
// 而不是只能靠筛选。全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_queue"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.settings"]

function queueItem(n) {
  return {
    id: `sq_${n}`,
    mailboxId: MB,
    subject: `任务 ${String(n).padStart(2, "0")}`,
    recipients: ["rcpt@example.test"],
    source: "webmail",
    status: "delivered",
    attemptCount: 1,
    maxAttempts: 3,
    createdAt: `2026-01-01T00:${String(n).padStart(2, "0")}:00Z`,
    updatedAt: `2026-01-01T00:${String(n).padStart(2, "0")}:30Z`,
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const errors = []
  const queueRequests = []
  // 第一页 30 条（新→旧），第二页 5 条。
  const firstPage = Array.from({ length: 30 }, (_, i) => queueItem(30 - i))
  const secondPage = Array.from({ length: 5 }, (_, i) => queueItem(5 - i))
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
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/mail/send-queue") {
      const cursor = new URL(req.url()).searchParams.get("cursor") || ""
      queueRequests.push(cursor)
      if (cursor === "cursor-2")
        return json(200, { items: secondPage, total: 35, activeCount: 0, nextCursor: "" })
      return json(200, { items: firstPage, total: 35, activeCount: 0, nextCursor: "cursor-2" })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page
      .getByRole("button", { name: /发送队列/ })
      .first()
      .click()
    await page.getByText("已显示最近 30 条，共 35 条").waitFor({ timeout: 10000 })
    assert.equal(await page.getByText(/^任务 \d{2}$/).count(), 30, "首屏只应有第一页 30 条")
    await page.getByRole("button", { name: "加载更多" }).click()
    await page.getByText("35 个发送任务").waitFor({ timeout: 10000 })
    assert.equal(await page.getByText(/^任务 \d{2}$/).count(), 35, "续页后应追加到 35 条")
    assert.deepEqual(queueRequests, ["", "cursor-2"], "「加载更多」必须带 cursor 请求下一页")
    assert.equal(
      await page.getByRole("button", { name: "加载更多" }).count(),
      0,
      "没有更多数据时按钮应消失"
    )
    assert.deepEqual(errors, [])
    results.push({ name: "send-queue-load-more", pass: true })
  } catch (e) {
    results.push({ name: "send-queue-load-more", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    console.log(JSON.stringify(results.at(-1)))
    if (!results.at(-1).pass) process.exit(1)
  }
}

main()
