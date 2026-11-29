// 「全部已读」作用域回归：文件夹视图下搜索框有内容时它不能把整个文件夹清成已读
// （一次点击丢掉整箱未读且不可撤销）；星标/标签/外部视图本来只处理当前页，
// 标题必须如实写「当前页标为已读」。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_readall"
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
    isStarred: id === "starred_one",
    isRead,
    flags: { seen: isRead, flagged: id === "starred_one" },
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
  const readAllCalls = []
  const inbox = [row("m_unread", "invoice alpha", false), row("m_read", "beta", true)]
  const starred = [row("starred_one", "starred invoice", false)]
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
    if (p === "/api/me/stats")
      return json(200, { unread: 1, total: 2, starredMessages: 1, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/read-all") {
      readAllCalls.push(JSON.parse(req.postData() || "{}"))
      return json(200, { updated: 1, remaining: 0 })
    }
    if (p === "/api/mail/starred")
      return json(200, { items: starred, total: starred.length, page: 1, pageSize: 30 })
    if (p === "/api/mail/messages")
      return json(200, { items: inbox, total: inbox.length, page: 1, pageSize: 30 })
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = inbox.concat(starred).find((m) => m.id === id)
      return json(200, {
        ...(item || row(id, "x", true)),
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
  // 旧版本这颗按钮还没有 aria-label，用图标定位才能让红绿对照落在行为上。
  const readAllButton = () => page.locator("button:has(svg.lucide-mail-check)").first()
  const readAllTitle = () => readAllButton().getAttribute("title")
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector('[aria-label="Sender invoice alpha"]', { timeout: 20000 })

    await record("folder-scope-title-and-action", async () => {
      await page.waitForTimeout(300)
      assert.equal(await readAllTitle(), "全部已读", "无搜索时按钮标题应是「全部已读」")
      assert.equal(await readAllButton().isDisabled(), false, "无搜索时按钮应可点")
      await readAllButton().click()
      await page.waitForTimeout(400)
      assert.equal(readAllCalls.length, 1, "无搜索时应发出一次 read-all")
      assert.equal(readAllCalls[0].folder, "Inbox", "read-all 要针对当前文件夹")
    })

    await record("search-disables-read-all", async () => {
      const input = page.getByPlaceholder("搜索发件人、主题、内容...")
      await input.fill("invoice")
      await page.waitForTimeout(400)
      const disabled = await readAllButton().isDisabled()
      if (!disabled) {
        await readAllButton().click()
        await page.waitForTimeout(400)
      }
      assert.equal(readAllCalls.length, 1, "搜索态下不能再发 read-all（会把整箱清成已读）")
      await input.fill("")
      await page.waitForTimeout(400)
      assert.equal(await readAllButton().isDisabled(), false, "清空搜索后按钮要恢复可用")
    })

    await record("starred-filter-disables-read-all", async () => {
      // 星标/附件筛选下 read-all 仍会清空整个文件夹（服务端不知道 filter）。
      await page.getByRole("button", { name: "筛选", exact: true }).click()
      await page.getByRole("menuitem", { name: "星标邮件", exact: true }).click()
      await page.waitForTimeout(500)
      assert.equal(await readAllButton().isDisabled(), true, "星标筛选下「全部已读」必须禁用")
      assert.equal(await readAllTitle(), "清空筛选后才能全部已读", "星标筛选下按钮标题要说明原因")
      await page.getByRole("button", { name: "筛选", exact: true }).click()
      await page.getByRole("menuitem", { name: "全部邮件", exact: true }).click()
      await page.waitForTimeout(500)
      assert.equal(await readAllButton().isDisabled(), false, "切回全部筛选后按钮要恢复可用")
    })

    await record("non-folder-view-title-is-page-scoped", async () => {
      await page
        .getByRole("button", { name: /星标邮件/ })
        .first()
        .click()
      await page.waitForSelector('[aria-label="Sender starred invoice"]', { timeout: 10000 })
      await page.waitForTimeout(200)
      assert.equal(
        await readAllTitle(),
        "当前页标为已读",
        "星标/标签/外部视图只处理当前页，标题不能写「全部已读」"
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
