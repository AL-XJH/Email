// LQ-001: exercise the real MailPage with synthetic, in-memory API responses only.
// BASE_URL=http://127.0.0.1:18231 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node scripts/mail-label-create-menu-regression.cjs
// TEST_MODE=discovery reproduces the missing entry points before applying the fix.
// No screenshots, real mailbox, API server, or outbound browser requests are used.
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18231"
assert(["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname), "Use localhost only")
const MB = "mbx_label_menu_regression"
const seed = [
  { id: "label-work", name: "工作", color: "#0D5661", sortOrder: 1 },
  { id: "label-other", name: "其他", color: "#8E354A", sortOrder: 2 },
]
const results = []
const contexts = []
const json = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })

async function check(name, action) {
  try {
    const detail = await action()
    results.push({ name, pass: true, ...(detail === undefined ? {} : { detail }) })
  } catch (error) {
    results.push({ name, pass: false, error: error.message })
  }
  console.log(JSON.stringify(results.at(-1)))
  return results.at(-1).pass
}

async function fixture(
  browser,
  { mobile = false, empty = false, denied = false, shared = false } = {}
) {
  const ctx = await browser.newContext({
    viewport: { width: mobile ? 390 : 1440, height: 1000 },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: "reduce",
  })
  contexts.push(ctx)
  const state = {
    labels: empty ? [] : structuredClone(seed),
    creates: [],
    reorders: [],
    fail: false,
    delay: 0,
  }
  const errors = []
  await ctx.addInitScript((mailboxId) => {
    localStorage.setItem("lanqin:theme", "light")
    localStorage.setItem("lanqin:selected-mailbox", mailboxId)
  }, MB)
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) return route.abort()
    const p = url.pathname
    const method = route.request().method()
    if (!p.startsWith("/api/")) return route.continue()
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return json(route, 200, {
        user: {
          id: "synthetic-user",
          role: "user",
          email: "synthetic@example.test",
          displayName: "Synthetic",
          permissions: [
            "mail.access",
            "mail.messages.read",
            "mail.messages.organize",
            ...(!denied ? ["mail.labels.manage"] : []),
          ],
          permissionGroupIds: [],
          permissionGroups: [],
          disabled: false,
          protected: false,
          twoFactorEnabled: false,
          mailboxCount: 1,
          mailboxQuotaBonus: 0,
          mailboxesCreatedTotal: 1,
          createdAt: "2026-01-01T00:00:00Z",
          limits: { maxMailboxes: 5, maxAttachmentMb: 25 },
          mailboxes: ["synthetic@example.test"],
        },
        preferences: {},
        avatarUrl: "",
      })
    if (p === "/api/public/settings")
      return json(route, 200, {
        siteTitle: "Synthetic",
        externalImapEnabled: false,
        turnstileEnabled: false,
      })
    if (p === "/api/mail/mailboxes")
      return json(route, 200, {
        items: [
          {
            id: MB,
            address: "synthetic@example.test",
            displayName: "Synthetic",
            isPrimary: true,
            access: shared ? "read" : "owner",
            quotaBytes: 2147483648,
            usedBytes: 0,
          },
        ],
      })
    if (p === "/api/mail/folders")
      return json(route, 200, {
        items: [{ id: "inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels/reorder") {
      const payload = route.request().postDataJSON()
      state.reorders.push(payload)
      state.labels.sort((a, b) => payload.labelIds.indexOf(a.id) - payload.labelIds.indexOf(b.id))
      return json(route, 200, { ok: true })
    }
    if (p === "/api/mail/labels") {
      if (method === "GET") return json(route, 200, { items: state.labels })
      assert.equal(method, "POST")
      const payload = route.request().postDataJSON()
      state.creates.push({ payload, mailboxId: url.searchParams.get("mailboxId") })
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay))
      if (state.fail) return json(route, 500, { error: "synthetic_create_failure" })
      const label = {
        id: `label-created-${state.creates.length}`,
        name: payload.name,
        color: "#42602D",
      }
      state.labels.push(label)
      return json(route, 200, label)
    }
    if (p === "/api/mail/messages")
      return json(route, 200, { items: [], total: 0, page: 1, pageSize: 30 })
    return json(route, 200, { items: [] })
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(5000)
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(base + "/", { waitUntil: "networkidle" })
  if (mobile) await page.getByRole("button", { name: "打开导航", exact: true }).click()
  const header = page.getByRole("button", { name: "标签", exact: true })
  await header.waitFor({ state: "visible" })
  if (!empty) await page.locator('[data-touch-label="label-work"]').waitFor({ state: "visible" })
  const menu = page.getByRole("menu", { name: "标签操作", exact: true })
  const input = page.getByPlaceholder("新建标签", { exact: true })
  const item = page.locator('[data-touch-label="label-work"]')
  const cdp = mobile ? await ctx.newCDPSession(page) : null
  async function touch(target, { hold = 550, move = 0, cancel = false } = {}) {
    const box = await target.boundingBox()
    assert(box, "touch target visible")
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] })
    if (move)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y + move }],
      })
    await page.waitForTimeout(hold)
    await cdp.send("Input.dispatchTouchEvent", {
      type: cancel ? "touchCancel" : "touchEnd",
      touchPoints: [],
    })
    await page.waitForTimeout(80)
  }
  async function open(target = header) {
    if (mobile) await touch(target)
    else await target.click({ button: "right" })
    await menu.waitFor({ state: "visible", timeout: 1800 })
  }
  async function create(target = header) {
    await open(target)
    await menu.getByRole("menuitem", { name: "新建", exact: true }).click()
    await input.waitFor({ state: "visible" })
  }
  async function closed() {
    await menu.waitFor({ state: "hidden" })
  }
  async function rows() {
    return page.locator("[data-touch-label]").allTextContents()
  }
  return { ctx, page, state, errors, header, menu, input, item, touch, open, create, closed, rows }
}

