import type { DraftPayload } from "./api-types"

// 自动保存用「上次保存的 payload」和当前 payload 的字符串比较来判断脏。
// 以前两边的对象形状不一样（初始化只拼了 8 个字段，当前 payload 还带
// clientToken/inReplyTo/references），新打开的草稿或预填好收件人的回信第一帧
// 就被判成已修改，5 秒后无条件重写一次草稿；点「取消」也会先落一份草稿。
// 这里固定字段与顺序，两个路径必须都用它。
export function draftPayloadKey(payload: DraftPayload, draftId: string): string {
  return JSON.stringify({
    mailboxId: payload.mailboxId ?? "",
    to: payload.to,
    cc: payload.cc,
    bcc: payload.bcc,
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
    // 只比较是否存在，不比较 token 实际值：草稿被删除后重建会轮换 token，
    // 正文没变时不应因此再触发一次自动保存。
    clientToken: Boolean(payload.clientToken),
    inReplyTo: payload.inReplyTo ?? "",
    references: payload.references ?? "",
    draftId,
  })
}
