// 收件规则 / 管理端移动密度 / 写信收件人控件 回归。
// 断言的是布局与视觉语义，不依赖真实后端：所有 /api 均由 Playwright mock。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const results = []
async function check(name, fn) {
  try {
    const value = await fn()
    if (value === false) throw new Error("assertion failed")
    results.push({ name, pass: true, value })
  } catch (error) {
    results.push({ name, pass: false, error: error.message })
  }
}
function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
}

const permissions = [
  "mail.access",
  "mail.messages.read",
  "mail.messages.send",
  "mail.organize",
  "mail.rules.manage",
  "mail.labels.manage",
  "admin.overview.view",
  "admin.users.view",
  "admin.users.create",
  "admin.users.update",
  "admin.users.delete",
  "admin.mailboxes.view",
  "admin.mailboxes.create",
  "admin.mailboxes.update",
  "admin.mailboxes.delete",
  "admin.domains.view",
  "admin.permission_groups.view",
  "admin.settings.view",
  "admin.settings.update",
]
const user = {
  id: "u1",
  role: "admin",
  email: "xjh@example.test",
  displayName: "XJH",
  permissions,
  permissionGroupIds: [],
  permissionGroups: [],
  disabled: false,
  protected: true,
  twoFactorEnabled: true,
  mailboxCount: 1,
  mailboxes: ["xjh@example.test"],
  mailboxQuotaBonus: 0,
  mailboxesCreatedTotal: 2,
  createdAt: "2025-10-02T10:00:00Z",
  limits: {
    maxMailboxes: 5,
    maxAttachmentMb: 25,
    smtpDailyLimit: 0,
    smtpMinuteLimit: 0,
    imapMinuteLimit: 0,
    pop3MinuteLimit: 0,
  },
}
const box = {
  id: "mbx1",
  address: "xjh@example.test",
  displayName: "XJH",
  isPrimary: true,
  quotaBytes: 2147483648,
  usedBytes: 165064704,
  userId: "u1",
  userEmail: "xjh@example.test",
  quotaMb: 2048,
  status: "active",
  createdAt: "2025-10-02T10:00:00Z",
}
const rules = [
  {
    id: "r1",
    mailboxId: "mbx1",
    name: "账单归档",
    matchMode: "all",
    conditions: [{ field: "subject", operator: "contains", value: "invoice" }],
    actions: [{ type: "label", value: "账单" }, { type: "archive" }],
    applyToExisting: false,
    stopProcessing: true,
    fromContains: "",
    subjectContains: "invoice",
    action: "archive",
    enabled: true,
    createdAt: "2025-10-03T10:00:00Z",
  },
  {
    id: "r2",
    mailboxId: "",
    name: "合作方重要来信",
    matchMode: "any",
    conditions: [
      { field: "from", operator: "contains", value: "@partner.test" },
      { field: "subject", operator: "contains", value: "合同" },
    ],
    actions: [{ type: "star" }, { type: "telegram" }],
    applyToExisting: true,
    stopProcessing: false,
    fromContains: "",
    subjectContains: "",
    action: "star",
    enabled: true,
    createdAt: "2025-10-04T10:00:00Z",
  },
  {
    id: "r3",
    mailboxId: "mbx1",
    name: "营销邮件周清",
    matchMode: "all",
    conditions: [{ field: "body", operator: "contains", value: "退订" }],
    actions: [{ type: "trash" }],
    applyToExisting: false,
    stopProcessing: false,
    fromContains: "",
    subjectContains: "",
    action: "trash",
    enabled: false,
    createdAt: "2025-10-05T10:00:00Z",
  },
]
const telegram = {
  available: true,
  configured: true,
  tokenSet: true,
  botUsername: "xjh_mail_bot",
  chatId: "-1001234567890",
  enabled: true,
  lastDeliveredAt: "2025-12-01T06:00:00Z",
}
const forwards = [
  {
    id: "f1",
    email: "backup@example.test",
    verified: true,
    verifiedAt: "2025-10-06T10:00:00Z",
    createdAt: "2025-10-06T09:00:00Z",
  },
  {
    id: "f2",
    email: "pending@example.test",
    verified: false,
    expiresAt: "2025-12-01T10:00:00Z",
    createdAt: "2025-12-01T08:00:00Z",
  },
]
const users = [
  user,
  {
    ...user,
    id: "u2",
    role: "user",
    email: "teammate@example.test",
    displayName: "林晚",
    permissions: [],
    permissionGroupIds: ["g1"],
    permissionGroups: [{ id: "g1", name: "运维", permissions: [] }],
    protected: false,
    twoFactorEnabled: false,
    mailboxCount: 1,
    mailboxes: ["info@example.test"],
  },
  {
    ...user,
    id: "u3",
    role: "user",
    email: "guest@example.test",
    displayName: "",
    permissions: [],
    permissionGroupIds: [],
    permissionGroups: [],
    protected: false,
    disabled: true,
    twoFactorEnabled: false,
    mailboxCount: 0,
    mailboxes: [],
  },
]