async function discovery(browser) {
  for (const mobile of [false, true]) {
    for (const empty of [false, true]) {
      const f = await fixture(browser, { mobile, empty })
      const prefix = `${mobile ? "390 touch" : "1440 desktop"} ${empty ? "empty" : "populated"}`
      if (!empty) {
        await check(`${prefix}: item menu offers create`, async () => {
          await f.open(f.item)
          assert.equal(
            await f.menu.getByRole("menuitem", { name: "新建", exact: true }).count(),
            1
          )
        })
        await f.page.keyboard.press("Tab")
        await f.page.waitForTimeout(550)
      }
      await check(`${prefix}: group menu offers create without toggling`, async () => {
        const before = await f.header.getAttribute("aria-expanded")
        await f.open()
        assert.equal(
          await f.menu.getByRole("menuitem", { name: "新建", exact: true }).count(),
          1
        )
        assert.equal(await f.header.getAttribute("aria-expanded"), before)
      })
      await f.ctx.close()
    }
  }
}

async function desktop(browser) {
  const f = await fixture(browser)
  if (
    !(await check("desktop: label item retains existing actions and adds create", async () => {
      await f.open(f.item)
      assert.deepEqual(await f.menu.getByRole("menuitem").allTextContents(), [
        "打开",
        "刷新",
        "重命名",
        "新建",
        "删除",
      ])
      assert.equal(
        await f.page.locator('[data-touch-label="label-work"] [data-active="true"]').count(),
        0
      )
    }))
  )
    return
  await check("desktop: item create opens and focuses existing inline editor", async () => {
    await f.menu.getByRole("menuitem", { name: "新建", exact: true }).click()
    await f.input.waitFor({ state: "visible" })
    assert.equal(await f.input.evaluate((el) => document.activeElement === el), true)
    await f.closed()
  })
  await check("desktop: trimmed name posts to selected mailbox and survives reload", async () => {
    await f.input.fill("  新项目  ")
    await f.input.press("Enter")
    await f.page.locator('[data-touch-label="label-created-1"]').waitFor()
    assert.deepEqual(f.state.creates, [{ mailboxId: MB, payload: { name: "新项目", color: "" } }])
    await f.page.reload({ waitUntil: "networkidle" })
    await f.page.locator('[data-touch-label="label-created-1"]').waitFor()
  })
  await check("desktop: group context menu does not expand a collapsed group", async () => {
    await f.header.click()
    assert.equal(await f.header.getAttribute("aria-expanded"), "false")
    await f.open()
    assert.equal(await f.header.getAttribute("aria-expanded"), "false")
    assert.deepEqual(await f.menu.getByRole("menuitem").allTextContents(), ["新建"])
  })
  await check("desktop: choosing create expands group and focuses editor", async () => {
    await f.menu.getByRole("menuitem", { name: "新建", exact: true }).click()
    await f.input.waitFor({ state: "visible" })
    assert.equal(await f.header.getAttribute("aria-expanded"), "true")
    assert.equal(await f.input.evaluate((el) => document.activeElement === el), true)
  })
  await check("desktop: whitespace-only submit and blank blur create nothing", async () => {
    const count = f.state.creates.length
    await f.input.fill("   ")
    await f.input.press("Enter")
    assert.equal(await f.input.isVisible(), true)
    await f.header.focus()
    await f.input.waitFor({ state: "hidden" })
    assert.equal(f.state.creates.length, count)
  })
  await check(
    "desktop: duplicate normalization preserves existing warning and skips POST",
    async () => {
      const count = f.state.creates.length
      await f.create()
      await f.input.fill("  工作  ")
      await f.input.press("Enter")
      await f.page.getByText("标签已存在", { exact: true }).waitFor()
      assert.equal(f.state.creates.length, count)
      await f.input.waitFor({ state: "hidden" })
    }
  )
  await check(
    "desktop: failed create rolls back optimistic row and preserves warning",
    async () => {
      f.state.fail = true
      f.state.delay = 300
      await f.create()
      await f.input.fill("失败合成标签")
      await f.input.press("Enter")
      await f.page.getByText("创建标签失败", { exact: true }).waitFor()
      assert(!(await f.rows()).some((name) => name.includes("失败合成标签")))
      f.state.fail = false
      f.state.delay = 0
    }
  )
  await check("desktop: reopen after failure can create successfully", async () => {
    await f.create()
    await f.input.fill("重试成功")
    await f.input.press("Enter")
    await f.page.locator('[data-touch-label="label-created-3"]').waitFor()
    assert(f.state.labels.some((label) => label.name === "重试成功"))
  })
  for (const [targetName, target] of [
    ["group", f.header],
    ["item", f.item.locator("button")],
  ]) {
    await check(`keyboard: ${targetName} Shift+F10 opens and Escape restores focus`, async () => {
      await target.focus()
      await target.press("Shift+F10")
      await f.menu.waitFor({ state: "visible" })
      assert.equal(
        await f.menu
          .getByRole("menuitem")
          .first()
          .evaluate((el) => document.activeElement === el),
        true
      )
      await f.page.keyboard.press("Escape")
      await f.closed()
      assert.equal(await target.evaluate((el) => document.activeElement === el), true)
    })
  }
  await check("keyboard: ContextMenu key, arrow navigation and Enter activate create", async () => {
    const target = f.item.locator("button")
    await target.focus()
    await target.press("ContextMenu")
    await f.menu.waitFor({ state: "visible" })
    for (let i = 0; i < 3; i++) await f.page.keyboard.press("ArrowDown")
    assert.equal(
      await f.menu
        .getByRole("menuitem", { name: "新建", exact: true })
        .evaluate((el) => document.activeElement === el),
      true
    )
    await f.page.keyboard.press("Enter")
    await f.input.waitFor({ state: "visible" })
    await f.header.focus()
  })
  await check("desktop: outside pointer dismisses menu", async () => {
    await f.open()
    await f.page.mouse.click(700, 100)
    await f.closed()
  })
  await check(
    "appearance: original 255px sidebar, 20px header, no persistent create button",
    async () => {
      const box = await f.header.boundingBox()
      const sidebarWidth = await f.header.evaluate(
        (el) => el.closest("[data-panel]").getBoundingClientRect().width
      )
      assert.equal(box.height, 20)
      assert(Math.abs(sidebarWidth - 255) <= 1)
      assert.equal(await f.page.getByRole("button", { name: "新建标签", exact: true }).count(), 0)
      return { header: box, sidebarWidth }
    }
  )
  await check("desktop: no browser runtime errors", async () => assert.deepEqual(f.errors, []))
  await f.ctx.close()
}

