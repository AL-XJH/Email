import type { ScheduleSendPayload, SendPayload } from "./api-types"

// 地址输入框的分隔规则：不能按空白直接 split——`John Doe <john@example.com>`
// 会被拆成三段。中英文逗号/分号与中文顿号永远分隔；空白只在当前已是一整个
// 地址时才分隔。
const recipientSeparators = new Set([",", ";", "，", "；", "、"])

export function splitEmails(s: string): string[] {
  const out: string[] = []
  let current = ""
  let quote = false
  let angle = 0
  const push = () => {
    const value = current.trim()
    if (value) out.push(value)
    current = ""
  }
  for (const ch of s) {
    if (ch === '"') {
      quote = !quote
      current += ch
      continue
    }
    if (!quote && ch === "<") angle += 1
    if (!quote && ch === ">" && angle > 0) angle -= 1
    if (!quote && angle === 0 && recipientSeparators.has(ch)) {
      push()
      continue
    }
    if (!quote && angle === 0 && /\s/.test(ch)) {
      if (!current.includes("@")) {
        current += " "
      } else if (current.includes(">") || !current.includes("<")) {
        push()
      } else {
        current += " "
      }
      continue
    }
    current += ch
  }
  push()
  return out
}

// 同一收件人可能在不同字段里写法不同（显示名、大小写、To/Cc 重复）。分别发送
// 必须按真实地址去重；否则同一个人会收到两封，而后端对单封内的重复地址是合并的。
export function recipientKey(address: string): string {
  const trimmed = address.trim()
  const open = trimmed.lastIndexOf("<")
  const close = trimmed.lastIndexOf(">")
  const inside = open >= 0 && close > open ? trimmed.slice(open + 1, close) : trimmed
  return inside.trim().toLowerCase()
}

// 「分别发送」= 每个收件人单独一封、彼此看不到地址。立即发送与定时发送
// 必须共用同一套拆分：定时路径以前直接复用整封 payload，勾了「分别发送」
// 到点仍是一封把所有人放在 To 里的群发。
export function separateRecipientPayloads(
  payload: SendPayload,
  sendSeparately: boolean,
  clientToken: string
): SendPayload[] {
  const seen = new Set<string>()
  const recipients: string[] = []
  for (const address of [...payload.to, ...payload.cc, ...payload.bcc]) {
    const key = recipientKey(address)
    if (!key || seen.has(key)) continue
    seen.add(key)
    recipients.push(address)
  }
  if (!sendSeparately || recipients.length === 0) return [payload]
  return recipients.map((recipient) => ({
    ...payload,
    to: [recipient],
    cc: [],
    bcc: [],
    // 每个收件人独立幂等键，否则第二个人会被服务端当成重放。
    clientToken: `${clientToken}:${recipient}`,
  }))
}

// 分别发送 + 定时：每个收件人一条排期。draftId 只挂第一条——第一条发送会
// 把草稿移走，其余排期若也带 draftId 会被「草稿已不在」闸门取消。整批共享
// batchId，用户删草稿时后端才能把其余收件人的排期一起取消，否则只撤第一条，
// 剩下的人照常收到。
export function scheduledRecipientPayloads(
  payload: SendPayload,
  sendSeparately: boolean,
  clientToken: string,
  draftId: string | undefined,
  sendAt: string
): ScheduleSendPayload[] {
  const separated = separateRecipientPayloads(payload, sendSeparately, clientToken)
  return separated.map((item, index) => ({
    ...item,
    draftId: index === 0 ? draftId || undefined : undefined,
    batchId: separated.length > 1 ? clientToken : undefined,
    sendAt,
  }))
}
