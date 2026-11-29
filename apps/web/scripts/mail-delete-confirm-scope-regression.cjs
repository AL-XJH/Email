// 删除确认文案回归：回收站里的「删除」是永久删除（行 + 文件 + 附件），
// 其它文件夹只是移入回收站。两者共用「将被删除」会让用户在不可恢复的操作
// 前没有警觉。这里断言两个入口的标题/说明/按钮文案不同。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_delete_confirm"
const permissions = ["mail.read", "mail.send", "mail.organize"]

function row(id, subject, folder) {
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
    folder,
    labels: [],
  }
}

const inboxRow = row("m_inbox", "普通邮件", "Inbox")
const trashRow = row("m_trash", "回收站邮件", "Trash")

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
    if (p === "/api/mail/mailboxes")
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
    if (p === "/api/mail/folders")
      return json(200, {
        items: [
          { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 },
          { id: "fld_trash", name: "Trash", role: "trash", totalCount: 1, unreadCount: 0 },
        ],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/mail/send-queue") return json(200, { items: [], total: 0 })
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 2, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages") {
      const folder = url.searchParams.get("folder") || "Inbox"
      const items = folder === "Trash" ? [trashRow] : [inboxRow]
      return json(200, { items, total: items.length, page: 1, pageSize: 30 })
    }
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = id === trashRow.id ? trashRow : inboxRow
      return json(200, { ...item, bodyHtml: "<p>hi</p>", bodyText: "hi", attachments: [] })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText("普通邮件").first().waitFor({ timeout: 10000 })

    await page.getByText("普通邮件").first().click({ button: "right" })
    await page.getByRole("menuitem", { name: "删除", exact: true }).click()
    const dialog = page.getByRole("dialog")
    await dialog.waitFor({ timeout: 5000 })
    assert.equal(
      await dialog.getByRole("heading").innerText(),
      "删除这封邮件？",
      "普通文件夹删除标题应只是「删除」"
    )
    assert.equal(
      await dialog.getByText("邮件“普通邮件”将移入回收站。").count(),
      1,
      "普通文件夹删除应说明移入回收站"
    )
    assert.equal(
      await dialog.getByRole("button", { name: "删除邮件" }).count(),
      1,
      "普通文件夹确认按钮应为「删除邮件」"
    )
    await dialog.getByRole("button", { name: "取消" }).click()
    await page.waitForTimeout(300)

    await page.getByText("已删除", { exact: true }).first().click()
    await page.getByText("回收站邮件").first().waitFor({ timeout: 10000 })
    await page.getByText("回收站邮件").first().click({ button: "right" })
    await page.getByRole("menuitem", { name: "删除", exact: true }).click()
    const trashDialog = page.getByRole("dialog")
    await trashDialog.waitFor({ timeout: 5000 })
    assert.equal(
      await trashDialog.getByRole("heading").innerText(),
      "彻底删除这封邮件？",
      "回收站删除标题必须标明彻底删除"
    )
    assert.equal(
      await trashDialog.getByText("邮件“回收站邮件”将从服务器永久删除，无法恢复。").count(),
      1,
      "回收站删除必须说明不可恢复"
    )
    assert.equal(
      await trashDialog.getByRole("button", { name: "彻底删除" }).count(),
      1,
      "回收站确认按钮应为「彻底删除」"
    )
    await trashDialog.getByRole("button", { name: "取消" }).click()
    assert.deepEqual(errors, [])
    results.push({ name: "delete-confirm-scope", pass: true })
  } catch (e) {
    results.push({ name: "delete-confirm-scope", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    console.log(JSON.stringify(results.at(-1)))
    if (!results.at(-1).pass) process.exit(1)
  }
}

main()
