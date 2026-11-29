import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { replySelfAddresses, firstRecipientOutsideSelf } = sourceLoader()("src/lib/mail-format")

test("外部账号用户名必须计入「自己」地址集合", () => {
  const self = replySelfAddresses("xjh@alxjh.cn", "xjh@alxjh.cn", "xjh@gmail.com")
  assert.equal(self.has("xjh@gmail.com"), true)
  assert.equal(self.has("xjh@alxjh.cn"), true)
  // 回复 Gmail「已发送」里的信：收件人是账号自己，必须换成原收件人。
  assert.equal(
    firstRecipientOutsideSelf(["xjh@gmail.com", "bob@example.com"], self),
    "bob@example.com"
  )
  assert.equal(firstRecipientOutsideSelf(["xjh@gmail.com"], self), "")
})

test("带显示名的地址按尖括号里的地址比较", () => {
  const self = replySelfAddresses('"Gmail" <xjh@gmail.com>')
  assert.deepEqual([...self], ["xjh@gmail.com"])
  assert.equal(
    firstRecipientOutsideSelf(["xjh@gmail.com", "Carol <carol@example.com>"], self),
    "carol@example.com"
  )
})

test("空值/非地址不会进入集合", () => {
  const self = replySelfAddresses(undefined, "", "Gmail")
  assert.equal(self.size, 0)
})
