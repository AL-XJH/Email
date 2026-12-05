import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const load = sourceLoader({})
const {
  scheduledRecipientPayloads,
  separateRecipientPayloads,
  splitEmails,
  currentRecipientSegment,
  replaceCurrentRecipient,
} = load("src/lib/compose-recipients.ts")

const base = {
  mailboxId: "mbx_1",
  to: ["a@example.test", "b@example.test"],
  cc: ["c@example.test"],
  bcc: [],
  subject: "hello",
  text: "body",
  html: "<p>body</p>",
  clientToken: "token-1",
  attachments: [],
}

// 定时发送以前复用整封 payload，勾了「分别发送」到点仍是一封把三个收件人
// 放在 To/Cc 里的群发。立即发送与定时发送必须都走这份拆分。
test("separate send splits every recipient into its own payload", () => {
  const payloads = separateRecipientPayloads(base, true, "token-1")
  // vm 里创建的数组与宿主数组原型不同，deepEqual 会假红；比较值本身。
  assert.equal(
    payloads.map((payload) => payload.to.join(",")).join("|"),
    "a@example.test|b@example.test|c@example.test"
  )
  for (const payload of payloads) {
    assert.equal(payload.cc.length, 0)
    assert.equal(payload.bcc.length, 0)
    assert.equal(payload.clientToken, `token-1:${payload.to[0]}`)
  }
})

test("normal sends keep a single payload with all recipients", () => {
  const payloads = separateRecipientPayloads(base, false, "token-1")
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].to.join(","), base.to.join(","))
  assert.equal(payloads[0].cc.join(","), base.cc.join(","))
  assert.equal(payloads[0].clientToken, "token-1")
})

// 中文输入法很容易打出全角「；」「、」。以前只认 , ; ，，整串会被当成一个地址
// 交给后端，后端按无效地址静默丢弃 → 少发收件人但界面仍提示成功。
test("splitEmails accepts Chinese full-width separators", () => {
  assert.equal(
    splitEmails("a@example.test；b@example.test").join("|"),
    "a@example.test|b@example.test"
  )
  assert.equal(
    splitEmails("a@example.test、b@example.test").join("|"),
    "a@example.test|b@example.test"
  )
  assert.equal(
    splitEmails("张三 <zhang@example.test>；李四 <li@example.test>").join("|"),
    "张三 <zhang@example.test>|李四 <li@example.test>"
  )
  // 显示名里的空格仍不能把地址拆开
  assert.equal(
    splitEmails("John Doe <john@example.test>").join("|"),
    "John Doe <john@example.test>"
  )
})

// 联想生成的引号姓名用 `\"` 转义姓名里的引号。扫描器若把转义引号当成收尾
// 引号，姓名里的逗号/分号就会被提前当成顶层分隔符，整串拆成多个地址；联想
// 边界也会跟着错位。
test("quoted display names with escaped quotes keep recipient boundaries", () => {
  const value = replaceCurrentRecipient("", {
    name: 'Doe "Bob, Jr"',
    email: "bob@example.test",
  })
  assert.equal(value, '"Doe \\"Bob, Jr\\"" <bob@example.test>, ')
  assert.equal(splitEmails(value).join("|"), '"Doe \\"Bob, Jr\\"" <bob@example.test>')

  const next = `${value}Jane <jane@example.test>`
  assert.equal(splitEmails(next).length, 2)
  assert.equal(currentRecipientSegment(next).text.trim(), "Jane <jane@example.test>")

  const withBackslash = replaceCurrentRecipient("", {
    name: "A\\B, Inc",
    email: "ab@example.test",
  })
  assert.equal(splitEmails(withBackslash).length, 1)
})

// To 用「张三 <a@x>」、Cc 用「A@x」是同一个人；分别发送按显示名原样去重会
// 给同一个人发两封，后端对单封内的重复地址却是合并的。
test("separate send deduplicates recipients by address", () => {
  const payloads = separateRecipientPayloads(
    {
      ...base,
      to: ["张三 <A@example.test>"],
      cc: ["a@example.test"],
      bcc: ["A@EXAMPLE.TEST"],
    },
    true,
    "token-1"
  )
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].to[0], "张三 <A@example.test>")
})

// 分别发送 + 定时：draftId 只挂第一条（第一条发送会移走草稿），整批共享
// batchId。少了 batchId，删草稿只会取消第一个收件人的排期，其余照常发出。
test("separate scheduled sends share a batch id and only the first carries the draft", () => {
  const payloads = scheduledRecipientPayloads(base, true, "token-1", "drf_1", "2026-12-01T10:00:00Z")
  assert.equal(payloads.length, 3)
  assert.equal(payloads[0].draftId, "drf_1")
  assert.equal(payloads[1].draftId, undefined)
  assert.equal(payloads[2].draftId, undefined)
  for (const payload of payloads) {
    assert.equal(payload.batchId, "token-1")
    assert.equal(payload.sendAt, "2026-12-01T10:00:00Z")
  }
})

test("single scheduled send has no batch id", () => {
  const payloads = scheduledRecipientPayloads(base, false, "token-1", "drf_1", "2026-12-01T10:00:00Z")
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].draftId, "drf_1")
  assert.equal(payloads[0].batchId, undefined)
})
