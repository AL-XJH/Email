// 自动保存生命周期：保存期间继续输入、关闭时保存失败、草稿被另一端删除、
// 附件编码失败。全部用 mock API，验证「不再假报已保存 / 不再静默丢内容」。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const { setup, delay } = require("./regression-117.cjs")
const base = process.env.BASE_URL || "http://127.0.0.1:18098"
const report = []

async function until(check, message, attempts = 200) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await delay(50)
  }
  throw new Error(message)
}

const message = {
  id: "fixture-message",
  mailboxId: "new-user-mailbox",
  mailboxAddress: "new-user@example.test",
  folder: "Inbox",
  from: "sender@example.test",
  to: ["new-user@example.test"],
  cc: [],
  bcc: [],
  subject: "Lifecycle fixture",
  snippet: "fixture body",
  bodyText: "fixture body",
  bodyHtml: "<p>fixture body</p>",
  receivedAt: "2026-11-20T08:00:00Z",
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  labels: [],
  imapModseq: 1,
}

const draftMessage = {
  ...message,
  id: "fixture-draft",
  folder: "Drafts",
  subject: "Existing draft",
  bodyText: "existing body",
  bodyHtml: "<p>existing body</p>",
  isRead: true,
  imapModseq: 7,
}

async function makeFixture(browser, options = {}) {
  const f = await setup(browser, { logged: true })
  f.page.setDefaultTimeout(5000)
  const state = {
    posts: [],
    delayFirst: options.delayFirst || 0,
    failAll: !!options.failAll,
    failEncoding: !!options.failEncoding,
    update404Once: !!options.update404Once,
    nextID: options.nextID || "draft-new",
    modseq: 10,
  }
  if (state.failEncoding) {
    await f.context.addInitScript(() => {
      const original = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = async function () {
        if (this.name === "broken.txt") throw new Error("synthetic read failure")
        return original.call(this)
      }
    })
  }
  await f.context.route("**/api/**", async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const respond = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (path === "/api/mail/attachments/att-broken") {
      return route.fulfill({ status: 200, contentType: "text/plain", body: "SYNTHETIC" })
    }
    if (path === "/api/mail/messages/fixture-message") {
      return respond(200, options.attachmentMessage || message)
    }
    if (path === "/api/mail/messages/fixture-draft") {
      return respond(200, draftMessage)
    }
    if (path === "/api/mail/messages") {
      const item = options.rowDraft
        ? { ...draftMessage, bodyText: undefined, bodyHtml: undefined }
        : { ...message, bodyText: undefined, bodyHtml: undefined }
      return respond(200, { items: [item], totalCount: 1 })
    }
    if (path === "/api/mail/drafts" && req.method() === "POST") {
      const payload = req.postDataJSON()
      state.posts.push({ kind: "create", payload })
      if (state.delayFirst && state.posts.length === 1) await delay(state.delayFirst)
      if (state.failAll) return respond(500, { error: "synthetic save failure" })
      return respond(201, {
        ...draftMessage,
        ...payload,
        id: state.nextID,
        folder: "Drafts",
        imapModseq: ++state.modseq,
      })
    }
    if (path.startsWith("/api/mail/drafts/") && req.method() === "POST") {
      const payload = req.postDataJSON()
      state.posts.push({ kind: "update", payload })
      if (state.delayFirst && state.posts.length === 1) await delay(state.delayFirst)
      if (state.failAll) return respond(500, { error: "synthetic save failure" })
      if (state.update404Once) {
        state.update404Once = false
        return respond(404, { error: "draft not found" })
      }
      return respond(200, {
        ...draftMessage,
        ...payload,
        id: path.split("/").pop(),
        folder: "Drafts",
        imapModseq: ++state.modseq,
      })
    }
    return route.fallback()
  })
  await f.page.goto(base + "/")
  await f.page.locator(".mail-list-row").first().waitFor()
  return { f, state }
}

async function openReply(f) {
  await f.page.locator(".mail-list-row").first().click({ button: "right" })
  await f.page.getByRole("menu").getByRole("menuitem", { name: "回复", exact: true }).click()
  await f.page.getByRole("dialog").locator("input[name=subject]").waitFor()
}

async function openDraft(f) {
  await f.page.locator(".mail-list-row").first().click({ button: "right" })
  await f.page.getByRole("menu").getByRole("menuitem", { name: "编辑草稿", exact: true }).click()
  await f.page.getByRole("dialog").locator("input[name=subject]").waitFor()
}

