import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const load = sourceLoader({ window: {}, document: {}, localStorage: { getItem: () => null } })
const { normalizeDraftAction } = load("src/components/mail-rule-utils.ts")

function assertMove(action, want) {
  const result = normalizeDraftAction(action, [])
  assert.equal(result.type, "move")
  assert.equal(result.value, want)
}

// 选择「移动到 → 自定义文件夹」后输入框要能清空再输入。旧实现每次 onChange
// 都把空值写成 Archive，输入框清不空，规则最终会归档或建出 Archive账单 这类
// 拼接名文件夹。
test("move action keeps an empty custom folder while editing", () => {
  assertMove({ type: "move", value: "" }, "")
  assertMove({ type: "move", value: "Archive" }, "Archive")
  assertMove({ type: "move" }, "")
})
