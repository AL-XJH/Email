// 侧栏右键菜单统一：文件夹 / 标签都是 打开、刷新、重命名、新建、删除；
// 邮件右键菜单不应出现「新建」/「新建文件夹」。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18231"
const MB = "mbx_menu"
const permissions = [
  "mail.access",
  "mail.messages.read",
  "mail.messages.organize",
  "mail.labels.manage",
]
const folders = [
  { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0, sortOrder: 0 },
  { id: "fld_work", name: "Work", role: "work", totalCount: 0, unreadCount: 0, sortOrder: 100 },
]
const labels = [{ id: "lb_work", name: "工作", color: "#2563eb", sortOrder: 1 }]
const message = {
  id: "msg1",
  subject: "alpha",
  snippet: "alpha",
  size: 1024,
  from: "Sender <sender@example.test>",
  to: ["a@example.test"],
  cc: [],
  receivedAt: "2026-01-02T00:00:00Z",
  isStarred: false,
  flags: { seen: true, flagged: false },
  hasAttachments: false,
  folder: "Inbox",
  labels: [],
}
function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
}
async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const errors = []
  const renameCalls = []
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return json(route, {
        user: {
          id: "u1",
          role: "admin",
          email: "a@example.test",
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
    if (p === "/api/public/settings") return json(route, { siteTitle: "回归" })
    if (p === "/api/mail/mailboxes")
      return json(route, {
        items: [
          { id: MB, address: "a@example.test", displayName: "A", isPrimary: true, quotaBytes: 0 },
        ],
      })
    if (p === "/api/mail/folders") return json(route, { items: folders })
    if (p === "/api/mail/folders/fld_work") {
      renameCalls.push(JSON.parse(route.request().postData() || "{}"))
      return json(route, { ...folders[1], name: "Projects", role: "projects" })
    }
    if (p === "/api/mail/labels") return json(route, { items: labels })
    if (p === "/api/mail/messages") return json(route, { items: [message], total: 1 })
    if (p.startsWith("/api/mail/messages/"))
      return json(route, { ...message, bodyHtml: "<p>hi</p>", bodyText: "hi", attachments: [] })
    if (p === "/api/me/stats/summary")
      return json(route, { totalMessages: 1, unreadMessages: 0, starredMessages: 0, storageBytes: 0, quotaBytes: 0 })
    if (p === "/api/me/stats")
      return json(route, {
        totalMessages: 1,
        unreadMessages: 0,
        starredMessages: 0,
        attachmentCount: 0,
        attachmentBytes: 0,
        storageBytes: 0,
        quotaBytes: 0,
        byFolder: [],
      })
    if (p === "/api/me/external-imap-accounts") return json(route, { items: [] })
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (error) => errors.push(error.message))
  const results = []
  const check = async (name, fn) => {
    try {
      results.push(`PASS ${name} :: ${await fn()}`)
    } catch (error) {
      results.push(`FAIL ${name} :: ${error.message}`)
    }
  }
  const menuItems = async (menu) =>
    (await menu.locator('[role="menuitem"]').allTextContents()).map((text) => text.trim())

  await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
  await page.waitForSelector('[data-touch-folder="fld_work"]', { timeout: 20000 })

  await check("文件夹菜单顺序", async () => {
    await page.locator('[data-touch-folder="fld_work"]').click({ button: "right" })
    const menu = page.locator('[role="menu"][aria-label="文件夹操作"]')
    await menu.waitFor({ timeout: 5000 })
    const items = await menuItems(menu)
    assert.deepEqual(items, ["打开", "刷新", "重命名", "新建", "删除"], JSON.stringify(items))
    if (process.env.MENU_SHOT) {
      await page.screenshot({ path: "/root/.hermes/cache/scratch/sidebar-folder-menu.png" })
    }
    await page.keyboard.press("Escape")
    return items.join("/")
  })

  await check("文件夹重命名入口打开对话框并提交", async () => {
    await page.locator('[data-touch-folder="fld_work"]').click({ button: "right" })
    const menu = page.locator('[role="menu"][aria-label="文件夹操作"]')
    await menu.waitFor({ timeout: 5000 })
    await menu.getByRole("menuitem", { name: "重命名" }).click()
    const dialog = page.getByRole("dialog", { name: "重命名文件夹" })
    await dialog.waitFor({ timeout: 5000 })
    await dialog.locator("input").fill("Projects")
    await dialog.getByRole("button", { name: "保存" }).click()
    for (let i = 0; i < 20 && renameCalls.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.equal(renameCalls.length, 1, "保存后应发出一次重命名请求")
    assert.deepEqual(renameCalls[0], { name: "Projects" }, JSON.stringify(renameCalls[0]))
    return "submitted"
  })

  await check("标签菜单顺序", async () => {
    await page.locator('[data-touch-label="lb_work"]').click({ button: "right" })
    const menu = page.locator('[role="menu"][aria-label="标签操作"]')
    await menu.waitFor({ timeout: 5000 })
    const items = await menuItems(menu)
    assert.deepEqual(items, ["打开", "刷新", "重命名", "新建", "删除"], JSON.stringify(items))
    if (process.env.MENU_SHOT) {
      await page.screenshot({ path: "/root/.hermes/cache/scratch/sidebar-label-menu.png" })
    }
    await page.keyboard.press("Escape")
    return items.join("/")
  })

  await check("邮件菜单没有新建文件夹", async () => {
    await page.locator('[aria-label="Sender alpha"]').first().click({ button: "right" })
    const menu = page.locator('[role="menu"][aria-label="邮件操作"]')
    await menu.waitFor({ timeout: 5000 })
    const items = await menuItems(menu)
    assert(!items.some((item) => item.includes("新建")), JSON.stringify(items))
    await page.keyboard.press("Escape")
    return items.slice(0, 3).join("/")
  })

  await check("页面无未捕获异常", async () => {
    assert.deepEqual(errors, [], errors.join("; "))
    return "0"
  })

  await ctx.close()
  await browser.close()
  for (const line of results) console.log(line)
  const passed = results.filter((line) => line.startsWith("PASS")).length
  console.log(`\n${passed}/${results.length}`)
  process.exit(passed === results.length ? 0 : 1)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