async function scenario(name, run) {
  try {
    report.push({ name, pass: true, detail: await run() })
  } catch (error) {
    report.push({ name, pass: false, error: error.message })
  }
}

;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    headless: true,
    args: ["--no-sandbox"],
  })

  await scenario("edit-during-save-is-persisted-immediately", async () => {
    const { f, state } = await makeFixture(browser, { delayFirst: 1500 })
    try {
      await openReply(f)
      await f.page.locator("input[name=subject]").fill("first subject")
      await until(() => state.posts.length === 1, "first autosave never started")
      // 第一次请求还在飞的时候继续改：旧实现会在响应回来后报「已保存」，
      // 并且要等 5 秒防抖才补存。
      await f.page.locator("input[name=subject]").fill("second subject")
      await until(() => state.posts.length >= 2, "second autosave did not follow immediately", 60)
      const second = state.posts[state.posts.length - 1]
      assert.equal(second.payload.subject, "second subject")
      await f.page.getByRole("dialog").getByText(/草稿已保存/).waitFor()
      return { posts: state.posts.map((p) => p.payload.subject) }
    } finally {
      await f.context.close()
    }
  })

  await scenario("close-failure-keeps-composer-open", async () => {
    const { f } = await makeFixture(browser, { failAll: true })
    try {
      await openReply(f)
      await f.page.locator("input[name=subject]").fill("unsaved subject")
      await f.page.getByRole("button", { name: "取消", exact: true }).click()
      await f.page.getByText("草稿未保存", { exact: true }).waitFor()
      await f.page.getByRole("button", { name: "仍然关闭", exact: true }).waitFor()
      // 确认框打开时外层编辑器会被 Radix 设为 aria-hidden，按 role 数不到；
      // 直接看编辑器输入框是否还在、内容是否保留。
      const subject = f.page.locator("input[name=subject]")
      assert.equal(await subject.count(), 1, "composer closed despite save failure")
      assert.equal(await subject.inputValue(), "unsaved subject")
      return { composerStillOpen: true }
    } finally {
      await f.context.close()
    }
  })

  await scenario("deleted-draft-recreates-with-new-token", async () => {
    const { f, state } = await makeFixture(browser, { rowDraft: true, update404Once: true })
    try {
      await openDraft(f)
      await f.page.locator("input[name=subject]").fill("after deletion")
      await until(() => state.posts.some((p) => p.kind === "create"), "draft was not recreated")
      const update = state.posts.find((p) => p.kind === "update")
      const create = state.posts.find((p) => p.kind === "create")
      assert.ok(create, "no create request after 404")
      assert.notEqual(create.payload.clientToken, update.payload.clientToken, "reused dead idempotency token")
      await f.page.getByRole("dialog").getByText(/草稿已保存/).waitFor()
      return { firstKind: update.kind, retryKind: create.kind }
    } finally {
      await f.context.close()
    }
  })

  await scenario("attachment-read-failure-still-saves-body", async () => {
    const withAttachment = {
      ...message,
      hasAttachments: true,
      attachments: [{ id: "att-broken", filename: "broken.txt", contentType: "text/plain", sizeBytes: 9 }],
    }
    const { f, state } = await makeFixture(browser, {
      failEncoding: true,
      attachmentMessage: withAttachment,
    })
    try {
      await f.page.locator(".mail-list-row").first().click({ button: "right" })
      await f.page.getByRole("menu").getByRole("menuitem", { name: "转发", exact: true }).click()
      await f.page.getByRole("dialog").getByText("broken.txt", { exact: true }).waitFor()
      await f.page.locator("input[name=subject]").fill("body must survive")
      await until(() => state.posts.length > 0, "body was not saved when attachment encoding failed")
      const payload = state.posts[0].payload
      assert.equal(payload.subject, "body must survive")
      assert.equal((payload.attachments || []).length, 0, "broken attachment was sent anyway")
      await f.page.getByText("附件保存失败", { exact: true }).waitFor()
      return { bodySaved: true }
    } finally {
      await f.context.close()
    }
  })

  console.log(JSON.stringify(report, null, 2))
  await browser.close()
  if (report.some((item) => !item.pass)) process.exit(1)
})()
