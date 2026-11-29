import type { SendPayload } from "./api-types"

// 「分别发送」= 每个收件人单独一封、彼此看不到地址。立即发送与定时发送
// 必须共用同一套拆分：定时路径以前直接复用整封 payload，勾了「分别发送」
// 到点仍是一封把所有人放在 To 里的群发。
export function separateRecipientPayloads(
  payload: SendPayload,
  sendSeparately: boolean,
  clientToken: string
): SendPayload[] {
  const recipients = Array.from(new Set([...payload.to, ...payload.cc, ...payload.bcc]))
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
