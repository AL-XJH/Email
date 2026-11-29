// Preflight budget; the server checks the exact serialized MIME length.
export const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_ENCODED_MESSAGE_BYTES = 35 * 1024 * 1024
// 与后端 maxAttachmentsPerMessage 对齐（apps/api/internal/app/mail_handlers.go）。
export const MAX_ATTACHMENT_COUNT = 20

export type AttachmentLimitProblem = "count" | "file-size" | "total-size" | null

// 发送前的附件闸门。转发一封带 21 个附件的邮件时，原邮件附件是直接塞进
// 写作窗口的，不经过「添加附件」那层 20 个的上限；只靠服务端 400 会让用户
// 在点发送后才知道，且错误文案是英文的 "too many attachments: max 20"。
export function attachmentLimitProblem(
  files: ReadonlyArray<{ size: number }>,
  limits: { maxCount: number; maxFileBytes: number; maxTotalBytes: number }
): AttachmentLimitProblem {
  if (files.length > limits.maxCount) return "count"
  if (limits.maxFileBytes > 0 && files.some((file) => file.size > limits.maxFileBytes))
    return "file-size"
  const total = files.reduce((sum, file) => sum + file.size, 0)
  if (total > limits.maxTotalBytes) return "total-size"
  return null
}

function base64PartBytes(bytes: number) {
  const encoded = 4 * Math.ceil(bytes / 3)
  return encoded + 2 * Math.ceil(encoded / 76)
}

export function estimatedMIMEBytes(
  files: ReadonlyArray<{ size: number }>,
  text: string,
  html: string
) {
  const encoder = new TextEncoder()
  // Reserve MIME boundaries and headers, including encoded attachment names.
  return (
    64 * 1024 +
    files.reduce((total, file) => total + base64PartBytes(file.size) + 1024, 0) +
    base64PartBytes(encoder.encode(text).byteLength) +
    base64PartBytes(encoder.encode(html).byteLength)
  )
}
