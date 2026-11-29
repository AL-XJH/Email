import assert from "node:assert/strict"
import test from "node:test"
import fs from "node:fs"

// Turnstile token 是一次性的：登录失败后不换 widget，用户会看到「验证成功」，
// 但下一次提交必然带已消费的 token 被拒。这里锁住「失败时清 token + 换 key」。
const source = fs.readFileSync(new URL("../src/pages/login.tsx", import.meta.url), "utf8")

test("failed login clears and remounts the Turnstile widget", () => {
  const start = source.indexOf("onError:")
  const end = source.indexOf("const linuxDoTwoFactorRequired")
  assert.ok(start > -1 && end > start, "login onError block not found")
  const block = source.slice(start, end)
  assert.match(block, /setTurnstileToken\(""\)/)
  assert.match(block, /setTurnstileResetKey\(\(key\) => key \+ 1\)/)
  assert.match(source, /<TurnstileBox\s+key=\{turnstileResetKey\}/)
})
