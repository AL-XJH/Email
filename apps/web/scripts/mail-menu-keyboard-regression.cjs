// 键盘可达性回归：自绘上下文菜单打开后焦点必须进菜单，方向键可移动，
// Esc 关闭并把焦点还给触发元素；「更多操作」用 Enter 触发时菜单不能钉在左上角；
// 标签排序在编辑模式下要有可点/可键盘操作的上下移按钮（替代 HTML5 拖拽）。
// 全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_kbd"
const A = "mail_kbd_a"
const B = "mail_kbd_b"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.settings"]

function row(id, subject, receivedAt) {
  return {
    id,
    subject,
    snippet: subject,
    size: 1024,
    from: "Sender <sender@example.test>",
    to: ["a@example.test"],
    cc: [],
    receivedAt,
    isStarred: false,
    flags: { seen: true, flagged: false },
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
  const reorderCalls = []
  const inbox = [row(A, "alpha", "2026-01-02T00:00:00Z"), row(B, "beta", "2026-01-01T00:00:00Z")]
  const folders = [
    { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 2, unreadCount: 0 },
    { id: "fld_archive", name: "Archive", role: "archive", totalCount: 0, unreadCount: 0 },
  ]
  const labels = [
    { id: "lb_work", name: "工作", color: "#2563eb", sortOrder: 1 },
    { id: "lb_bill", name: "账单", color: "#16a34a", sortOrder: 2 },
  ]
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
    if (p === "/api/mail/folders") return json(200, { items: folders })
    if (p === "/api/mail/labels/reorder") {
      reorderCalls.push(JSON.parse(req.postData() || "{}"))
      return json(200, { ok: true })
    }
    if (p === "/api/mail/labels") return json(200, { items: labels })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: inbox.length, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages")
      return json(200, { items: inbox, total: inbox.length, page: 1, pageSize: 30 })
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").pop()
      const item = inbox.find((m) => m.id === id)
      return json(200, {
        ...(item || row(id, "x", "2026-01-01T00:00:00Z")),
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
  const activeMenuItemText = () =>
    page.evaluate(() => {
      const el = document.activeElement
      return {
        role: el ? el.getAttribute("role") : null,
        text: el ? (el.textContent || "").trim() : "",
        label: el ? el.getAttribute("aria-label") : null,
      }
    })
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector('[aria-label="Sender alpha"]', { timeout: 20000 })

    await record("row-shift-f10-focuses-first-menuitem", async () => {
      const rowEl = page.locator('[aria-label="Sender alpha"]').first()
      await rowEl.focus()
      await page.keyboard.press("Shift+F10")
      const menu = page.locator('[role="menu"]').first()
      await menu.waitFor({ timeout: 5000 })
      const active = await activeMenuItemText()
      assert.equal(active.role, "menuitem", "菜单打开后焦点必须在菜单项上，实际：" + JSON.stringify(active))
      assert.match(active.text, /打开邮件/, "第一项应是「打开邮件」")
      assert.equal(await menu.getAttribute("aria-label"), "邮件操作", "菜单要有可访问名称")
    })

    await record("arrow-keys-move-between-menu-items", async () => {
      await page.keyboard.press("ArrowDown")
      let active = await activeMenuItemText()
      assert.match(active.text, /回复/, "ArrowDown 后应聚焦第二项「回复」，实际：" + active.text)
      await page.keyboard.press("ArrowUp")
      active = await activeMenuItemText()
      assert.match(active.text, /打开邮件/, "ArrowUp 应回到第一项")
      await page.keyboard.press("End")
      active = await activeMenuItemText()
      assert.match(active.text, /删除/, "End 应聚焦最后一项")
    })

    await record("escape-closes-and-restores-focus", async () => {
      await page.keyboard.press("Escape")
      await page.waitForFunction(() => !document.querySelector('[role="menu"]'))
      const focused = await page.evaluate(() => {
        const el = document.activeElement
        return el ? el.getAttribute("aria-label") : null
      })
      assert.equal(focused, "Sender alpha", "关闭后焦点应回到打开菜单的行，实际：" + focused)
    })

    await record("keyboard-activated-more-button-anchors-menu", async () => {
      const more = page.locator('button[aria-label="更多操作"]').first()
      await more.focus()
      await page.keyboard.press("Enter")
      const menu = page.locator('[role="menu"]').first()
      await menu.waitFor({ timeout: 5000 })
      assert.equal(await menu.getAttribute("aria-label"), "邮件操作", "菜单要有可访问名称")
      const box = await menu.boundingBox()
      assert.ok(box, "菜单应可见")
      assert.ok(box.x > 100, "菜单不应被钉在左上角，x=" + box.x)
      assert.ok(box.y > 8, "菜单不应被钉在左上角，y=" + box.y)
      await page.keyboard.press("Escape")
    })

    await record("sidebar-menu-keyboard-focus", async () => {
      const inbox = page.getByRole("button", { name: /收件箱/ }).first()
      await inbox.focus()
      await page.keyboard.press("Shift+F10")
      const menu = page.locator('[role="menu"]').first()
      await menu.waitFor({ timeout: 5000 })
      const active = await activeMenuItemText()
      assert.equal(active.role, "menuitem", "侧栏菜单焦点应在菜单项上，实际：" + JSON.stringify(active))
      assert.match(active.text, /打开/, "侧栏第一项应是「打开」")
      assert.equal(await menu.getAttribute("aria-label"), "文件夹操作", "侧栏菜单要有可访问名称")
      await page.keyboard.press("Escape")
      await page.waitForFunction(() => !document.querySelector('[role="menu"]'))
    })

    await record("label-reorder-buttons-work-without-drag", async () => {
      await page.locator('button[aria-label="标签排序"]').click()
      const down = page.locator('button[aria-label="下移标签 工作"]')
      await down.waitFor({ timeout: 5000 })
      await down.click()
      await page.waitForFunction(() => true)
      await new Promise((r) => setTimeout(r, 300))
      assert.equal(reorderCalls.length, 1, "点「下移」应发出一次 reorder 请求")
      assert.deepEqual(
        reorderCalls[0].labelIds,
        ["lb_bill", "lb_work"],
        "下移后顺序应为 账单、工作，实际：" + JSON.stringify(reorderCalls[0])
      )
    })

    assert.deepEqual(errors, [], "页面不应有未捕获异常：" + errors.join("; "))
  } catch (e) {
    results.push({ name: "setup", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    const failed = results.filter((item) => !item.pass)
    if (failed.length > 0 || results.length === 0) process.exit(1)
  }
}

main()
