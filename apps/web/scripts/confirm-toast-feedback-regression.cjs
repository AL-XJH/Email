// 反馈层回归：全局过渡节奏 + 破坏性确认弹窗语气 + Toast 表面层级
// 1) 所有 Tailwind transition 默认 200ms / ease-out-quart（不再各用一套缓冲）
// 2) destructive 确认弹窗有红色三角瓦片，标题仍在可访问 DialogTitle 中，390 下居中
// 3) Toast 表面用 --card（浮起卡片），描述降为 muted；错误 toast 的标题/描述仍是两档
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node confirm-toast-feedback-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const permissions = [
  "admin.overview.view",
  "admin.users.view",
  "admin.users.update",
  "admin.users.reset_password",
  "admin.permission_groups.view",
  "admin.domains.view",
  "admin.dns.view",
  "admin.mailboxes.view",
  "admin.aliases.view",
  "admin.messages.view",
  "admin.settings.view",
]
const users = Array.from({ length: 4 }, (_, i) => ({
  id: `u${i + 1}`,
  email: `user${i + 1}@example.test`,
  displayName: `User ${i + 1}`,
  role: i === 0 ? "admin" : "user",
  disabled: false,
  twoFactorEnabled: false,
  protected: i === 0,
  mailboxCount: 1,
  mailboxes: [`user${i + 1}@example.test`],
  permissionGroups: [],
  permissionGroupIds: [],
  createdAt: "2026-01-01T00:00:00Z",
}))

const delay = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, label, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    const value = await fn()
    if (value) return value
    await delay(50)
  }
  throw new Error(label)
}

// Chrome 把半透明色算成 oklab/color-mix，统一栅格化成 sRGB
const toRgba = (page, cssColor) =>
  page.evaluate((color) => {
    const c = document.createElement("canvas")
    c.width = c.height = 1
    const ctx = c.getContext("2d")
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const d = ctx.getImageData(0, 0, 1, 1).data
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }
  }, cssColor)

async function newPage(browser, width, dark) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 } })
  await ctx.addInitScript((d) => {
    try {
      localStorage.setItem("lanqin:theme", d ? "dark" : "light")
    } catch {}
  }, dark)
  const errors = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    const p = u.pathname
    const json = (s, b) =>
      route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(b) })
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return json(200, {
        user: {
          id: "u9",
          role: "admin",
          email: "admin@example.test",
          displayName: "Admin",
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
          mailboxes: ["admin@example.test"],
        },
        preferences: {},
        avatarUrl: "",
      })
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", externalImapEnabled: false, turnstileEnabled: false })
    if (p === "/api/admin/overview")
      return json(200, {
        users: 4,
        activeUsers: 4,
        domains: 1,
        mailboxes: 4,
        activeMailboxes: 4,
        aliases: 0,
        messages: 12,
        unreadMessages: 2,
        storageBytes: 1024,
      })
    if (p === "/api/admin/users" && req.method() === "GET") return json(200, { items: users })
    if (p.startsWith("/api/admin/users/") && req.method() !== "GET")
      return json(500, { error: "synthetic failure" })
    if (p === "/api/admin/permission-groups") return json(200, { items: [], catalog: [] })
    if (p === "/api/admin/domains") return json(200, { items: [] })
    if (p === "/api/admin/mailboxes" || p === "/api/admin/aliases") return json(200, { items: [] })
    if (p === "/api/admin/settings")
      return json(200, {
        siteTitle: "回归",
        publicHostname: "mail.example.test",
        publicBaseUrl: "https://mail.example.test",
        smtpHost: "127.0.0.1",
        smtpPort: 25,
      })
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(String(e)))
  await page.goto(base + "/admin?section=users", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(500)
  return { ctx, page, errors }
}