async function makeContext(browser, width, dark) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 500 ? 844 : 1000 },
    isMobile: width < 500,
    hasTouch: width < 500,
  })
  await ctx.addInitScript((isDark) => {
    try {
      localStorage.setItem("lanqin:theme", isDark ? "dark" : "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx1")
    } catch {}
  }, dark)
  await ctx.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (path === "/api/me") return json(route, { user, preferences: {}, avatarUrl: "" })
    if (path === "/api/public/settings")
      return json(route, { siteTitle: "自建邮箱", externalImapEnabled: true, turnstileEnabled: false })
    if (path === "/api/mail/mailboxes" || path === "/api/admin/mailboxes")
      return json(route, { items: [box] })
    if (path === "/api/mail/folders")
      return json(route, {
        items: [{ id: "f1", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 1 }],
      })
    if (path === "/api/mail/labels") return json(route, { items: [] })
    if (path === "/api/mail/messages")
      return json(route, { items: [], total: 0, page: 0, pageSize: 30 })
    if (path === "/api/me/rules") return json(route, { items: rules })
    if (path === "/api/me/telegram") return json(route, telegram)
    if (path === "/api/me/forward-addresses") return json(route, { items: forwards })
    if (path === "/api/me/stats" || path === "/api/me/stats/full")
      return json(route, {
        totals: { messages: 1, unread: 1, starred: 0, storageBytes: 1, quotaBytes: 2 },
        byFolder: [],
        byMonth: [],
        topSenders: [],
      })
    if (path === "/api/admin/overview")
      return json(route, {
        users: 3,
        activeUsers: 2,
        domains: 1,
        mailboxes: 1,
        activeMailboxes: 1,
        aliases: 0,
        messages: 1,
        unreadMessages: 1,
        storageBytes: 1,
      })
    if (path === "/api/admin/users") return json(route, { items: users })
    if (path === "/api/admin/domains") return json(route, { items: [] })
    if (path === "/api/admin/permission-groups") return json(route, { items: [], catalog: [] })
    if (path === "/api/admin/settings")
      return json(route, {
        siteTitle: "自建邮箱",
        publicHostname: "mail.example.test",
        smtpHost: "127.0.0.1",
        smtpPort: 25,
      })
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  return { ctx, page }
}

