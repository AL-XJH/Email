// 内嵌图（cid:）回归：后端保留 cid 引用 + 详情带 contentId，阅读器把
// <img src="cid:…"> 换成附件接口的 ?inline=1 地址，图片必须真的显示；
// 远程图片仍然在用户点「显示远程图片」之前一个请求都不发。
// 红：.207 及更早（cid 引用被后端删掉 / 前端不映射，永远碎图）；绿：本次构建。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18102"
const MB = "mbx_inline"
const permissions = ["mail.read", "mail.send", "mail.organize"]
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
)

const message = {
  id: "m_inline",
  subject: "inline logo",
  snippet: "Hello inline",
  size: 2048,
  from: "Sender <sender@example.test>",
  to: ["a@example.test"],
  cc: [],
  receivedAt: "2026-01-02T00:00:00Z",
  isStarred: false,
  isRead: true,
  flags: { seen: true, flagged: false },
  hasAttachments: true,
  folder: "Inbox",
  labels: [],
  bodyHtml:
    '<p>Hello inline</p><img src="cid:logo@example.test" alt="logo">' +
    '<img src="cid:remote-only@example.test" alt="remote-only">' +
    '<a href="cid:logo@example.test">参见附件</a>' +
    '<img src="https://tracker.example.test/pixel.png" alt="tracker">',
  bodyText: "Hello inline",
  attachments: [
    {
      id: "att_logo",
      messageId: "m_inline",
      filename: "attachment.bin",
      contentType: "image/png",
      sizeBytes: PNG.length,
      createdAt: "2026-01-02T00:00:00Z",
      contentId: "logo@example.test",
    },
  ],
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
  const imageRequests = []
  const remoteRequests = []
  const drafts = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/mail/drafts" || p.startsWith("/api/mail/drafts/")) {
      if (req.method() === "POST" && req.postDataJSON()) drafts.push(req.postDataJSON())
      return json(200, { id: "draft-inline" })
    }
    if (p === "/api/mail/attachments/att_logo") {
      imageRequests.push(url.search)
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG })
    }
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
        preferences: { showRemoteImages: false },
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
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/starred") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/mail/messages") {
      const items = [{ ...message }]
      delete items[0].bodyHtml
      delete items[0].bodyText
      delete items[0].attachments
      return json(200, { items, total: 1, page: 1, pageSize: 30 })
    }
    if (p === `/api/mail/messages/${message.id}`) return json(200, message)
    return json(200, { items: [] })
  })
  await ctx.route("https://tracker.example.test/**", async (route) => {
    remoteRequests.push(route.request().url())
    return route.abort()
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector('[aria-label="Sender inline logo"]', { timeout: 20000 })
    await page.locator('[aria-label="Sender inline logo"]').first().click()
    await page.waitForSelector("iframe[sandbox]", { timeout: 20000 })

    await record("cid-image-is-mapped-to-inline-attachment", async () => {
      const frame = page.locator("iframe[sandbox]").first()
      const frameHandle = await frame.elementHandle()
      const contentFrame = await frameHandle.contentFrame()
      assert.ok(contentFrame, "iframe content frame unavailable")
      await contentFrame.waitForSelector('img[alt="logo"]', { timeout: 10000 })
      // 图片真的解码成功才算显示：src 改对但 404/CSP 拦截同样会碎图。
      await contentFrame.waitForFunction(
        () => {
          const img = document.querySelector('img[alt="logo"]')
          return img && img.complete && img.naturalWidth > 0
        },
        null,
        { timeout: 10000 }
      )
      const info = await contentFrame.evaluate(() => {
        const img = document.querySelector('img[alt="logo"]')
        const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')
        return {
          src: img.getAttribute("src"),
          width: img.naturalWidth,
          csp: csp ? csp.getAttribute("content") : "",
        }
      })
      assert.match(info.src, /^\/api\/mail\/attachments\/att_logo\?inline=1$/, `src=${info.src}`)
      assert.ok(info.width > 0, `naturalWidth=${info.width}`)
      assert.ok(info.csp.includes("'self'"), `CSP 未允许本站内嵌图: ${info.csp}`)
      assert.ok(
        imageRequests.includes("?inline=1"),
        `附件接口未收到 inline 请求: ${JSON.stringify(imageRequests)}`
      )
    })

    await record("unresolved-cid-stays-inert", async () => {
      const frameHandle = await page.locator("iframe[sandbox]").first().elementHandle()
      const contentFrame = await frameHandle.contentFrame()
      const src = await contentFrame.evaluate(
        () => document.querySelector('img[alt="remote-only"]')?.getAttribute("src") || ""
      )
      assert.equal(src, "cid:remote-only@example.test", "没有对应附件的 cid 不应被改写")
    })

    await record("remote-images-stay-blocked", async () => {
      assert.deepEqual(remoteRequests, [], "用户未允许远程图片时不应请求 tracker")
      const button = page.getByRole("button", { name: "显示远程图片" })
      await button.waitFor({ timeout: 5000 })
    })

    await record("reply-quote-does-not-ship-cid-references", async () => {
      await page.locator('[aria-label="Sender inline logo"]').first().click({ button: "right" })
      await page.getByRole("menu").getByRole("menuitem", { name: "回复", exact: true }).click()
      await page.getByRole("dialog").locator("input[name=subject]").waitFor({ timeout: 10000 })
      await page.locator(".ProseMirror").click()
      await page.keyboard.type("reply body")
      const deadline = Date.now() + 9000
      while (drafts.length === 0 && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 250))
      assert.ok(drafts.length > 0, "reply draft was not autosaved")
      const html = drafts[0].html || ""
      assert.ok(!html.includes("cid:"), "引用块把 cid: 带进了出站正文")
      assert.ok(html.includes("Hello inline"), "引用正文丢失")
      // 只摘 src、不删整颗 <img>：纯图片邮件/表格 spacer 删掉就是一片空白，
      // 留占位时 alt 还在。
      assert.ok(
        /alt="logo"/.test(html),
        "引用块应保留内嵌图占位（只清 src），整颗删除会让纯图片邮件变成空白"
      )
      // cid: 链接保留文字、去掉打不开的地址。
      assert.ok(html.includes("参见附件"), "引用块丢了 cid 链接的文字")
      await page.getByRole("button", { name: "取消", exact: true }).click()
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