async function run(width, dark) {
  const out = []
  const browser = global.__browser
  const { ctx, page, errors } = await newPage(browser, width, dark)
  const tag = `${width}${dark ? "-dark" : ""}`

  // 1) 全局过渡节奏
  const motion = await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll("button")).find((el) =>
      el.textContent.includes("用户")
    )
    const input = document.querySelector("input")
    const el = button || input
    if (!el) return null
    const s = getComputedStyle(el)
    return { duration: s.transitionDuration, timing: s.transitionTimingFunction }
  })
  assert.ok(motion, "找不到可测的按钮/输入框")
  assert.equal(motion.duration, "0.2s", `${tag} 过渡时长应为 200ms，实际 ${motion.duration}`)
  assert.equal(
    motion.timing,
    "cubic-bezier(0.22, 1, 0.36, 1)",
    `${tag} 过渡缓动应为 ease-out-quart，实际 ${motion.timing}`
  )
  out.push({ name: `${tag} 全局过渡 200ms + ease-out-quart`, pass: true })
  console.log("step motion", tag)

  // 2) 破坏性确认弹窗
  const statusBtn = await until(
    () =>
      page
        .locator('button[aria-label^="停用用户："]:visible:not([disabled])')
        .first()
        .elementHandle(),
    "找不到可用的行内停用按钮"
  )
  await statusBtn.click()
  console.log("step dialog-open", tag)
  const dialog = page.locator('[role="dialog"]').first()
  await dialog.waitFor({ state: "visible" })
  await page.waitForTimeout(450) // 等 zoom-in-95 入场动画结束再量盒模型
  const dialogText = await dialog.innerText()
  assert.match(dialogText, /确认停用用户/, `${tag} 弹窗标题不对：${dialogText.slice(0, 40)}`)
  const icon = await dialog.locator("svg.lucide-triangle-alert").first().elementHandle()
  assert.ok(icon, `${tag} 破坏性弹窗缺少警示图标`)
  const tile = await page.evaluate((el) => {
    const box = el.closest("span")
    if (!box) return null
    const s = getComputedStyle(box)
    const r = box.getBoundingClientRect()
    return { bg: s.backgroundColor, color: s.color, w: Math.round(r.width), h: Math.round(r.height) }
  }, icon)
  assert.ok(tile, `${tag} 警示图标没有瓦片容器`)
  assert.equal(tile.w, 32, `${tag} 警示瓦片应为 32px，实际 ${tile.w}`)
  assert.equal(tile.h, 32, `${tag} 警示瓦片应为 32px，实际 ${tile.h}`)
  const bg = await toRgba(page, tile.bg)
  const fg = await toRgba(page, tile.color)
  assert.ok(bg.r > bg.g + 8 && bg.r > bg.b + 8, `${tag} 警示瓦片不是红色系：${JSON.stringify(bg)}`)
  assert.ok(fg.r > fg.g + 8 && fg.r > fg.b + 8, `${tag} 警示图标不是红色系：${JSON.stringify(fg)}`)
  if (dark) assert.ok(bg.a < 0.75 || bg.r < 90, `${tag} 深色警示瓦片过亮：${JSON.stringify(bg)}`)
  const ariaDescribedBy = await dialog.getAttribute("aria-describedby")
  assert.equal(ariaDescribedBy, null, `${tag} 弹窗不应引用不存在的 aria-describedby`)

  const heading = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]')
    const row = d?.querySelector("h2")?.parentElement
    if (!row) return null
    return { justify: getComputedStyle(row).justifyContent, titleTag: d.querySelector("h2")?.tagName }
  })
  assert.ok(heading, `${tag} 弹窗标题结构缺失`)
  assert.equal(heading.titleTag, "H2", `${tag} DialogTitle 应保持 h2`)
  assert.equal(
    heading.justify,
    width < 640 ? "center" : "flex-start",
    `${tag} 弹窗标题对齐不对：${heading.justify}`
  )
  out.push({ name: `${tag} 确认弹窗警示瓦片 32px + 标题对齐`, pass: true })
  if (process.env.SHOTS)
    await page.screenshot({
      path: `/root/.hermes/cache/scratch/feedback-confirm-${tag}.png`,
    })

  // 3) 确认后触发错误 toast，验证表面与标题/描述两档
  await dialog.getByRole("button", { name: "停用用户" }).click()
  const toast = page.locator('ol li[class*="pointer-events-auto"]').first()
  await toast.waitFor({ state: "visible", timeout: 8000 })
  const toastStyle = await page.evaluate((el) => {
    const root = getComputedStyle(el)
    const title = el.querySelector("[class*='font-semibold']")
    const desc = el.querySelector("[class*='text-muted-foreground']")
    return {
      bg: root.backgroundColor,
      title: title ? getComputedStyle(title).color : null,
      desc: desc ? getComputedStyle(desc).color : null,
      titleText: title ? title.textContent : "",
    }
  }, await toast.elementHandle())
  const toastBg = await toRgba(page, toastStyle.bg)
  if (dark) {
    assert.ok(toastBg.r < 80 && toastBg.b < 90, `${tag} Toast 不是深色卡片：${JSON.stringify(toastBg)}`)
  } else {
    assert.ok(
      toastBg.r > 250 && toastBg.g > 250 && toastBg.b > 250,
      `${tag} Toast 应为白卡片（--card），实际 ${JSON.stringify(toastBg)}`
    )
  }
  assert.match(toastStyle.titleText, /更新失败/, `${tag} 失败 toast 标题不对：${toastStyle.titleText}`)
  assert.ok(toastStyle.desc, `${tag} 失败 toast 缺少描述`)
  const titleColor = await toRgba(page, toastStyle.title)
  const descColor = await toRgba(page, toastStyle.desc)
  const titleL = (titleColor.r + titleColor.g + titleColor.b) / 3
  const descL = (descColor.r + descColor.g + descColor.b) / 3
  assert.ok(
    Math.abs(titleL - descL) > 6,
    `${tag} toast 标题与描述应是两档明度：title=${titleL.toFixed(1)} desc=${descL.toFixed(1)}`
  )
  out.push({ name: `${tag} Toast 卡片表面 + 标题/描述两档`, pass: true })
  if (process.env.SHOTS)
    await page.screenshot({
      path: `/root/.hermes/cache/scratch/feedback-toast-${tag}.png`,
    })

  assert.deepEqual(errors, [], `${tag} 页面抛错：${errors.join(" | ")}`)
  await ctx.close()
  return out
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  global.__browser = browser
  const results = []
  const run2 = async (name, fn) => {
    try {
      results.push(...(await fn()))
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    }
  }
  await run2("1440 light", () => run(1440, false))
  await run2("1440 dark", () => run(1440, true))
  await run2("390 light", () => run(390, false))
  await browser.close()
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.name}${r.error ? " :: " + r.error : ""}`)
  const failed = results.filter((r) => !r.pass)
  console.log(`\n${results.length - failed.length}/${results.length} pass`)
  if (failed.length) process.exit(1)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
