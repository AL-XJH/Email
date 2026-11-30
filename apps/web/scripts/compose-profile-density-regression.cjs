// 写信窗口 + 账户资料表面回归：宽度/行高/工具栏默认态/栅格对齐/移动端无溢出。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const results = []
function check(name, fn) {
  try {
    const value = fn()
    if (value === false) throw new Error("assertion failed")
    results.push({ name, pass: true })
  } catch (error) {
    results.push({ name, pass: false, error: error.message })
  }
}
function json(route, body) {
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
}

const permissions = ["mail.access", "mail.messages.read", "mail.messages.send", "mail.organize"]

async function newPage(browser, width, dark) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 500 ? 844 : 1000 },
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
    if (path === "/api/me")
      return json(route, {
        user: {
          id: "u1",
          role: "admin",
          email: "admin@example.test",
          displayName: "XJH",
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
          limits: {
            maxMailboxes: 5,
            maxAttachmentMb: 25,
            smtpDailyLimit: 0,
            smtpMinuteLimit: 0,
            imapMinuteLimit: 0,
            pop3MinuteLimit: 0,
          },
          mailboxes: ["admin@example.test"],
        },
        preferences: {},
        avatarUrl: "",
      })
    if (path === "/api/public/settings")
      return json(route, {
        siteTitle: "自建邮箱",
        externalImapEnabled: false,
        turnstileEnabled: false,
      })
    if (path === "/api/mail/mailboxes")
      return json(route, {
        items: [
          {
            id: "mbx1",
            address: "xjh@example.test",
            displayName: "XJH",
            isPrimary: true,
            quotaBytes: 2147483648,
            usedBytes: 165064704,
          },
        ],
      })
    if (path === "/api/mail/folders")
      return json(route, {
        items: [{ id: "f1", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 }],
      })
    if (path === "/api/mail/labels" || path === "/api/mail/messages")
      return json(route, { items: [] })
    if (path === "/api/me/stats/full")
      return json(route, {
        totals: {
          messages: 52,
          unread: 5,
          starred: 3,
          storageBytes: 165064704,
          quotaBytes: 2147483648,
        },
        byFolder: [],
        byMonth: [],
        topSenders: [],
      })
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  return { ctx, page }
}

