// 分别定时发送的失败路径回归：一次给多个收件人排定时任务时，只有第一条排期挂
// draftId。旧实现用 Promise.all 并发提交，第一条因草稿已被另一端删掉而 404 时，
// 其余收件人的排期照样落库；界面提示「定时发送失败」，那些排期却无人知道、到点
// 会发出去。现在顺序提交：失败即中止，并把已排上的撤回。
// 全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const permissions = [
  "mail.access",
  "mail.messages.read",
  "mail.messages.send",
  "mail.messages.drafts",
  "mail.messages.schedule",
  "mail.messages.organize",
  "mail.attachments.download",
  "mail.signatures.manage",
]
const mailbox = { id: "mb", userId: "u", address: "user@example.test", status: "active" }
const message = (id, folder) => ({
  id,
  folder,
  mailboxId: "mb",
  mailboxAddress: mailbox.address,
  from: "sender@example.test",
  to: [mailbox.address],
  cc: [],
  bcc: [],
  subject: `信件${id}`,
  snippet: `正文${id}`,
  bodyText: `正文${id}`,
  bodyHtml: `<p>正文${id}</p>`,
  isRead: true,
  attachments: [],
  labels: [],
  receivedAt: "2026-11-26T00:00:00Z",
})

async function fixture(browser, scheduleHook) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const net = []
  const errors = []
  ctx.setDefaultTimeout(8000)
  await ctx.route("**/api/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const p = url.pathname
    net.push({ path: p, method: request.method(), body: request.postData() })
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/me")
      return json(200, {
        user: { id: "u", role: "user", email: mailbox.address, permissions, preferences: {} },
      })
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", externalImapEnabled: false })
    if (p.includes("mailboxes")) return json(200, { items: [mailbox] })
    if (p.includes("signature")) return json(200, { signature: null })
    if (p === "/api/mail/folders")
      return json(200, {
        items: ["Inbox", "Drafts", "Sent"].map((name) => ({
          id: name,
          name,
          total: 0,
          unread: 0,
        })),
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/mail/send-queue") return json(200, { items: [], total: 0 })
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages") return json(200, { items: [], total: 0, nextCursor: "" })
    if (p === "/api/mail/drafts" && request.method() === "POST")
      return json(200, { ...message("saved", "Drafts"), ...request.postDataJSON(), id: "saved" })
    if (p === "/api/mail/schedule-send" && request.method() === "POST") {
      const handled = await scheduleHook(route, net, request)
      if (handled) return
      return json(201, { id: "sched", sendAt: request.postDataJSON().sendAt, status: "pending" })
    }
    if (p.startsWith("/api/mail/schedule-send/") && request.method() === "DELETE")
      return json(200, { ok: true })
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 })
  await page.getByRole("button", { name: "写邮件", exact: true }).waitFor()
  return { ctx, page, net, errors }
}

let currentFixture
async function composeTo(browser, scheduleHook) {
  const f = await fixture(browser, scheduleHook)
  currentFixture = f
  const page = f.page
  await page.getByRole("button", { name: "写邮件", exact: true }).click()
  await page.locator("[name=to]").fill("one@example.test, two@example.test")
  await page.locator("[name=subject]").fill("分别定时发送回归")
  await page.locator(".tiptap").fill("正文")
  await page.getByLabel("分别发送").click()
  await page.getByRole("button", { name: "定时", exact: true }).click()
  // 定时弹窗打开后才用 effect 写入默认时间；值为空时提交只会弹「请选择发送时间」。
  const scheduleInput = page.locator("#schedule-send-at")
  await scheduleInput.waitFor()
  await page.waitForFunction(() => {
    const el = document.querySelector("#schedule-send-at")
    return !!el && el.value !== ""
  })
  await page.getByRole("button", { name: "确认定时", exact: true }).click()
  // 正文已填时 confirmOrRun 不带警告，直接提交；有警告才额外弹「继续定时发送」确认框。
  const extraConfirm = page.getByRole("button", { name: "继续分别定时发送", exact: true })
  if (await extraConfirm.count()) await extraConfirm.click()
  return f
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  async function test(name, fn) {
    let fixtureRef
    try {
      fixtureRef = await fn()
      assert.deepEqual(fixtureRef.errors, [], "页面不应该有未捕获异常")
      results.push({ name, pass: true })
    } catch (error) {
      results.push({
        name,
        pass: false,
        error: error.message,
        text: await (fixtureRef || currentFixture)?.page.locator("body").innerText().catch(() => ""),
        net: (fixtureRef || currentFixture)?.net,
      })
    } finally {
      await fixtureRef?.ctx.close()
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  // 第一条 404（草稿已被另一端删掉）：不能再发第二条请求。
  await test("first-schedule-failure-stops-batch", async () => {
    const f = await composeTo(browser, async (route, net, request) => {
      if (net.filter((item) => item.path === "/api/mail/schedule-send").length === 1) {
        await route.fulfill({
          status: 404,
          contentType: "application/json",
          body: '{"error":"draft not found"}',
        })
        return true
      }
      return false
    })
    await f.page.waitForTimeout(1200)
    const posts = f.net.filter((item) => item.path === "/api/mail/schedule-send")
    const deletes = f.net.filter(
      (item) => item.path.startsWith("/api/mail/schedule-send/") && item.method === "DELETE"
    )
    assert.equal(posts.length, 1, `第一条失败后不该再提交后续收件人（实际 ${posts.length} 次）`)
    assert.equal(deletes.length, 0, "没有任何排期落库，不该发撤回请求")
    await f.page.getByText("定时发送失败").first().waitFor({ timeout: 5000 })
    return f
  })

  // 第一条成功、第二条失败：已排上的必须撤回，不能留下一封无人知道会发出的信。
  await test("later-schedule-failure-cancels-armed-row", async () => {
    let calls = 0
    const f = await composeTo(browser, async (route, net, request) => {
      calls += 1
      if (calls === 1) {
        const body = request.postDataJSON()
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ id: "sched-1", sendAt: body.sendAt, status: "pending" }),
        })
        return true
      }
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: '{"error":"boom"}',
      })
      return true
    })
    await f.page.waitForTimeout(1500)
    const deletes = f.net.filter(
      (item) => item.path.startsWith("/api/mail/schedule-send/") && item.method === "DELETE"
    )
    assert.equal(calls, 2, `应该顺序提交两次（实际 ${calls} 次）`)
    assert.deepEqual(
      deletes.map((item) => item.path),
      ["/api/mail/schedule-send/sched-1"],
      "第二条失败后必须撤回第一条已排上的定时发送"
    )
    await f.page.getByText("定时发送失败").first().waitFor({ timeout: 5000 })
    return f
  })

  await browser.close()
  if (process.env.RESULT_FILE) require("node:fs").writeFileSync(process.env.RESULT_FILE, JSON.stringify(results, null, 2))
  const passed = results.filter((item) => item.pass).length
  console.log(`${passed}/${results.length} passed`)
  if (passed !== results.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