async function emptyAndMobile(browser) {
  for (const mobile of [false, true]) {
    const f = await fixture(browser, { mobile, empty: true })
    const prefix = mobile ? "mobile empty" : "desktop empty"
    if (
      !(await check(`${prefix}: group menu offers create`, async () => {
        await f.open()
        assert.deepEqual(await f.menu.getByRole("menuitem").allTextContents(), ["新建"])
        assert.equal(await f.header.getAttribute("aria-expanded"), "true")
      }))
    )
      continue
    await check(`${prefix}: first label can be created via existing editor`, async () => {
      await f.menu.getByRole("menuitem", { name: "新建", exact: true }).click()
      await f.input.waitFor({ state: "visible" })
      await f.input.fill("首个标签")
      await f.input.press("Enter")
      await f.page.locator('[data-touch-label="label-created-1"]').waitFor()
      assert.equal(f.state.creates.length, 1)
    })
    await check(`${prefix}: header tap/click still toggles normally`, async () => {
      await f.page.waitForTimeout(550)
      await f.header.click()
      assert.equal(await f.header.getAttribute("aria-expanded"), "false")
      await f.header.click()
      assert.equal(await f.header.getAttribute("aria-expanded"), "true")
    })
    await check(`${prefix}: no runtime errors or horizontal overflow`, async () => {
      assert.deepEqual(f.errors, [])
      assert.equal(
        await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false
      )
    })
    await f.ctx.close()
  }
  const f = await fixture(browser, { mobile: true })
  if (
    !(await check("mobile: label long-press exposes create without selecting label", async () => {
      await f.open(f.item)
      assert.equal(await f.menu.getByRole("menuitem", { name: "新建", exact: true }).count(), 1)
      assert.equal(await f.item.locator('[data-active="true"]').count(), 0)
    }))
  )
    return
  await check("mobile: item-menu create posts correct name and mailbox", async () => {
    await f.menu.getByRole("menuitem", { name: "新建", exact: true }).click()
    await f.input.fill("移动新标签")
    await f.input.press("Enter")
    await f.page.locator('[data-touch-label="label-created-1"]').waitFor()
    assert.deepEqual(f.state.creates[0], {
      mailboxId: MB,
      payload: { name: "移动新标签", color: "" },
    })
  })
  await check(
    "mobile: collapsed group long-press does not toggle until create chosen",
    async () => {
      await f.page.waitForTimeout(550)
      await f.header.click()
      await f.open()
      assert.equal(await f.header.getAttribute("aria-expanded"), "false")
      await f.menu.getByRole("menuitem", { name: "新建", exact: true }).click()
      await f.input.waitFor()
      assert.equal(await f.header.getAttribute("aria-expanded"), "true")
      await f.header.focus()
    }
  )
  await check("mobile: scroll movement cancels group long-press", async () => {
    await f.touch(f.header, { move: 25 })
    assert.equal(await f.menu.count(), 0)
  })
  await check("mobile: cancelled touch never opens menu", async () => {
    await f.touch(f.header, { cancel: true })
    assert.equal(await f.menu.count(), 0)
  })
  await check("mobile: no runtime errors or accidental reorder requests", async () => {
    assert.deepEqual(f.errors, [])
    assert.deepEqual(f.state.reorders, [])
  })
  await f.ctx.close()
}