async function rulesChecks(browser, width, dark) {
  const { ctx, page } = await makeContext(browser, width, dark)
  await page.goto(base + "/profile?tab=rules", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(350)
  const suffix = `${width}${dark ? "-dark" : ""}`

  await check(`规则列表是第一个模块 ${suffix}`, () =>
    page.evaluate(() => {
      const y = (text) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
        let node
        while ((node = walker.nextNode())) {
          if (node.childElementCount === 0 && node.textContent.trim() === text)
            return node.getBoundingClientRect().top
        }
        return Infinity
      }
      const firstRule = y("账单归档")
      return firstRule < y("转发邮箱验证") && y("转发邮箱验证") < y("Telegram 通知")
    })
  )

  await check(`新建规则在列表卡片头部 ${suffix}`, () =>
    page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) =>
        b.textContent.includes("新建规则")
      )
      const rule = [...document.querySelectorAll("div")].find(
        (d) => d.childElementCount === 0 && d.textContent.trim() === "账单归档"
      )
      if (!btn || !rule) return false
      const a = btn.getBoundingClientRect()
      const b = rule.getBoundingClientRect()
      return a.top < b.top && a.top > b.top - 80
    })
  )

  const rowInfo = await page.evaluate(() => {
    const names = ["账单归档", "合作方重要来信", "营销邮件周清"]
    return names.map((name) => {
      const el = [...document.querySelectorAll("div")].find(
        (d) => d.childElementCount === 0 && d.textContent.trim() === name
      )
      if (!el) return { height: 0, statusX: -1, statusW: 0, deleteX: -1, text: "" }
      const row = el.closest(".grid")
      if (!row) return { height: 0, statusX: -1, statusW: 0, deleteX: -1, text: "" }
      const r = row.getBoundingClientRect()
      const badge = row.children[1].getBoundingClientRect()
      const del = row.querySelector("button").getBoundingClientRect()
      return {
        height: Math.round(r.height),
        statusX: Math.round(badge.x),
        statusW: Math.round(badge.width),
        deleteX: Math.round(del.x),
        text: row.textContent,
      }
    })
  })

  await check(`三条规则行等高 ${suffix}`, () => {
    const heights = rowInfo.map((r) => r.height)
    return Math.max(...heights) - Math.min(...heights) <= 1
  })
  await check(`每条规则有独立的条件/动作标签 ${suffix}`, () =>
    rowInfo.every((r) => r.text.includes("条件") && r.text.includes("动作"))
  )
  await check(`动作文案无重复前缀 ${suffix}`, () =>
    rowInfo.every((r) => !r.text.includes("动作 动作") && (r.text.match(/动作/g) || []).length === 1)
  )
  await check(`状态徽章左缘对齐 ${suffix}`, () => {
    const xs = rowInfo.map((r) => r.statusX)
    return Math.max(...xs) - Math.min(...xs) <= 1
  })
  await check(`删除按钮右缘对齐 ${suffix}`, () => {
    const xs = rowInfo.map((r) => r.deleteX)
    return Math.max(...xs) - Math.min(...xs) <= 1
  })

  const del = page.getByRole("button", { name: /删除规则/ }).first()
  let before = ""
  let after = ""
  if ((await del.count()) > 0) {
    before = await del.evaluate((el) => getComputedStyle(el).color)
    after = before
    if (width > 500) {
      await del.hover()
      await page.waitForTimeout(260)
      after = await del.evaluate((el) => getComputedStyle(el).color)
    }
  }
  await check(`删除图标默认非红色、hover 才转红 ${suffix}`, () => {
    if (!before) return false
    const rgb = (v) => v.match(/\d+/g).slice(0, 3).map(Number)
    const [br, bg, bb] = rgb(before)
    const [ar, ag, ab] = rgb(after)
    const neutral = br <= bg + 40 && br <= bb + 40
    const reddish = width > 500 ? ar - ag > 60 && ar - bb > 60 : true
    return neutral && reddish
  })

  const pendingLocator = page.locator("text=等待验证").first()
  let pending = ""
  if ((await pendingLocator.count()) > 0) {
    pending = await pendingLocator.evaluate((el) => el.className)
  }
  await check(`等待验证是警告语义色 ${suffix}`, () => pending.includes("amber"))

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  await check(`收件规则无横向溢出 ${suffix}`, () => overflow <= 0)

  if (width === 390 && !dark) {
    const namesPresent = await page.evaluate(() =>
      ["账单归档", "合作方重要来信", "营销邮件周清"].every((name) =>
        document.body.textContent.includes(name)
      )
    )
    await check("移动端规则行仍完整渲染 3 条", () => namesPresent)
  }
  await ctx.close()
}

