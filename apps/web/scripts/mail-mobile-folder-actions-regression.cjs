// 侧栏文件夹菜单回归：
// 1) 移动端（触屏）自定义文件夹行必须有「文件夹操作」按钮，点开能删除/排序；
// 2) 桌面右键同一行仍要出同样的菜单（重构后不能退化）。
// 全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_mobile_folder"
const permissions = [
  "mail.read",
  "mail.send",
  "mail.manage",
  "mail.organize",
  "mail.settings",
  "admin.users",
  "admin.settings",
]

function row(id, subject) {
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
    flags: { seen: true, flagged: false },
    hasAttachments: false,
    folder: "Inbox",
  }
}

async function mockApi(ctx) {
  const inbox = [row("mail_mobile_folder_a", "alpha")]
  const folders = [
    { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 },
    { id: "fld_receipts", name: "Receipts", role: "", totalCount: 0, unreadCount: 0 },
  ]
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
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
    if (p === "/api/me/stats" || p === "/api/me/stats/summary")
      return json(200, {
        unreadMessages: 0,
        totalMessages: 1,
        starredMessages: 0,
        storageBytes: 0,
        quotaBytes: 0,
        quotaUsedPct: 0,
        byFolder: [],
        attachmentCount: 0,
        attachmentBytes: 0,
      })
    if (p === "/api/mail/messages")
      return json(200, { items: inbox, total: inbox.length, page: 1, pageSize: 30 })
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      return json(200, {
        ...(inbox.find((m) => m.id === id) || row(id, "x")),
        bodyHtml: "<p>hi</p>",
        bodyText: "hi",
        attachments: [],
        labels: [],
      })
    }
    return json(200, { items: [] })
  })
}

async function mobileCase(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await mockApi(ctx)
  const page = await ctx.newPage()
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByRole("button", { name: "打开导航" }).click()
    const action = page.locator('button[aria-label="文件夹操作"]')
    await action.waitFor({ timeout: 10000 })
    // 只有自定义文件夹需要这个入口：系统文件夹（收件箱）没有。
    assert.equal(await action.count(), 1, "只有自定义文件夹有操作按钮")
    await action.click()
    await page.getByRole("menuitem", { name: "删除", exact: true }).waitFor({ timeout: 5000 })
    await page.getByRole("menuitem", { name: "移到最上" }).waitFor({ timeout: 5000 })
    // 打开菜单不能顺带把文件夹点开（标题仍是收件箱）。
    const headerText = await page.locator("header").first().innerText()
    assert.ok(headerText.includes("收件箱"), "点操作按钮不应切换文件夹")
    await page.getByRole("menuitem", { name: "删除", exact: true }).click()
    await page.getByText(/删除文件夹“Receipts”？/).waitFor({ timeout: 5000 })
    // 确认框必须留在无障碍树里：移动端侧栏是 dialog，若确认框被 aria-hidden
    // 只能靠 getByText 找到，读屏用户和 getByRole 都点不到。
    assert.equal(
      await page.getByRole("button", { name: "删除文件夹" }).last().isVisible(),
      true,
      "确认删除按钮必须可按角色找到"
    )
    assert.deepEqual(errors, [])
    return { name: "mobile-sidebar-folder-actions", pass: true }
  } catch (e) {
    return { name: "mobile-sidebar-folder-actions", pass: false, error: e.message }
  } finally {
    await ctx.close()
  }
}

async function desktopCase(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await mockApi(ctx)
  const page = await ctx.newPage()
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    const folderRow = page
      .locator('[data-sidebar="menu-button"]')
      .filter({ hasText: "Receipts" })
      .first()
    await folderRow.waitFor({ timeout: 10000 })
    await folderRow.click({ button: "right" })
    await page.getByRole("menuitem", { name: "删除", exact: true }).waitFor({ timeout: 5000 })
    await page.getByRole("menuitem", { name: "移到最上" }).waitFor({ timeout: 5000 })
    await page.getByRole("menuitem", { name: "删除", exact: true }).click()
    await page.getByText(/删除文件夹“Receipts”？/).waitFor({ timeout: 5000 })
    return { name: "desktop-sidebar-right-click-menu", pass: true }
  } catch (e) {
    return { name: "desktop-sidebar-right-click-menu", pass: false, error: e.message }
  } finally {
    await ctx.close()
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  try {
    results.push(await mobileCase(browser))
    results.push(await desktopCase(browser))
  } finally {
    await browser.close()
  }
  for (const result of results) console.log(JSON.stringify(result))
  if (results.some((result) => !result.pass)) process.exit(1)
}

main()
