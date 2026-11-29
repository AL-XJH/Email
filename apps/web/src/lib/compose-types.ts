import type { UiText } from "@/lib/language"

export type ComposeDraft = {
  key: string
  id?: string
  mailboxId?: string
  to?: string
  cc?: string
  bcc?: string
  subject?: string
  text?: string
  html?: string
  inReplyTo?: string
  references?: string
  files?: File[]
  // 从草稿/原邮件加载时下载失败的附件名。缺一个附件不应该让整封草稿打不开，
  // 但不能静默丢掉——编辑器里要明确提示「发送时不会包含」。
  missingAttachments?: string[]
  isDraft?: boolean
}

export type ComposeSendIntent = {
  title: string
  description: UiText
  confirmText: string
  onConfirm: () => void
}
