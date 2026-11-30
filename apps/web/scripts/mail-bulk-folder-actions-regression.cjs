// 批量操作栏在回收站/归档里的方向回归：
// ① 外部视图的 currentFolder 是远端原名（[Gmail]/已删除邮件），isTrashFolder 只认
//    镜像名 -> 旧版在外部回收站里点「删除」弹的是「移入回收站」文案，后端实际
//    UID EXPUNGE 永久删除；批量菜单也显示「移入回收站」空操作。
// ② 归档文件夹里批量「归档」目标等于当前文件夹，接口 200 updated++ 但邮件不动；
//    且没有批量「取消归档」。
// 这里 mock 一个本地邮箱 + 一个 local 模式外部账号，断言菜单方向、确认文案与
// 请求 action。全部 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_bulk_folder"
const ACCOUNT = "ext_gmail_bulk"
const permissions = ["mail.read", "mail.send", "mail.organize"]
const bulkActions = []

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, message, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await delay(25)
  }
  throw new Error(message)
}

const localArchived = {
  id: "local-archived-1",
  mailboxId: MB,
  folder: "Archive",
  subject: "本地归档邮件",
  from: "sender@example.test",
  fromName: "Sender",
  to: ["a@example.test"],
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  snippet: "归档正文",
  receivedAt: "2026-11-29T00:00:00Z",
  attachments: [],
}
const externalTrash = {
  id: "ext-trash-1",
  mailboxId: MB,
  folder: "外部 · Gmail · 已删除邮件",
  subject: "外部回收站邮件",
  from: "sender@example.test",
  fromName: "Sender",
  to: ["a@example.test"],
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  snippet: "回收站正文",
  receivedAt: "2026-11-29T00:00:00Z",
  externalAccountId: ACCOUNT,
  attachments: [],
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const errors = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/me")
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
          limits: {},
        },
        preferences: { showRemoteImages: true },
      })
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", externalImapEnabled: true, mailAutoRefresh: false })
    if (p === "/api/mail/mailboxes")
      return json(200, { items: [{ id: MB, address: "a@example.test", displayName: "A" }] })
    if (p === "/api/mail/folders")
      return json(200, {
        items: [
          { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 },
          { id: "fld_archive", name: "Archive", role: "archive", totalCount: 1, unreadCount: 0 },
          { id: "fld_trash", name: "Trash", role: "trash", totalCount: 0, unreadCount: 0 },
        ],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/mail/send-queue") return json(200, { items: [], total: 0 })
    if (p === "/api/me/stats/summary" || p === "/api/me/stats")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages") {
      const folder = url.searchParams.get("folder") || "Inbox"
      const items = folder === "Archive" ? [localArchived] : []
      return json(200, { items, nextCursor: "", totalCount: items.length })
    }
    if (p === "/api/mail/messages/bulk") {
      const body = req.postDataJSON() || {}
      bulkActions.push(body.action)
      return json(200, {
        ok: true,
        updated: (body.ids || []).length,
        missing: [],
        failed: [],
      })
    }
    if (p === "/api/mail/external-accounts")
      return json(200, {
        items: [
          {
            id: ACCOUNT,
            mailboxId: MB,
            name: "Gmail",
            host: "imap.example.test",
            port: 993,
            tlsMode: "tls",
            username: "gmail-account@example.test",
            authMode: "password",
            storageMode: "local",
            syncReadState: true,
            enabled: true,
            lastStatus: "ok",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
      })
    if (p === `/api/mail/external-accounts/${ACCOUNT}/folders`)
      return json(200, {
        items: [
          { name: "INBOX", displayName: "收件箱", role: "inbox", totalCount: 0, unreadCount: 0 },
          {
            name: "[Gmail]/已删除邮件",
            displayName: "已删除邮件",
            role: "trash",
            totalCount: 1,
            unreadCount: 0,
          },
        ],
      })
    if (p === `/api/mail/external-accounts/${ACCOUNT}/messages`) {
      const folder = url.searchParams.get("folder") || ""
      const items = folder.includes("已删除") ? [externalTrash] : []
      return json(200, { items, nextCursor: "", totalCount: items.length })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })

    // ① 外部回收站：菜单必须是「移出回收站」，删除确认必须是永久删除。
    await page.getByText("gmail-account@example.test").first().click()
    await page.getByText("已删除邮件", { exact: true }).first().click()
    await page.getByText("外部回收站邮件").first().waitFor({ timeout: 10000 })
    await page.getByLabel("选择邮件").first().click()
    await page.getByRole("button", { name: "批量操作" }).first().click()
    await page.getByRole("menu").waitFor({ timeout: 5000 })
    assert.equal(
      await page.getByRole("menuitem", { name: "移出回收站" }).count(),
      1,
      "外部回收站里的批量菜单应显示「移出回收站」"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "移入回收站" }).count(),
      0,
      "外部回收站里不该再显示「移入回收站」（点了是空操作）"
    )
    await page.getByRole("menuitem", { name: "删除", exact: true }).click()
    await page.getByRole("dialog").waitFor({ timeout: 5000 })
    assert.equal(
      await page.getByText("彻底删除所选邮件？").count(),
      1,
      "外部回收站里批量删除必须提示彻底删除"
    )
    assert.equal(await page.getByText(/无法恢复/).count(), 1, "永久删除确认必须写明无法恢复")
    await page.getByRole("button", { name: "取消", exact: true }).click()
    await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 5000 })

    // 移出回收站必须发 action=untrash（不是 trash 空操作）。
    await page.getByRole("button", { name: "批量操作" }).first().click()
    await page.getByRole("menuitem", { name: "移出回收站" }).click()
    await until(
      () => bulkActions.includes("untrash"),
      `移出回收站应发送 action=untrash，实际请求 ${JSON.stringify(bulkActions)}`
    )

    // ② 本地归档：批量菜单给「取消归档」，点击发 action=unarchive。
    await page.getByText("已归档", { exact: true }).first().click()
    await page.getByText("本地归档邮件").first().waitFor({ timeout: 10000 })
    await page.getByLabel("选择邮件").first().click()
    await page.getByRole("button", { name: "批量操作" }).first().click()
    await page.getByRole("menu").waitFor({ timeout: 5000 })
    assert.equal(
      await page.getByRole("menuitem", { name: "取消归档" }).count(),
      1,
      "归档文件夹里的批量菜单应显示「取消归档」"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "归档", exact: true }).count(),
      0,
      "已在归档文件夹里不该再显示「归档」（目标等于当前文件夹）"
    )
    await page.getByRole("menuitem", { name: "取消归档" }).click()
    await until(
      () => bulkActions.includes("unarchive"),
      `取消归档应发送 action=unarchive，实际请求 ${JSON.stringify(bulkActions)}`
    )

    assert.deepEqual(errors, [], "页面不应该有未捕获异常：" + errors.join("; "))
    results.push({ name: "bulk-folder-actions", pass: true })
  } catch (e) {
    results.push({
      name: "bulk-folder-actions",
      pass: false,
      error: e.message,
      bulkActions,
      bodyText: await page.evaluate(() => document.body.innerText.slice(0, 1200)).catch(() => ""),
    })
  } finally {
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
  }
}

main()