async function adminChecks(browser) {
  const { ctx, page } = await makeContext(browser, 390, false)
  await page.goto(base + "/admin?section=users", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(350)

  await check("管理端移动端不重复页面大标题", () =>
    page.evaluate(() => {
      const h1 = document.querySelector("main h1")
      return !h1 || h1.getBoundingClientRect().height === 0
    })
  )
  await check("顶栏仍显示当前模块名", () =>
    page.evaluate(() => document.body.textContent.includes("用户"))
  )

  const stats = await page.evaluate(() =>
    [...document.querySelectorAll("main .auto-rows-fr > div")].map((el) =>
      Math.round(el.getBoundingClientRect().height)
    )
  )
  await check("四张统计卡等高", () => stats.length === 4 && Math.max(...stats) - Math.min(...stats) <= 1)

  const geo = await page.evaluate(() => {
    const input = document.querySelector('input[aria-label*="搜索用户"]')
    const status = [...document.querySelectorAll('[role="status"]')].find((el) =>
      el.textContent.includes("位用户")
    )
    const combos = [...document.querySelectorAll('[role="combobox"]')].map((el) => ({
      y: Math.round(el.getBoundingClientRect().top),
      text: el.textContent.trim(),
    }))
    const firstCard = document.querySelector(".md\\:hidden > div")
    const center = (el) => {
      const r = el.getBoundingClientRect()
      return r.top + r.height / 2
    }
    return {
      searchCenter: Math.round(center(input)),
      statusCenter: Math.round(center(status)),
      combos,
      firstCard: Math.round(firstCard.getBoundingClientRect().top),
      permissionsLabel: document.body.textContent.includes("权限组"),
    }
  })
  await check("搜索与计数同一行", () => Math.abs(geo.searchCenter - geo.statusCenter) <= 4)
  await check("三个筛选项各占一行节奏（角色/状态并排）", () => {
    const [role, state, security] = geo.combos
    return (
      geo.combos.length === 3 &&
      Math.abs(role.y - state.y) <= 1 &&
      security.y > role.y &&
      security.text.includes("双因素")
    )
  })
  await check("用户列表在首屏 560px 内出现", () => geo.firstCard < 560)
  await check("权限组有显式标签", () => geo.permissionsLabel)

  await page.goto(base + "/admin?section=mailboxes", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(300)
  const mail = await page.evaluate(() => ({
    title: document.body.textContent.includes("邮箱列表"),
    owner: document.body.textContent.includes("归属 · xjh@example.test"),
    text: document.body.textContent,
  }))
  await check("邮箱卡片标题不与顶栏重复", () => mail.title && !mail.text.includes("邮箱账号管理"))
  await check("邮箱归属行有标签", () => mail.owner)
  await ctx.close()
}

async function composeChecks(browser) {
  const { ctx, page } = await makeContext(browser, 390, false)
  await page.goto(base + "/", { waitUntil: "networkidle", timeout: 30000 })
  await page.getByRole("button", { name: "写邮件" }).first().click()
  await page.waitForSelector('input[name="to"]')
  await page.waitForTimeout(300)

  const to = page.locator('input[name="to"]')
  await check("收件人占位文案已收短", async () => {
    const placeholder = await to.getAttribute("placeholder")
    return placeholder === "邮箱地址，多个用逗号分隔"
  })

  const cc = page.getByRole("button", { name: "抄送", exact: true })
  const bcc = page.getByRole("button", { name: "密送", exact: true })
  const white = await cc.evaluate((el) => getComputedStyle(el).backgroundColor)
  await cc.click()
  await bcc.click()
  await page.waitForTimeout(300)
  const active = await cc.evaluate((el) => ({
    pressed: el.getAttribute("aria-pressed"),
    bg: getComputedStyle(el).backgroundColor,
    shadow: getComputedStyle(el).boxShadow,
  }))
  await check("抄送按钮有开关语义", () => active.pressed === "true")
  await check("抄送激活态与白底可区分", () => {
    const transparent = /rgba?\(0, 0, 0, 0\)/.test(active.bg)
    return !transparent && active.bg !== white
  })
  await check("抄送激活态带发丝边框", () => active.shadow.includes("inset"))

  const form = await page.evaluate(() => {
    const ccToggle = [...document.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === "抄送"
    )
    const bccToggle = [...document.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === "密送"
    )
    const sep = document.querySelector('span[aria-hidden="true"].w-px')
    const checkbox = document.querySelector("#compose-send-separately")
    if (!ccToggle || !bccToggle || !sep || !checkbox) return null
    const a = bccToggle.getBoundingClientRect()
    const b = sep.getBoundingClientRect()
    const c = checkbox.getBoundingClientRect()
    return {
      sepWidth: Math.round(b.width),
      sepHeight: Math.round(b.height),
      ordered: b.left > a.right - 1 && c.left > b.right,
      overflow:
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  await check("密送与分别发送之间有 1px 分隔", () => form && form.sepWidth <= 2 && form.sepHeight >= 8)
  await check("分隔线位于密送与分别发送之间", () => form.ordered)
  await check("390 写信无横向溢出", () => form.overflow <= 0)
  await ctx.close()
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--force-color-profile=srgb"],
  })
  await rulesChecks(browser, 1440, false)
  await rulesChecks(browser, 390, false)
  await rulesChecks(browser, 390, true)
  await adminChecks(browser)
  await composeChecks(browser)
  await browser.close()

  const failed = results.filter((r) => !r.pass)
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.name}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
