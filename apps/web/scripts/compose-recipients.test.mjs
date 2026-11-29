import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const load = sourceLoader({})
const { separateRecipientPayloads } = load("src/lib/compose-recipients.ts")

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
