// 远端直连（storageMode=remote）只读视图回归：整理类入口（全选、批量、全部已读、
// 行内「更多操作」）在远端模式下必须隐藏——这些动作都走本地接口，点了要么 404，
// 要么批量返回 ok 但一封没处理。
// 另：账号关闭「同步已读状态」时，打开未读邮件不应再打 mark-read（必然 400 弹错误）。
// 全部 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_remote"
const ACCOUNT = "ext_remote"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.settings"]

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const errors = []
  const markReadRequests = []
  const messageFilters = []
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
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", externalImapEnabled: true })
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
    if (p === "/api/mail/external-accounts")
      return json(200, {
        items: [
          {
            id: ACCOUNT,
            mailboxId: MB,
            name: "Gmail 远端",
            host: "imap.example.test",
            port: 993,
            tlsMode: "tls",
            username: "remote@example.test",
            authMode: "password",
            storageMode: "remote",
            syncReadState: false,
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
          { name: "INBOX", displayName: "收件箱", role: "inbox", totalCount: 1, unreadCount: 1 },
        ],
      })
    if (p === `/api/mail/external-accounts/${ACCOUNT}/messages`) {
      messageFilters.push(new URL(req.url()).searchParams.get("filter") || "")
      return json(200, {
        items: [
          {
            id: "remote-msg-1",
            mailboxId: MB,
            folder: "INBOX",
            subject: "远端邮件一",
            from: "sender@example.test",
            fromName: "Sender",
            to: ["a@example.test"],
            isRead: false,
            isStarred: true,
            hasAttachments: false,
            snippet: "远端正文",
            receivedAt: "2026-11-29T00:00:00Z",
            externalAccountId: ACCOUNT,
          },
        ],
        nextCursor: "",
        totalCount: 1,
      })
    }
    if (p.includes("/mark-read")) {
      markReadRequests.push(p)
      // 与真实服务端一致：remote + 关闭同步已读状态 → 400。
      return json(400, { error: "read state sync is disabled" })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText("remote@example.test").first().click()
    await page.getByText("远端邮件一").first().waitFor({ timeout: 10000 })

    assert.equal(
      await page.getByLabel("选择当前页邮件").count(),
      0,
      "远端直连模式不该出现「选择当前页邮件」"
    )
    assert.equal(await page.getByLabel("全部已读").count(), 0, "远端直连模式不该出现「全部已读」")
    assert.equal(
      await page.getByRole("button", { name: "更多操作" }).count(),
      0,
      "远端直连模式的邮件行不该渲染「更多操作」"
    )

    // 远端模式没有本地副本，「有附件」筛选无法用 IMAP SEARCH 表达，不该出现。
    await page.getByRole("button", { name: "筛选" }).click()
    assert.equal(await page.getByText("有附件").count(), 0, "远端直连模式不该提供「有附件」筛选")
    await page.getByRole("menuitem", { name: "星标邮件" }).click()
    await page.waitForTimeout(500)
    assert.ok(
      messageFilters.includes("starred"),
      `筛选未下推到服务端：filter 请求序列为 ${JSON.stringify(messageFilters)}`
    )
    await page.getByText("远端邮件一").first().waitFor({ timeout: 10000 })

    // 打开未读邮件：关闭「同步已读状态」时不该再打 mark-read，也不该弹错误。
    await page.getByText("远端邮件一").first().click()
    await page.waitForTimeout(800)
    assert.deepEqual(markReadRequests, [], "syncReadState=false 时不该发起 mark-read")
    assert.equal(await page.getByText("操作失败").count(), 0, "打开未读邮件不应弹出「操作失败」")
    assert.deepEqual(errors, [])
    results.push({ name: "external-remote-readonly", pass: true })
  } catch (e) {
    results.push({ name: "external-remote-readonly", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    console.log(JSON.stringify(results.at(-1)))
    if (!results.at(-1).pass) process.exit(1)
  }
}

main()
