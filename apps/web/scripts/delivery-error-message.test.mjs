import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { deliveryErrorMessage, errorMessage } = sourceLoader()("src/lib/ui-errors")

test("对方 MTA 的 550 应答原样展示，不再被吞成通用文案", () => {
  assert.equal(
    deliveryErrorMessage("550 5.1.1 <nobody@example.test>: Recipient address rejected"),
    "550 5.1.1 <nobody@example.test>: Recipient address rejected"
  )
  assert.equal(deliveryErrorMessage("452 4.2.2 Mailbox full"), "452 4.2.2 Mailbox full")
})

test("通用 errorMessage 仍然隐藏英文技术错误（对比基线）", () => {
  assert.equal(errorMessage("550 5.1.1 Recipient address rejected"), "操作未完成，请稍后重试")
})

test("含汉字但拼接了底层错误的响应不会透传给用户", () => {
  for (const message of [
    "连接失败：dial tcp 10.0.0.8:993: i/o timeout",
    "连接失败：x509: certificate signed by unknown authority",
    "授权成功但邮箱登录失败：User is authenticated but not connected",
    "读取失败：open /var/lib/lanqin.db: permission denied",
  ]) {
    assert.equal(errorMessage(message, 400), "请检查输入内容后重试", message)
  }
})

test("服务端面向用户的中文校验文案仍然原样展示", () => {
  assert.equal(
    errorMessage("该前缀已被保留，请使用其他前缀", 400),
    "该前缀已被保留，请使用其他前缀"
  )
  assert.equal(
    errorMessage("该转发地址仍被收件规则使用：规则 A、规则 B。请先修改或删除这些规则。", 409),
    "该转发地址仍被收件规则使用：规则 A、规则 B。请先修改或删除这些规则。"
  )
})

test("内部队列原因翻成中文", () => {
  assert.equal(
    deliveryErrorMessage("stored message payload is missing"),
    "原始报文已被清理，请重新发送"
  )
  assert.equal(
    deliveryErrorMessage("send attempt interrupted after the last allowed attempt"),
    "发送过程多次中断，已停止自动重试"
  )
  assert.equal(
    deliveryErrorMessage("smtp: no recipient accepted"),
    "所有收件人地址都被邮件服务器拒收"
  )
  assert.equal(
    deliveryErrorMessage("smtp: delivery outcome unknown: EOF"),
    "投递结果未知：服务器可能已经收下，为避免重复投递不会自动重试"
  )
})

test("定时发送的内部失败原因翻成中文", () => {
  assert.equal(deliveryErrorMessage("mailbox not found"), "邮箱不存在或已停用")
  assert.equal(deliveryErrorMessage("mail send permission revoked"), "发信权限已被收回")
  assert.equal(deliveryErrorMessage("invalid scheduled payload"), "定时内容已损坏，请重新发送")
})

test("服务端中文文案原样保留", () => {
  assert.equal(deliveryErrorMessage("草稿已删除，定时发送已取消"), "草稿已删除，定时发送已取消")
})

test("网络层内部错误不暴露原始文本", () => {
  assert.equal(
    deliveryErrorMessage("dial tcp 127.0.0.1:25: connect: connection refused"),
    "无法连接邮件服务器，请稍后重试"
  )
  assert.equal(deliveryErrorMessage("EOF"), "无法连接邮件服务器，请稍后重试")
})

test("多行 SMTP 应答只取第一行并限长", () => {
  assert.equal(
    deliveryErrorMessage("550 5.7.1 blocked\r\nsee https://example.test/policy"),
    "550 5.7.1 blocked"
  )
  const long = deliveryErrorMessage(`550 5.7.1 ${"x".repeat(400)}`)
  assert.ok(long.length <= 201)
  assert.ok(long.endsWith("…"))
})

test("空错误返回空串", () => {
  assert.equal(deliveryErrorMessage(""), "")
  assert.equal(deliveryErrorMessage(undefined), "")
  assert.equal(deliveryErrorMessage(null), "")
})