async function permissions(browser) {
  for (const options of [{ denied: true }, { shared: true }]) {
    for (const mobile of [false, true]) {
      const f = await fixture(browser, { ...options, mobile })
      await check(
        `${mobile ? "mobile" : "desktop"}: ${options.denied ? "missing permission" : "read-only shared mailbox"} has no create entry or POST`,
        async () => {
          for (const target of [f.item, f.header]) {
            if (mobile && !(await f.header.isVisible()))
              await f.page.getByRole("button", { name: "打开导航", exact: true }).click()
            if (mobile) await f.touch(target)
            else await target.click({ button: "right" })
            assert.equal(await f.menu.count(), 0)
          }
          assert.equal(await f.input.count(), 0)
          assert.deepEqual(f.state.creates, [])
        }
      )
      await f.ctx.close()
    }
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  try {
    if (process.env.TEST_MODE === "discovery") await discovery(browser)
    else {
      await desktop(browser)
      await emptyAndMobile(browser)
      await permissions(browser)
    }
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => {})
    await browser.close()
  }
  const passed = results.filter((result) => result.pass).length
  console.log(
    JSON.stringify({
      summary: `${passed}/${results.length} passed`,
      mode: process.env.TEST_MODE || "full",
      base,
    })
  )
  if (passed !== results.length) process.exitCode = 1
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