async function composeChecks(browser) {
  const { ctx, page } = await newPage(browser, 1440, false)
  await page.goto(base + "/", { waitUntil: "networkidle", timeout: 30000 })
  await page.getByRole("button", { name: "写邮件" }).first().click()
  await page.waitForSelector('input[name="to"]')
  await page.waitForTimeout(350)
  const geom = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const rect = (el) => el.getBoundingClientRect()
    const fieldRows = [...dialog.querySelectorAll("label")]
      .filter((label) =>
        ["发件邮箱", "收件人", "主　题", "主题"].includes(label.textContent.trim())
      )
      .map((label) => Math.round(rect(label.parentElement).height))
    const undo = [...dialog.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "撤销"
    )
    const toolbar = undo?.parentElement
    const body = dialog.querySelector(".ProseMirror")
    return {
      width: Math.round(rect(dialog).width),
      fieldRows,
      toolbarHeight: toolbar ? Math.round(rect(toolbar).height) : 0,
      bodyWidth: body ? Math.round(rect(body).width) : 0,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  check("compose-width-1024", () => geom.width >= 1000 && geom.width <= 1040)
  check(
    "compose-field-rows-48",
    () => geom.fieldRows.length >= 3 && geom.fieldRows.every((height) => Math.abs(height - 48) <= 2)
  )
  check("compose-toolbar-single-row", () => geom.toolbarHeight > 0 && geom.toolbarHeight <= 48)
  check(
    "compose-body-fills-dialog",
    () => geom.bodyWidth >= geom.width - 16 && geom.bodyWidth <= geom.width
  )
  check("compose-no-horizontal-overflow", () => geom.overflow <= 0)
  const formatVisibleBefore = await page.getByRole("button", { name: "加粗", exact: true }).count()
  await page.getByRole("button", { name: "格式", exact: true }).click()
  await page.waitForTimeout(250)
  const formatVisibleAfter = await page.getByRole("button", { name: "加粗", exact: true }).count()
  check("compose-format-collapsed-by-default", () => formatVisibleBefore === 0)
  check("compose-format-toggle-opens", () => formatVisibleAfter === 1)
  await ctx.close()

  const mobile = await newPage(browser, 390, false)
  await mobile.page.goto(base + "/", { waitUntil: "networkidle", timeout: 30000 })
  await mobile.page.getByRole("button", { name: "写邮件" }).first().click()
  await mobile.page.waitForSelector('input[name="to"]')
  await mobile.page.waitForTimeout(350)
  const mobileGeom = await mobile.page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const buttons = [...dialog.querySelectorAll("button")].filter((button) =>
      ["取消", "定时", "发送"].includes(button.textContent.trim())
    )
    return {
      dialogWidth: Math.round(dialog.getBoundingClientRect().width),
      footerHeights: buttons.map((button) => Math.round(button.getBoundingClientRect().height)),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  check("compose-mobile-full-screen", () => mobileGeom.dialogWidth === 390)
  check(
    "compose-mobile-footer-tap-targets",
    () =>
      mobileGeom.footerHeights.length === 3 &&
      mobileGeom.footerHeights.every((height) => height >= 40)
  )
  check("compose-mobile-no-horizontal-overflow", () => mobileGeom.overflow <= 0)
  await mobile.ctx.close()
}

async function profileChecks(browser) {
  const { ctx, page } = await newPage(browser, 1440, false)
  await page.goto(base + "/profile", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(600)
  const geom = await page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect()
    const title = document.querySelector("header .text-sm.font-semibold")
    const cards = [...document.querySelectorAll("main .rounded-xl")]
    const byTitle = (text) => cards.find((card) => card.textContent.includes(text))
    const cells = (card) =>
      card ? [...card.querySelectorAll(":scope > div > div.grid > div")] : []
    const quota = byTitle("账号配额")
    const usage = byTitle("使用情况")
    const account = byTitle("账户信息")
    const meta = account?.querySelector(".sm\\:grid-cols-3")
    const formInputs = account
      ? [...account.querySelectorAll("form input")].map((input) => rect(input))
      : []
    return {
      titleX: title ? Math.round(rect(title).x) : -1,
      cardX: cards.map((card) => Math.round(rect(card).x)),
      cardWidths: cards.map((card) => Math.round(rect(card).width)),
      gaps: cards
        .slice(1)
        .map((card, index) =>
          Math.round(rect(card).y - (rect(cards[index]).y + rect(cards[index]).height))
        ),
      quotaX: cells(quota).map((cell) => Math.round(rect(cell).x)),
      usageX: cells(usage).map((cell) => Math.round(rect(cell).x)),
      metaRows: meta ? new Set([...meta.children].map((cell) => Math.round(rect(cell).y))).size : 0,
      inputWidths: formInputs.map((input) => Math.round(input.width)),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  check("profile-header-aligns-with-cards", () => Math.abs(geom.titleX - geom.cardX[0]) <= 1)
  check("profile-cards-same-width", () =>
    geom.cardWidths.every((width) => Math.abs(width - 848) <= 2)
  )
  check(
    "profile-card-gaps-24",
    () => geom.gaps.length > 0 && geom.gaps.every((gap) => Math.abs(gap - 24) <= 1)
  )
  check(
    "profile-quota-usage-grid-aligned",
    () => geom.quotaX.length === 5 && JSON.stringify(geom.quotaX) === JSON.stringify(geom.usageX)
  )
  check("profile-metadata-single-row", () => geom.metaRows === 1)
  check(
    "profile-form-inputs-equal",
    () => geom.inputWidths.length === 2 && Math.abs(geom.inputWidths[0] - geom.inputWidths[1]) <= 1
  )
  check("profile-no-horizontal-overflow", () => geom.overflow <= 0)
  await ctx.close()

  const mobile = await newPage(browser, 390, false)
  await mobile.page.goto(base + "/profile", { waitUntil: "networkidle", timeout: 30000 })
  await mobile.page.waitForTimeout(600)
  const mobileGeom = await mobile.page.evaluate(() => {
    const cards = [...document.querySelectorAll("main .rounded-xl")]
    const quota = cards.find((card) => card.textContent.includes("账号配额"))
    const cells = [...quota.querySelectorAll(":scope > div > div.grid > div")]
    return {
      firstCard: cards[0]?.textContent.trim().slice(0, 6) || "",
      quotaColumns: new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().x))).size,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  check("profile-mobile-account-first", () => mobileGeom.firstCard.startsWith("账户信息"))
  check("profile-mobile-quota-two-columns", () => mobileGeom.quotaColumns === 2)
  check("profile-mobile-no-horizontal-overflow", () => mobileGeom.overflow <= 0)
  await mobile.ctx.close()
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  await composeChecks(browser)
  await profileChecks(browser)
  await browser.close()
  for (const result of results) console.log(JSON.stringify(result))
  const failed = results.filter((result) => !result.pass)
  console.log(`${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exit(1)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
