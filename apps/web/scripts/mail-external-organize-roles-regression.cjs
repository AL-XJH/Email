// 外部邮箱（本地托管模式）整理菜单与后端能力一致性回归：
// 外部导入件只能移动到该账号的镜像文件夹，后端按角色解析；Gmail / QQ 的远端
// 文件夹没有 \Archive，界面上却仍摆着「归档」与自定义文件夹作为移动目标——
// 每次点击都必然 400。这里断言这些必失败入口不再渲染，同时回收站/垃圾邮件等
// 真实存在的角色仍可用。全部 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_ext_local"
const ACCOUNT = "ext_gmail"
const MIRROR_INBOX = "外部 · Gmail · 收件箱"
const EXT_MESSAGE = {
  id: "local-ext-msg-1",
  mailboxId: MB,
  folder: MIRROR_INBOX,
  subject: "外部本地邮件一",
  from: "sender@example.test",
  fromName: "Sender",
  to: ["a@example.test"],
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  snippet: "外部正文",
  receivedAt: "2026-11-29T00:00:00Z",
  externalAccountId: ACCOUNT,
  // 后端在「没有真实附件」时合成的原件条目，不是附件。
  attachments: [
    { id: "raw", filename: "原始邮件.eml", contentType: "message/rfc822", size: 2048 },
    { id: "att_real", filename: "invoice.pdf", contentType: "application/pdf", size: 1024 },
  ],
}
// Gmail「已发送」里的导入件：From 是账号自己，To 是真正的收件人。
const EXT_SENT_MESSAGE = {
  id: "local-ext-sent-1",
  mailboxId: MB,
  folder: "外部 · Gmail · 已发送",
  subject: "发给别人的信",
  from: "gmail-account@example.test",
  fromName: "Gmail Account",
  to: ["bob@example.test"],
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  snippet: "原邮件正文",
  receivedAt: "2026-11-29T00:00:00Z",
  externalAccountId: ACCOUNT,
  // 后端对导入件返回的是本邮箱地址；账号自己的地址只从账号列表拿得到。
  mailboxAddress: "a@example.test",
}
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.settings", "mail.labels.manage"]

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
        items: [
          { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 },
          { id: "fld_sent", name: "Sent", role: "sent", totalCount: 0, unreadCount: 0 },
          { id: "fld_drafts", name: "Drafts", role: "drafts", totalCount: 0, unreadCount: 0 },
          { id: "fld_archive", name: "Archive", role: "archive", totalCount: 0, unreadCount: 0 },
          { id: "fld_spam", name: "Spam", role: "spam", totalCount: 0, unreadCount: 0 },
          { id: "fld_trash", name: "Trash", role: "trash", totalCount: 0, unreadCount: 0 },
          { id: "fld_receipts", name: "Receipts", role: "receipts", totalCount: 0, unreadCount: 0 },
        ],
      })
    if (p === "/api/mail/labels")
      return json(200, {
        items: [{ id: "lbl_invoice", mailboxId: MB, name: "发票", color: "#3366ff", sortOrder: 1 }],
      })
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
          { name: "INBOX", displayName: "收件箱", role: "inbox", totalCount: 1, unreadCount: 0 },
          {
            name: "[Gmail]/已发送",
            displayName: "已发送",
            role: "sent",
            totalCount: 0,
            unreadCount: 0,
          },
          {
            name: "[Gmail]/草稿",
            displayName: "草稿",
            role: "drafts",
            totalCount: 0,
            unreadCount: 0,
          },
          {
            name: "[Gmail]/垃圾邮件",
            displayName: "垃圾邮件",
            role: "spam",
            totalCount: 0,
            unreadCount: 0,
          },
          {
            name: "[Gmail]/已删除邮件",
            displayName: "已删除邮件",
            role: "trash",
            totalCount: 0,
            unreadCount: 0,
          },
          {
            name: "[Gmail]/所有邮件",
            displayName: "所有邮件",
            role: "all",
            totalCount: 1,
            unreadCount: 0,
          },
        ],
      })
    if (p === `/api/mail/external-accounts/${ACCOUNT}/messages`) {
      const folder = new URL(req.url()).searchParams.get("folder") || ""
      const sent = folder.includes("已发送")
      const items = sent ? [EXT_SENT_MESSAGE] : [EXT_MESSAGE]
      return json(200, { items, nextCursor: "", totalCount: items.length })
    }
    if (p === `/api/mail/external-accounts/${ACCOUNT}/messages/${EXT_MESSAGE.id}`)
      return json(200, EXT_MESSAGE)
    if (p === `/api/mail/external-accounts/${ACCOUNT}/messages/${EXT_SENT_MESSAGE.id}`)
      return json(200, EXT_SENT_MESSAGE)
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  const apiCalls = []
  page.on("request", (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith("/api/")) apiCalls.push(`${url.pathname}${url.search}`)
  })
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText("gmail-account@example.test").first().click()
    await page.getByText("外部本地邮件一").first().waitFor({ timeout: 10000 })

    // 打开详情：Gmail 没有归档镜像，详情工具栏不该有「归档」按钮。
    await page.getByText("外部本地邮件一").first().click()
    await page.waitForTimeout(400)
    assert.equal(
      await page.getByRole("button", { name: "归档", exact: true }).count(),
      0,
      "Gmail 账号没有 Archive 镜像，详情工具栏不该出现「归档」"
    )

    // 标签控件：标签视图不收录外部导入件，桌面详情也不该给入口。
    assert.equal(
      await page.getByLabel("添加标签").count(),
      0,
      "外部导入件不显示标签控件（标签视图不收录导入件）"
    )

    // 转发不能把合成的原件（id=raw）当附件再塞一遍。
    await page.getByRole("button", { name: "转发", exact: true }).first().click()
    const composeDialog = page.getByRole("dialog")
    await composeDialog.waitFor({ timeout: 5000 })
    assert.equal(
      await composeDialog.getByText("原始邮件.eml").count(),
      0,
      "转发外部邮件不应附带合成的原件 .eml"
    )
    // 真实附件要照常带上，证明上面的 0 不是「附件根本没渲染」。
    assert.equal(await composeDialog.getByText("invoice.pdf").count(), 1, "真实附件必须随转发带上")
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)

    // 右键菜单：没有「归档」，移动到只列真实存在的角色，不列自定义文件夹。
    await page.getByText("外部本地邮件一").first().click({ button: "right" })
    await page.getByRole("menu").waitFor({ timeout: 5000 })
    assert.equal(
      await page.getByRole("menuitem", { name: "归档", exact: true }).count(),
      0,
      "Gmail 的外部邮件右键菜单不该出现「归档」"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "移入回收站" }).count(),
      1,
      "回收站镜像存在时「移入回收站」必须保留"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "移入垃圾邮件" }).count(),
      1,
      "垃圾邮件镜像存在时「移入垃圾邮件」必须保留"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "收件箱" }).count(),
      0,
      "邮件已在镜像收件箱里，移动到里不该再提供「收件箱」（点了是 no-op）"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "已删除", exact: true }).count(),
      1,
      "移动到仍应保留其它真实存在的角色（已删除）"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "已归档" }).count(),
      0,
      "移动到不该列出没有镜像的归档文件夹"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "Receipts" }).count(),
      0,
      "外部导入件不能移到普通本地文件夹，菜单里不该出现 Receipts"
    )
    // 标签视图按设计不收录外部导入件：右键菜单也不能给导入件打标签，
    // 否则行上有色点、标签视图 0 封、计数却算进去。
    assert.equal(
      await page.getByRole("group", { name: "标签" }).count(),
      0,
      "外部视图的右键菜单不该出现标签分组"
    )
    assert.equal(
      await page.getByRole("menuitem", { name: "发票" }).count(),
      0,
      "外部视图的右键菜单不该能打标签"
    )
    await page.keyboard.press("Escape")

    // 批量菜单同样不该提供必然失败的「归档」。
    await page.getByLabel("选择邮件").first().click()
    await page.getByRole("button", { name: "批量操作" }).first().click()
    await page.getByRole("menu").waitFor({ timeout: 5000 })
    assert.equal(
      await page.getByRole("menuitem", { name: "归档", exact: true }).count(),
      0,
      "外部视图的批量菜单不该出现「归档」"
    )
    assert.equal(await page.getByRole("menuitem", { name: "移入回收站" }).count(), 1)
    await page.keyboard.press("Escape")

    // 回复 Gmail「已发送」里的信：self 判定必须把账号用户名算进来，
    // 否则收件人会被填成账号自己（gmail-account@example.test）。
    // 侧栏同时有本地「已发送」与外部账号下的「已发送」，取后者。
    await page.getByText("已发送", { exact: true }).nth(1).click()
    await page.getByText("发给别人的信").first().waitFor({ timeout: 10000 })
    await page.getByText("发给别人的信").first().click()
    await page.getByRole("button", { name: "回复", exact: true }).first().click()
    const toInput = page.locator('input[name="to"]').first()
    await toInput.waitFor({ timeout: 5000 })
    assert.equal(
      await toInput.inputValue(),
      "bob@example.test",
      "回复外部账号已发送里的邮件应填原收件人，而不是账号自己"
    )
    await page.keyboard.press("Escape")

    assert.deepEqual(errors, [])
    results.push({ name: "external-organize-roles", pass: true })
  } catch (e) {
    const bodyText = await page
      .evaluate(() => document.body.innerText.slice(0, 1200))
      .catch(() => "")
    results.push({
      name: "external-organize-roles",
      pass: false,
      error: e.message,
      apiCalls: apiCalls.slice(-12),
      bodyText,
    })
  } finally {
    await ctx.close()
    await browser.close()
    console.log(JSON.stringify(results.at(-1)))
    if (!results.at(-1).pass) process.exit(1)
  }
}

main()
