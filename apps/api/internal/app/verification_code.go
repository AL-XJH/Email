package app

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

// 验证码识别。
//
// 旧实现是「含关键词的那一行里找第一个 4-8 位数字」。遇到营销邮件就完蛋：
// NVIDIA 的新闻邮件整封正文是一行 2600 字的段落，里面有 "promo code PERPLEXITYRTX"，
// 也有 "GeForce 8800 GTX"，于是 8800 被当成验证码。
//
// 现在是「关键词后面一小段窗口内」取值：真验证码永远紧跟在关键词后面
// （验证码：857149 / code is 638204 / passcode 5521），营销文里的数字离关键词很远。
// 和前端 apps/web/src/lib/verification-code.ts 保持一致。
var (
	verificationKeywordPattern = regexp.MustCompile(`(?i)(验证码|校验码|动态码|安全码|确认码|一次性(?:代码|密码|验证码|口令)|临时(?:代码|密码|验证码|口令)|登录(?:代码|密码|码)|认证代码|verification\s*code|verify\s*code|single[\s-]?use\s*code|security\s*code|login\s*code|sign[\s-]?in\s*code|authentication\s*code|passcode|one[\s-]?time\s*(?:code|password)|\botp\b|\bcode\b)`)
	// 有些服务把说明写成一句话，验证码放在句末：
	// "Please enter the code to verify your account. 264248"
	// 通用窗口只有 24 字，够不到句末数字；只在明确的
	// enter ... code ... verify/account 结构里放宽窗口，避免营销邮件误判。
	verificationInstructionPattern = regexp.MustCompile(`(?i)\b(?:enter|input|type|use|submit)\b[^\n]{0,40}?\bcode\b[^\n]{0,80}?\b(?:verify|verification|confirm|account|login|sign[\s-]?in)\b[^\n]{0,40}?\b(\d{4,8})\b`)
	verificationNumericPattern     = regexp.MustCompile(`\b(\d{4,8})\b`)
	verificationMixedPattern       = regexp.MustCompile(`\b([0-9A-Za-z]{5,8})\b`)
)

const (
	// verificationScanLimit 只看正文前若干字符：验证码永远在开头几段，
	// 全文扫描对几万字的长邮件是纯浪费。
	verificationScanLimit = 8000
	// verificationWindow 关键词之后最多看这么多个字符。
	verificationWindow = 24
)

// URL 参数里的数字不算验证码（?code=8800 / /8800.html）。
const verificationGlueChars = "/=-_.%&?"

func gluedToURL(window string, index int) bool {
	if index <= 0 {
		return false
	}
	return strings.ContainsRune(verificationGlueChars, rune(window[index-1]))
}

// clipRunes 只取前 limit 个 rune，避免对整行后缀做正则扫描。
func clipRunes(s string, limit int) string {
	count := 0
	for i := range s {
		if count == limit {
			return s[:i]
		}
		count++
	}
	return s
}

func codeInWindow(rest string) string {
	// 匹配起点不超过窗口，最长验证码 8 位，再多留 1 个字符供 \b 判断右边界。
	rest = clipRunes(rest, verificationWindow+9)
	for _, loc := range verificationNumericPattern.FindAllStringSubmatchIndex(rest, -1) {
		if utf8.RuneCountInString(rest[:loc[2]]) > verificationWindow {
			break
		}
		if !gluedToURL(rest, loc[2]) {
			return rest[loc[2]:loc[3]]
		}
	}
	for _, loc := range verificationMixedPattern.FindAllStringSubmatchIndex(rest, -1) {
		if utf8.RuneCountInString(rest[:loc[2]]) > verificationWindow {
			break
		}
		code := rest[loc[2]:loc[3]]
		if strings.ContainsAny(code, "0123456789") && !gluedToURL(rest, loc[2]) {
			return code
		}
	}
	return ""
}

// 正文优先、主题兜底：主题里常出现日期、期号这类数字，
// 真正的验证码基本都在正文那句「验证码：xxxx」里。
func extractVerificationCode(subject, text string) string {
	// 先截断正文再拼主题，否则长正文会把末尾的主题（兜底来源）整体截掉。
	text = clipRunes(text, verificationScanLimit)
	body := strings.TrimSpace(text + "\n" + subject)
	if body == "" {
		return ""
	}
	for _, line := range strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n") {
		if !strings.ContainsAny(line, "0123456789") {
			continue
		}
		for _, loc := range verificationInstructionPattern.FindAllStringSubmatchIndex(line, -1) {
			// 链接路径里的数字（https://example.com/v/12345678）不是验证码。
			if !gluedToURL(line, loc[2]) {
				return line[loc[2]:loc[3]]
			}
		}
		for _, loc := range verificationKeywordPattern.FindAllStringIndex(line, -1) {
			rest := line[loc[1]:]
			if code := codeInWindow(rest); code != "" {
				return code
			}
		}
	}
	return ""
}
