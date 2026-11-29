// 星标/有附件筛选只在宽屏的「筛选」下拉里。窗口变窄切到紧凑布局后，紧凑头
// 只有「全部/未读」两个按钮：筛选仍生效、列表被过滤，却没有任何控件能清掉。
// 修复后紧凑头把当前生效的筛选显示成可点掉的按钮。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/mail-compact-filter-residue-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_filter"
const permissions = ["mail.read", "mail.send", "mail.organize"]

function row(id, subject, hasAttachments) {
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
    hasAttachments,
    folder: "Inbox",
    labels: [],
  }
}

const plain = row("m_plain", "plain mail", false)
const attach = row("m_attach", "with attachment", true)

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, message, attempts = 160) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await delay(50)
  }
  throw new Error(message)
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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const errors = []
  const listFilters = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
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
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 2, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/mail/external-accounts") return json(200, { items: [] })
    if (p === "/api/me/stats/summary" || p === "/api/me/stats")
      return json(200, { unread: 0, total: 2, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages") {
      const filter = url.searchParams.get("filter") || "all"
      listFilters.push(filter)
      const items = filter === "attachments" ? [attach] : [plain, attach]
      return json(200, {
        items,
        total: items.length,
        totalCount: items.length,
        page: 1,
        pageSize: 30,
      })
    }
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").filter(Boolean).pop()
      const item = id === attach.id ? attach : plain
      return json(200, {
        ...item,
        bodyHtml: `<p>${item.subject}</p>`,
        bodyText: item.subject,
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
    await page.getByText(plain.subject).first().waitFor({ timeout: 20000 })

    await record("compact-header-exposes-residual-filter", async () => {
      // 宽屏通过「筛选」下拉选「有附件」。
      await page.getByRole("button", { name: "筛选", exact: true }).click()
      await page.getByRole("menuitem", { name: "有附件", exact: true }).click()
      await until(
        async () => (await page.getByText(plain.subject).count()) === 0,
        "宽屏筛选没有生效"
      )
      assert.ok(
        listFilters.includes("attachments"),
        `列表请求未带 filter=attachments: ${listFilters}`
      )

      // 变窄 → 紧凑布局；当前筛选必须可见且可清掉。
      await page.setViewportSize({ width: 390, height: 844 })
      const clear = page.getByRole("button", { name: "清除筛选 有附件", exact: true })
      await clear.waitFor({ timeout: 5000 })
      await clear.click()
      // 清除后筛选 chip 消失，列表恢复成未过滤的完整结果（all 那份可能在
      // 缓存里，不一定会再发请求）。
      await clear.waitFor({ state: "detached", timeout: 5000 })
      await page.getByText(plain.subject).first().waitFor({ timeout: 10000 })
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
