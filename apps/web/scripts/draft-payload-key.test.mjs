import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const load = sourceLoader({})
const { draftPayloadKey } = load("src/lib/draft-payload-key.ts")

const composed = {
  mailboxId: "mbx_1",
  to: ["a@example.test"],
  cc: [],
  bcc: [],
  subject: "Re: hi",
  text: "body",
  html: "<p>body</p>",
  clientToken: "token-1",
  inReplyTo: "<m@example.test>",
  references: "<m@example.test>",
  attachments: [{ filename: "x.txt", contentType: "text/plain", contentBase64: "" }],
}

// 初始化路径以前只序列化 8 个字段，自动保存比较的是带 clientToken/
// inReplyTo/references 的完整 payload，两者永远不相等：新打开草稿或预填
// 收件人的回信第一帧就被判成脏，5 秒后重写一次草稿，点取消也会落一份。
test("seeding key matches the composed payload key", () => {
  const seeded = draftPayloadKey(
    {
      mailboxId: "mbx_1",
      to: ["a@example.test"],
      cc: [],
      bcc: [],
      subject: "Re: hi",
      text: "body",
      html: "<p>body</p>",
      clientToken: "token-1",
      inReplyTo: "<m@example.test>",
      references: "<m@example.test>",
    },
    ""
  )
  assert.equal(seeded, draftPayloadKey(composed, ""))
})

test("a real edit changes the key and missing optionals normalise to empty", () => {
  assert.notEqual(
    draftPayloadKey(composed, ""),
    draftPayloadKey({ ...composed, subject: "Re: hi!" }, "")
  )
  assert.equal(
    draftPayloadKey({ ...composed, clientToken: undefined, inReplyTo: undefined }, "d1"),
    draftPayloadKey({ ...composed, clientToken: "", inReplyTo: "" }, "d1")
  )
})

test("rotating the client token does not change the key", () => {
  assert.equal(
    draftPayloadKey(composed, "d1"),
    draftPayloadKey({ ...composed, clientToken: "token-2" }, "d1")
  )
  assert.notEqual(
    draftPayloadKey(composed, "d1"),
    draftPayloadKey({ ...composed, clientToken: "" }, "d1")
  )
})
