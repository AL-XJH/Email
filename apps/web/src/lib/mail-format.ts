import DOMPurify from "dompurify"

import type { MailMessage } from "@/lib/api-types"
import type { Language } from "@/lib/language"
import { decodeMimeHeader, generateLabelColor } from "@/lib/utils"

// 标签颜色优先用服务端存的值（seek.li 就是这么做的），缺失时才按名字哈希兜底。
export function labelDotColor(label: { name: string; color?: string | null }): string {
  return label.color || generateLabelColor(label.name).backgroundColor
}

export function senderDisplayName(message: MailMessage) {
  const fromName = decodeMimeHeader(message.fromName?.trim() || "")
  if (fromName) return fromName
  return displayNameFromAddress(message.from)
}

function displayNameFromAddress(value: string) {
  const text = decodeMimeHeader(value.trim())
  const namedAddress = text.match(/^"?([^"<]+?)"?\s*<[^>]+>$/)
  const name = namedAddress?.[1]?.trim()
  if (name) return name
  const address = text.match(/<([^>]+)>/)?.[1]?.trim() || text
  const localPart = address.split("@")[0]?.trim()
  return localPart || text || "未知发件人"
}

export function senderTitle(message: MailMessage) {
  const name = decodeMimeHeader(message.fromName?.trim() || "")
  const from = decodeMimeHeader(message.from)
  return name ? `${name} <${from}>` : from
}

export function attachmentHref(message: MailMessage, attachmentId: string) {
  if (message.externalAccountId) {
    return `/api/mail/external-accounts/${encodeURIComponent(message.externalAccountId)}/attachments/${encodeURIComponent(message.id)}/${encodeURIComponent(attachmentId)}`
  }
  return `/api/mail/attachments/${attachmentId}`
}

export function normalizeTranslationLanguage(language: Language) {
  if (language === "zh-CN") return "zh-CN"
  if (language === "zh-TW") return "zh-TW"
  if (language === "en") return "en"
  return ""
}

export function translationTargetLabel(language: Language) {
  if (language === "zh-CN") return "简体中文"
  if (language === "zh-TW") return "繁體中文"
  return "English"
}

export function cleanAccountName(name: string, email?: string) {
  const value = name.trim()
  if (!value || (email && value.toLowerCase() === email.toLowerCase()))
    return email?.split("@")[0] || "用户"
  return value
}

export function accountInitial(name: string, email?: string) {
  const source = cleanAccountName(name, email)
  const first = Array.from(source.trim())[0]
  return (first || "蓝").toUpperCase()
}

export function stripHtml(html: string) {
  // Never parse untrusted mail HTML into a *detached div*: Chrome still fetches
  // <svg><image>, <video poster> and <picture><source> from an element that was
  // never attached to the document. Inert DOMParser documents do not.
  const doc = new DOMParser().parseFromString(DOMPurify.sanitize(html), "text/html")
  return doc.body?.textContent || ""
}

export function senderAddress(message: MailMessage) {
  return extractAddress(message.from) || extractAddress(message.fromName || "")
}

export function extractAddress(value?: string) {
  const text = decodeMimeHeader((value || "").trim())
  if (!text) return ""
  const bracketAddress = text.match(/<([^>]+)>/)?.[1]?.trim()
  return bracketAddress || text
}

// 外部账号的归档文件夹是「外部 · Gmail · 归档」这种镜像名，系统文件夹则是
// Archive/存档。判断「当前是否在归档」不能只跟字面量比，否则镜像归档里仍显示
// 「归档」、点下去移动目标等于当前文件夹，什么都不发生。
// 只认最后一段，避免把用户自建的「归档项目」误判成系统归档。
function mailFolderLeaf(folder: string) {
  const name = (folder || "").trim().toLowerCase()
  const idx = name.lastIndexOf("·")
  return idx >= 0 ? name.slice(idx + 1).trim() : name
}

export function isArchiveFolder(folder: string) {
  const leaf = mailFolderLeaf(folder)
  return ["archive", "archives", "归档", "存档", "已归档"].includes(leaf)
}

// 外部账号的垃圾邮件/回收站同样是镜像名（「外部 · Gmail · 垃圾邮件」），
// 判断时只看最后一段，避免把用户自建的「垃圾邮件备份」误判成系统文件夹。
export function isSpamFolder(folder: string) {
  const leaf = mailFolderLeaf(folder)
  return leaf === "spam" || leaf === "junk" || leaf.includes("垃圾邮件")
}

export function isTrashFolder(folder: string) {
  const leaf = mailFolderLeaf(folder)
  return (
    leaf === "trash" ||
    leaf === "deleted" ||
    leaf.startsWith("deleted ") ||
    leaf === "bin" ||
    leaf.includes("已删除")
  )
}
