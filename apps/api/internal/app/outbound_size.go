package app

import (
	"errors"
	"fmt"
)

// Keep the existing Postfix limit; this is also enforced by deploy entrypoints.
const postfixMessageSizeLimit int64 = 37748736

var errMessageTooLarge = errors.New("邮件编码后大小超过发送上限")

func outboundMessageSizeLimit(cfg Config) int64 {
	if cfg.SubmissionMaxMessageMB >= 36 {
		return postfixMessageSizeLimit
	}
	limit := int64(cfg.SubmissionMaxMessageMB) * 1024 * 1024
	if cfg.SubmissionMaxMessageMB <= 0 {
		limit = 35 << 20
	}
	if limit > postfixMessageSizeLimit || limit <= 0 {
		return postfixMessageSizeLimit
	}
	return limit
}

func validateOutboundMessageSize(cfg Config, size int64) error {
	limit := outboundMessageSizeLimit(cfg)
	if size > limit {
		return messageTooLargeError(limit)
	}
	return nil
}

func messageTooLargeError(limit int64) error {
	return fmt.Errorf("%w（%d 字节，约 %.2f MiB），请减少附件或正文后重试", errMessageTooLarge, limit, float64(limit)/(1024*1024))
}

// base64WrappedLength returns the encoded length BuildMIME writes for a body
// part: standard base64 wrapped at 76 characters with CRLF line breaks and a
// terminating CRLF. The math matches base64LineWriter exactly, so several parts
// can be summed without encoding megabytes just to measure them.
func base64WrappedLength(raw int64) int64 {
	if raw <= 0 {
		return 0
	}
	encoded := (raw + 2) / 3 * 4
	return encoded + ((encoded-1)/76+1)*2
}

// draftMIMESizeEstimate approximates the wire size of a saved draft.
//
// Draft save used to accept payloads that /mail/send rejects with 413 (two
// 22 MiB attachments are 201 as a draft and 413 as a send), leaving a draft
// that can never be sent. Every expensive part of BuildMIME is deterministic
// from raw lengths (base64 bodies and attachments, small headers), so this is a
// tight upper bound that costs nothing on autosave.
func draftMIMESizeEstimate(subject string, to, cc, bcc []string, bodyText, bodyHTML string, attachmentBytes int64, attachmentCount int) int64 {
	const headerAllowance = 8192
	total := int64(headerAllowance) + int64(len(subject))
	for _, group := range [][]string{to, cc, bcc} {
		for _, addr := range group {
			total += int64(len(addr)) + 4
		}
	}
	total += base64WrappedLength(int64(len(bodyText)))
	total += base64WrappedLength(int64(len(bodyHTML)))
	total += base64WrappedLength(attachmentBytes)
	total += int64(attachmentCount) * 1024
	return total
}

func validateDraftMIMESize(cfg Config, subject string, to, cc, bcc []string, bodyText, bodyHTML string, attachmentBytes int64, attachmentCount int) error {
	limit := outboundMessageSizeLimit(cfg)
	if draftMIMESizeEstimate(subject, to, cc, bcc, bodyText, bodyHTML, attachmentBytes, attachmentCount) > limit {
		return messageTooLargeError(limit)
	}
	return nil
}

// attachmentDecodedBytes upper-bounds the decoded size of a base64 payload from
// its encoded length, for size prechecks that run before any decode.
func attachmentDecodedBytes(contentBase64 string) int64 {
	encoded := int64(len(contentBase64))
	if encoded <= 0 {
		return 0
	}
	return encoded/4*3 + 3
}
