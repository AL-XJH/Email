// 草稿里有一个附件在服务器上丢了（404）时，整封草稿仍必须能打开。
//
// 现状（修复前）：openDraft 用 Promise.all 下载所有附件，任何一个 404 都会抛错，
// 用户只看到「打开草稿失败」，正文、主题和其余附件全都打不开，也没法把坏附件去掉。
//
// 断言：草稿编辑器打开、可用附件在、缺失附件名以提示形式出现、发送确认框也会
// 明确说「发送时不会包含」。
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const base = process.env.BASE_URL || 'http://127.0.0.1:18099'
const MB = 'mbx_draft'
const permissions = ['mail.read', 'mail.send', 'mail.manage', 'mail.organize', 'mail.settings']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const draftDetail = {
  id: 'drf_missing',
  mailboxId: MB,
  folder: 'Drafts',
  from: 'me@example.test',
  to: ['recipient@example.test'],
  cc: [],
  bcc: [],
  subject: '带缺失附件的草稿',
  snippet: '一半附件丢了',
  bodyText: '一半附件丢了',
  bodyHtml: '<p>一半附件丢了</p>',
  receivedAt: '2026-01-01T00:00:00Z',
  isRead: true,
  isStarred: false,
  hasAttachments: true,
  attachments: [
    { id: 'att_ok', filename: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 7 },
    { id: 'att_gone', filename: 'gone.pdf', contentType: 'application/pdf', sizeBytes: 9 },
  ],
  labels: [],
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox'],
  })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const errors = []

  await ctx.route('**/api/**', async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (p === '/api/events') return route.abort()
    if (p === '/api/me') {
      return json(200, {
        user: {
          id: 'u', role: 'admin', email: 'admin@example.test', displayName: 'A',
          permissions, permissionGroupIds: [], permissionGroups: [], disabled: false,
          protected: true, twoFactorEnabled: false, mailboxCount: 1,
          mailboxQuotaBonus: 0, mailboxesCreatedTotal: 1,
          createdAt: '2026-01-01T00:00:00Z', limits: {},
        },
        preferences: { showRemoteImages: true },
      })
    }
    if (p === '/api/public/settings') return json(200, { siteTitle: '回归' })
    if (p === '/api/mail/mailboxes') {
      return json(200, { items: [{ id: MB, address: 'a@example.test', displayName: 'A', isPrimary: true, quotaBytes: 0, usedBytes: 0 }] })
    }
    if (p === '/api/mail/folders') return json(200, { items: [] })
    if (p === '/api/mail/labels') return json(200, { items: [] })
    if (p === '/api/mail/scheduled-sends') return json(200, [])
    if (p === '/api/mail/send-queue') return json(200, { items: [], total: 0 })
    if (p === '/api/me/stats') return json(200, { unread: 0, total: 1, storageUsed: 0, storageQuota: 0 })
    if (p === '/api/mail/messages/drf_missing') return json(200, draftDetail)
    if (p === '/api/mail/messages') {
      return json(200, {
        items: [
          {
            ...draftDetail,
            bodyHtml: undefined,
            bodyText: undefined,
          },
        ],
        totalCount: 1,
      })
    }
    if (p === '/api/mail/attachments/att_ok') {
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: 'PDFBYTES' })
    }
    if (p === '/api/mail/attachments/att_gone') {
      return json(404, { error: 'attachment not found' })
    }
    if (p === '/api/mail/drafts' || p.startsWith('/api/mail/drafts/')) {
      const body = JSON.parse(req.postData() || '{}')
      const id = p.includes('/api/mail/drafts/') ? p.split('/').pop() : 'drf_missing'
      return json(200, { id, ...body })
    }
    return json(200, { items: [] })
  })

  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  const results = []
  const run = async (name, fn) => {
    try {
      await fn()
      assert.deepEqual(errors, [])
      results.push({ name, pass: true })
    } catch (e) {
      if (process.env.DEBUG_PAGE) {
        const text = await page.evaluate(() => document.body.innerText).catch(() => "")
        console.log(`[debug] ${name}: ${String(text).replace(/\s+/g, " ").slice(0, 600)}`)
      }
      results.push({ name, pass: false, error: e.message })
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.locator('.mail-list-row').first().waitFor({ timeout: 15000 })

  await run('draft-with-missing-attachment-still-opens', async () => {
    await page.locator('.mail-list-row').first().click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: '编辑草稿', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('input[name=subject]').waitFor({ timeout: 15000 })
    assert.equal(await dialog.locator('input[name=subject]').inputValue(), '带缺失附件的草稿')
    assert.ok(await dialog.getByText('一半附件丢了').count(), '草稿正文没有加载')
  })

  await run('missing-attachment-is-called-out-inline', async () => {
    const dialog = page.getByRole('dialog')
    const alert = dialog.getByRole('alert')
    await alert.waitFor({ timeout: 10000 })
    const text = await alert.innerText()
    assert.match(text, /无法加载/)
    assert.match(text, /gone\.pdf/)
    assert.ok(!/invoice\.pdf/.test(text), `可用附件不该出现在缺失提示里：${text}`)
    assert.equal(await page.getByText('打开草稿失败').count(), 0, '草稿打开不应该报错')
    assert.ok(await dialog.getByText('invoice.pdf', { exact: true }).count(), '可用附件没有进编辑器')
  })

  await run('send-confirmation-warns-about-missing-attachment', async () => {
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '发送', exact: true }).click()
    const confirm = page.getByRole('dialog').filter({ hasText: '确认发送这封邮件？' })
    await confirm.waitFor({ timeout: 15000 })
    await sleep(300)
    const text = await confirm.innerText()
    assert.match(text, /无法加载/)
    assert.match(text, /gone\.pdf/)
    assert.match(text, /发送时不会包含/)
    await confirm.getByRole('button', { name: '取消', exact: true }).click()
  })

  await ctx.close()
  await browser.close()
  console.log(`${results.filter((r) => r.pass).length}/${results.length} passed`)
  if (results.some((r) => !r.pass)) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
