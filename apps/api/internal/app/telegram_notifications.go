package app

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"
)

const (
	defaultTelegramAPIBaseURL        = "https://api.telegram.org"
	telegramNotificationMaxAttempts  = 10
	telegramNotificationTestCooldown = 10 * time.Second
	// 推送总长度（消息头 + 正文 + 时间）最多 200 字；超出部分截断。
	telegramNotificationTextBudget = 200
	// 只留一个省略号：后面没有可点的地方，写「完整内容请点打开邮件」是废话。
	telegramTruncatedHint = "…"
)

var (
	telegramBotTokenPattern = regexp.MustCompile(`^[0-9]{5,20}:[A-Za-z0-9_-]{20,100}$`)
	telegramChatIDPattern   = regexp.MustCompile(`^(?:-?[0-9]{1,20}|@[A-Za-z0-9_]{5,32})$`)
	telegramHTMLTagPattern  = regexp.MustCompile(`<[^>]*>`)
	// Linux.do（Discourse）通知邮件里的话题链接，推送按钮直接跳这里。
	telegramLinuxDoTopicPattern = regexp.MustCompile(`https?://linux\.do/t/topic/\d+(?:/\d+)?`)
)

type TelegramSettings struct {
	Available       bool       `json:"available"`
	Configured      bool       `json:"configured"`
	TokenSet        bool       `json:"tokenSet"`
	BotUsername     string     `json:"botUsername"`
	ChatID          string     `json:"chatId"`
	Enabled         bool       `json:"enabled"`
	LastDeliveredAt *time.Time `json:"lastDeliveredAt,omitempty"`
	LastError       string     `json:"lastError,omitempty"`
}

type telegramSettingsRecord struct {
	UserID             string
	BotTokenCiphertext string
	BotUsername        string
	ChatID             string
	Enabled            bool
	LastTestAt         time.Time
	LastDeliveredAt    time.Time
	LastError          string
}

type telegramNotificationPayload struct {
	Text string `json:"text"`
	// Parts 是整封邮件拆出来的多条消息（按顺序发）。为空时退回发 Text。
	Parts []string `json:"parts,omitempty"`
	URL   string   `json:"url,omitempty"`
	// Code 是识别出的验证码，仅用于给消息挂「复制验证码」按钮。
	Code string `json:"code,omitempty"`
	// 下面四个是原文，发送前如果判定为外文会在 worker 里翻成中文重新拼 Parts。
	// 存原文而不是只存译文：翻译失败还能退回原文发，重试也不用重新收信。
	Subject string `json:"subject,omitempty"`
	Body    string `json:"body,omitempty"`
	Mailbox string `json:"mailbox,omitempty"`
	From    string `json:"from,omitempty"`
	// Source 区分普通新邮件与 Linux.do 通知（Discourse 模板），决定消息头的
	// 第一行前缀和第二行的标签：Linux.do 的「发件人」其实是回复人/发信人。
	Source string `json:"source,omitempty"`
	// TopicURL 是 Linux.do 通知里的话题链接，有它时按钮直接跳话题而不是站内邮件。
	TopicURL string `json:"topicUrl,omitempty"`
	// SentAt 是收信时间（RFC3339Nano），用来在消息末尾显示「01/02 · 15:04」。
	SentAt string `json:"sentAt,omitempty"`
}

type telegramAPIResponse struct {
	OK          bool   `json:"ok"`
	Description string `json:"description"`
	Result      struct {
		Username string `json:"username"`
		From     struct {
			Username string `json:"username"`
		} `json:"from"`
	} `json:"result"`
	Parameters struct {
		RetryAfter int `json:"retry_after"`
	} `json:"parameters"`
}

type telegramDeliveryError struct {
	message    string
	retryAfter time.Duration
	permanent  bool
}

func (e *telegramDeliveryError) Error() string { return e.message }

func (a *App) handleGetTelegramSettings(w http.ResponseWriter, r *http.Request) {
	item, err := a.telegramSettingsSnapshot(r.Context(), currentUser(r).ID)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to load Telegram settings")
		return
	}
	respondJSON(w, http.StatusOK, item)
}

func (a *App) handleSaveTelegramSettings(w http.ResponseWriter, r *http.Request) {
	if strings.TrimSpace(a.config().NotificationSecretKey) == "" {
		respondError(w, http.StatusServiceUnavailable, "Telegram notifications are not available")
		return
	}
	user := currentUser(r)
	var req struct {
		BotToken        string `json:"botToken"`
		ChatID          string `json:"chatId"`
		Enabled         bool   `json:"enabled"`
		CurrentPassword string `json:"currentPassword"`
	}
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	chatID := strings.TrimSpace(req.ChatID)
	if !telegramChatIDPattern.MatchString(chatID) {
		badRequest(w, errors.New("invalid Telegram chat ID"))
		return
	}
	existing, err := a.telegramSettingsRecord(r.Context(), user.ID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		respondError(w, http.StatusInternalServerError, "failed to load Telegram settings")
		return
	}
	// 建立或改指「把邮件持续外发到第三方」的通道，跟改密/2FA/API token 同级：
	// 光有会话不足以证明是本人。只停用（enabled 由真变假且目标没动）保持免密，
	// 否则发现通道被人改掉时无法第一时间掐断。
	targetChanged := strings.TrimSpace(req.BotToken) != "" || chatID != existing.ChatID
	if targetChanged || (req.Enabled && !existing.Enabled) {
		if !a.requireAdminReauth(w, r, req.CurrentPassword) {
			return
		}
	}
	token := strings.TrimSpace(req.BotToken)
	ciphertext := existing.BotTokenCiphertext
	if token == "" {
		if ciphertext == "" {
			badRequest(w, errors.New("Telegram bot token is required"))
			return
		}
		token, err = a.decryptNotificationSecret(ciphertext)
		if err != nil {
			respondError(w, http.StatusInternalServerError, "failed to read Telegram credentials")
			return
		}
	} else {
		if !telegramBotTokenPattern.MatchString(token) {
			badRequest(w, errors.New("invalid Telegram bot token"))
			return
		}
		ciphertext, err = a.encryptNotificationSecret(token)
		if err != nil {
			respondError(w, http.StatusInternalServerError, "failed to protect Telegram credentials")
			return
		}
	}
	botUsername := existing.BotUsername
	if req.Enabled || strings.TrimSpace(req.BotToken) != "" || existing.BotTokenCiphertext == "" {
		botUsername, err = a.lookupTelegramBot(r.Context(), token)
		if err != nil {
			respondError(w, http.StatusBadGateway, err.Error())
			return
		}
	}
	now := a.now().UTC().Format(time.RFC3339Nano)
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to save Telegram settings")
		return
	}
	defer tx.Rollback()
	query := upsertSQL(databaseDriverSQLite, `INSERT INTO telegram_notification_settings(user_id,bot_token_ciphertext,bot_username,chat_id,enabled,last_error,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?)`, `(user_id)`,
		`bot_token_ciphertext=excluded.bot_token_ciphertext,bot_username=excluded.bot_username,chat_id=excluded.chat_id,enabled=excluded.enabled,last_error='',updated_at=excluded.updated_at`,
		`bot_token_ciphertext=VALUES(bot_token_ciphertext),bot_username=VALUES(bot_username),chat_id=VALUES(chat_id),enabled=VALUES(enabled),last_error='',updated_at=VALUES(updated_at)`)
	if _, err := tx.ExecContext(r.Context(), query, user.ID, ciphertext, botUsername, chatID, boolInt(req.Enabled), "", now, now); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to save Telegram settings")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `DELETE FROM telegram_notification_outbox WHERE user_id=? AND delivered_at IS NULL`, user.ID); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to reset pending Telegram notifications")
		return
	}
	if err := tx.Commit(); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to save Telegram settings")
		return
	}
	a.log.Info("telegram notification settings updated", "user_id", user.ID,
		"enabled", req.Enabled, "target_changed", targetChanged, "client_ip", r.RemoteAddr)
	item, err := a.telegramSettingsSnapshot(r.Context(), user.ID)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to load Telegram settings")
		return
	}
	respondJSON(w, http.StatusOK, item)
}

func (a *App) handleDeleteTelegramSettings(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to delete Telegram settings")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), `DELETE FROM telegram_notification_outbox WHERE user_id=? AND delivered_at IS NULL`, user.ID); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to delete Telegram settings")
		return
	}
	result, err := tx.ExecContext(r.Context(), `DELETE FROM telegram_notification_settings WHERE user_id=?`, user.ID)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to delete Telegram settings")
		return
	}
	if n, _ := result.RowsAffected(); n == 0 {
		respondError(w, http.StatusNotFound, "Telegram settings not found")
		return
	}
	if err := tx.Commit(); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to delete Telegram settings")
		return
	}
	respondJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleTestTelegramSettings(w http.ResponseWriter, r *http.Request) {
	if strings.TrimSpace(a.config().NotificationSecretKey) == "" {
		respondError(w, http.StatusServiceUnavailable, "Telegram notifications are not available")
		return
	}
	user := currentUser(r)
	settings, err := a.telegramSettingsRecord(r.Context(), user.ID)
	if errors.Is(err, sql.ErrNoRows) {
		respondError(w, http.StatusNotFound, "Telegram settings not found")
		return
	}
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to load Telegram settings")
		return
	}
	now := a.now().UTC()
	nowText := now.Format(time.RFC3339Nano)
	cooldownThreshold := now.Add(-telegramNotificationTestCooldown).Format(time.RFC3339Nano)
	result, err := a.db.ExecContext(r.Context(), `UPDATE telegram_notification_settings SET last_test_at=?,updated_at=?
		WHERE user_id=? AND (last_test_at IS NULL OR last_test_at<=?)`, nowText, nowText, user.ID, cooldownThreshold)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to test Telegram settings")
		return
	}
	if affected, err := result.RowsAffected(); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to test Telegram settings")
		return
	} else if affected == 0 {
		respondError(w, http.StatusTooManyRequests, "please wait before testing Telegram again")
		return
	}
	if err := a.deliverTelegramMessage(r.Context(), settings, telegramNotificationPayload{Text: "LanQin Email Telegram 通知测试成功。"}); err != nil {
		a.recordTelegramSettingsError(r.Context(), user.ID, err)
		respondError(w, http.StatusBadGateway, err.Error())
		return
	}
	_, _ = a.db.ExecContext(r.Context(), `UPDATE telegram_notification_settings SET last_delivered_at=?,last_error='',updated_at=? WHERE user_id=?`, nowText, nowText, user.ID)
	respondJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// handleResendTelegramNotification 手动把某一封已有邮件重新推进 Telegram 队列。
// 只允许邮箱主人、且具备收件规则权限；事件 key 用一次性 ruleID，避免与原
// 规则已经发过的 outbox 行冲突。
func (a *App) handleResendTelegramNotification(w http.ResponseWriter, r *http.Request) {
	if strings.TrimSpace(a.config().NotificationSecretKey) == "" {
		respondError(w, http.StatusServiceUnavailable, "Telegram notifications are not available")
		return
	}
	user := currentUser(r)
	messageID := strings.TrimSpace(chi.URLParam(r, "id"))
	if messageID == "" {
		badRequest(w, errors.New("message id is required"))
		return
	}
	var mailboxID string
	err := a.db.QueryRowContext(r.Context(), `SELECT m.mailbox_id FROM messages m
		JOIN mailboxes mb ON mb.id=m.mailbox_id
		WHERE m.id=? AND mb.user_id=?`, messageID, user.ID).Scan(&mailboxID)
	if errors.Is(err, sql.ErrNoRows) {
		respondError(w, http.StatusNotFound, "message not found")
		return
	}
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to load message")
		return
	}
	if err := a.enqueueTelegramNotification(r.Context(), user.ID, mailboxID, messageID, newID("manual"), true); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to enqueue Telegram notification")
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *App) telegramSettingsSnapshot(ctx context.Context, userID string) (TelegramSettings, error) {
	out := TelegramSettings{Available: strings.TrimSpace(a.config().NotificationSecretKey) != ""}
	record, err := a.telegramSettingsRecord(ctx, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return out, nil
	}
	if err != nil {
		return TelegramSettings{}, err
	}
	out.Configured = record.BotTokenCiphertext != "" && record.ChatID != ""
	out.TokenSet = record.BotTokenCiphertext != ""
	out.BotUsername = record.BotUsername
	out.ChatID = record.ChatID
	out.Enabled = record.Enabled
	if !record.LastDeliveredAt.IsZero() {
		value := record.LastDeliveredAt
		out.LastDeliveredAt = &value
	}
	out.LastError = record.LastError
	return out, nil
}

func (a *App) telegramSettingsRecord(ctx context.Context, userID string) (telegramSettingsRecord, error) {
	var item telegramSettingsRecord
	var enabled int
	var lastTest, lastDelivered sql.NullString
	err := a.db.QueryRowContext(ctx, `SELECT user_id,bot_token_ciphertext,bot_username,chat_id,enabled,last_test_at,last_delivered_at,last_error
		FROM telegram_notification_settings WHERE user_id=?`, userID).
		Scan(&item.UserID, &item.BotTokenCiphertext, &item.BotUsername, &item.ChatID, &enabled, &lastTest, &lastDelivered, &item.LastError)
	item.Enabled = intBool(enabled)
	if lastTest.Valid {
		item.LastTestAt = parseTime(lastTest.String)
	}
	if lastDelivered.Valid {
		item.LastDeliveredAt = parseTime(lastDelivered.String)
	}
	return item, err
}

func (a *App) telegramConfiguredForUser(ctx context.Context, userID string) (bool, error) {
	if strings.TrimSpace(a.config().NotificationSecretKey) == "" {
		return false, nil
	}
	var count int
	err := a.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM telegram_notification_settings WHERE user_id=? AND enabled=1 AND bot_token_ciphertext<>'' AND chat_id<>''`, userID).Scan(&count)
	return count > 0, err
}

// telegramNotificationTooOld 判断这封信是不是「补同步进来的旧邮件」。
// 0 表示不限制；时间解析不出来时按新邮件处理，宁可多推一条也不吞掉。
func (a *App) telegramNotificationTooOld(receivedAt string) bool {
	return a.ruleDeliveryTooOld(parseTime(receivedAt))
}

func (a *App) enqueueTelegramNotification(ctx context.Context, userID, mailboxID, messageID, ruleID string, force bool) error {
	// 规则保存后权限可能被收回：每次发送前重新校验，不能只看规则还在不在。
	user, err := a.userByID(ctx, userID)
	if err != nil {
		return err
	}
	if user.Disabled || !userHasPermission(user, PermissionMailRules) || !userHasPermission(user, PermissionMailAccess) || !userHasPermission(user, PermissionMailRead) {
		return nil
	}
	configured, err := a.telegramConfiguredForUser(ctx, userID)
	if err != nil {
		return err
	}
	if !configured {
		return nil
	}
	var mailboxAddress, fromAddress, fromName, subject, snippet, bodyText, bodyHTML, receivedAt string
	err = a.db.QueryRowContext(ctx, `SELECT mb.address,m.from_addr,COALESCE(m.from_name,''),m.subject,m.snippet,COALESCE(m.body_text,''),COALESCE(m.body_html,''),COALESCE(m.received_at,'')
		FROM messages m JOIN mailboxes mb ON mb.id=m.mailbox_id WHERE m.id=? AND m.mailbox_id=? AND mb.user_id=?`, messageID, mailboxID, userID).
		Scan(&mailboxAddress, &fromAddress, &fromName, &subject, &snippet, &bodyText, &bodyHTML, &receivedAt)
	if err != nil {
		return err
	}
	// 外部 IMAP 首次同步、Maildir 补扫会把几周前的旧邮件整批导进来。这些不是
	// 「新到的信」，推 Telegram 只会刷屏；按到达时间拦掉，手动重推不受限。
	if !force && a.telegramNotificationTooOld(receivedAt) {
		return nil
	}
	// 验证码常在第 2、3 才出现，摘要里没有，所以正文一起扫。
	code := extractVerificationCode(subject, bodyText)
	// 直接推整封正文：纯文本优先，纯 HTML 邮件先转成可读文本。
	body := emailPlainBody(bodyText, bodyHTML, snippet)
	fromLabel := telegramDisplayName(fromName)
	if strings.TrimSpace(fromName) == "" {
		fromLabel = telegramDisplayName(fromAddress)
	}
	// Linux.do（Discourse）的通知邮件自带「访问话题…或者回复此电子邮件以进行回复。」
	// 和退订尾巴：推送里是死文字，点了也回不了信，去掉；话题链接改挂到按钮上。
	topicURL := telegramLinuxDoTopic(body)
	source := telegramSourceMail
	if telegramIsLinuxDoNotification(fromAddress) {
		source = telegramSourceLinuxDo
		body = stripLinuxDoFooter(body)
	}
	// 外部邮箱导入的邮件在网页端只能从外部账号视图打开，深链要带上账号 id。
	var externalAccountID string
	if err := a.db.QueryRowContext(ctx, `SELECT COALESCE((SELECT account_id FROM external_imap_messages WHERE local_message_id=? LIMIT 1),'')`, messageID).Scan(&externalAccountID); err != nil {
		externalAccountID = ""
	}
	actionURL := a.telegramMessageURLFor(mailboxID, messageID, externalAccountID)
	if source == telegramSourceLinuxDo && topicURL != "" {
		actionURL = topicURL
	}
	parts := telegramMessagePartsFor(telegramMessageContent{
		Source:     source,
		From:       fromLabel,
		Subject:    subject,
		Body:       body,
		ReceivedAt: receivedAt,
		Budget:     telegramNotificationTextBudget,
	})
	payload := telegramNotificationPayload{
		Text:     parts[0],
		Parts:    parts,
		URL:      actionURL,
		Code:     code,
		Subject:  subject,
		Body:     body,
		Mailbox:  mailboxAddress,
		From:     fromLabel,
		Source:   source,
		TopicURL: topicURL,
		SentAt:   receivedAt,
	}
	now := a.now().UTC().Format(time.RFC3339Nano)
	eventKey := "telegram:" + ruleID + ":" + messageID
	query := insertIgnoreSQL(databaseDriverSQLite, `INSERT INTO telegram_notification_outbox(id,event_key,user_id,mailbox_id,message_id,rule_id,payload_json,next_attempt_at,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?)`, `(event_key)`)
	_, err = a.db.ExecContext(ctx, query, newID("tgn"), eventKey, userID, mailboxID, messageID, ruleID, jsonEncode(payload), now, now, now)
	return err
}

// telegramIsLinuxDoNotification 判断这封信是不是 Linux.do 的通知邮件。
// 只看发件域：Linux.do 的回复通知、点赞、私信都从 @linux.do 发出。
func telegramIsLinuxDoNotification(fromAddress string) bool {
	addr := strings.ToLower(strings.TrimSpace(fromAddress))
	if i := strings.LastIndex(addr, "<"); i >= 0 {
		addr = strings.Trim(addr[i:], "<> ")
	}
	if at := strings.LastIndex(addr, "@"); at >= 0 {
		addr = addr[at:]
	}
	return strings.HasSuffix(addr, "@linux.do")
}

// telegramLinuxDoTopic 从正文里取 Linux.do 话题链接，取不到返回空串。
func telegramLinuxDoTopic(body string) string {
	return telegramLinuxDoTopicPattern.FindString(body)
}

// stripLinuxDoFooter 去掉 Discourse 通知邮件末尾的「---／访问话题…／要退订…」。
// 这几行在 Telegram 里是死文字（点了不能直接回信），改成按钮跳话题更直接。
// 只在识别为 Linux.do 通知时调用，普通邮件里的分隔线不动。
func stripLinuxDoFooter(body string) string {
	lines := strings.Split(body, "\n")
	cut := -1
	for i, line := range lines {
		if strings.Contains(line, "访问话题") || strings.Contains(line, "回复此电子邮件") || strings.Contains(line, "要退订") {
			cut = i
			break
		}
	}
	if cut < 0 {
		return strings.TrimSpace(body)
	}
	// 顺带吃掉上方的分隔线和空行，别在正文尾巴留一条「---」。
	for cut > 0 {
		prev := strings.TrimSpace(lines[cut-1])
		if prev == "" || strings.HasPrefix(prev, "---") {
			cut--
			continue
		}
		break
	}
	return strings.TrimSpace(strings.Join(lines[:cut], "\n"))
}

// telegramCleanLine 把多行/多空格压成一行，空值用 fallback。
func telegramCleanLine(value, fallback string) string {
	value = strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
	if value == "" {
		return fallback
	}
	return value
}

// telegramDisplayName 只留发件人展示名：去掉 <email> 和裸邮箱，避免推送里出现
// 一长串地址；没有显示名时退回 @ 前的本地部分。
func telegramDisplayName(from string) string {
	value := strings.TrimSpace(from)
	if i := strings.Index(value, "<"); i >= 0 {
		value = strings.TrimSpace(value[:i])
	}
	value = strings.Trim(value, `"'`)
	// 兼容旧的 "Name email@example.com" 形式：邮箱前有名字时只留名字。
	fields := strings.Fields(value)
	for i, field := range fields {
		if strings.Contains(field, "@") {
			if i > 0 {
				value = strings.Join(fields[:i], " ")
			}
			break
		}
	}
	if at := strings.Index(value, "@"); at > 0 {
		value = strings.TrimSpace(value[:at])
	}
	return telegramCleanLine(value, "未知发件人")
}

// telegramSourceMail / telegramSourceLinuxDo 决定消息头的措辞。
const (
	telegramSourceMail    = "mail"
	telegramSourceLinuxDo = "linuxdo"
)

// telegramHeaderLabels 第一行前缀与第二行标签。Linux.do 的通知邮件不是「新邮件」，
// 写信的人也不是「发件人」——是回复或私信的人。
func telegramHeaderLabels(source string) (string, string) {
	if source == telegramSourceLinuxDo {
		return "Linux.do", "回复人"
	}
	return "新邮件", "发件人"
}

// telegramHeaderLines 消息头两行：第一行「新邮件 · 主题」，第二行「发件人 · 昵称」。
// 收信时间不进消息头，统一放在消息末尾（见 telegramFooterHTML）。
// 主题/发件人必须参与 200 字预算：超长主题曾让整条推送突破 budget，
// 极端情况下超过 Telegram 4096 上限被判永久失败、通知直接丢掉。
func telegramHeaderLines(source, from, subject string) []string {
	label, senderLabel := telegramHeaderLabels(source)
	title := telegramTruncateRunes(telegramCleanLine(subject, "(无主题)"), 80)
	sender := telegramTruncateRunes(telegramCleanLine(telegramDisplayName(from), "未知发件人"), 60)
	return []string{
		label + " · " + title,
		senderLabel + " · " + sender,
	}
}

// telegramReceivedStamp 收信时间：固定写绝对时间「12/04 · 17:41」。
// 不用「今天」这种相对说法——消息留在聊天里，第二天再看就是错的。
// 时间按 LANQIN_RULE_TIMEZONE 折算，和规则里的日期条件保持同一个时区。
func telegramReceivedStamp(receivedAt string) string {
	received := parseTime(strings.TrimSpace(receivedAt))
	if received.IsZero() {
		return ""
	}
	return received.In(ruleDateLocation()).Format("01/02 · 15:04")
}

// telegramTruncateRunes 按可见字符数截断，超出时补省略号。
func telegramTruncateRunes(value string, max int) string {
	if max <= 0 {
		return value
	}
	runes := []rune(value)
	if len(runes) <= max {
		return value
	}
	return strings.TrimSpace(string(runes[:max])) + "…"
}

// telegramHeaderHTML 消息头的 HTML 版本：第一行加粗当标题，第二行是发件人/回复人。
func telegramHeaderHTML(source, from, subject string) string {
	lines := telegramHeaderLines(source, from, subject)
	return "<b>" + telegramEscapeText(lines[0]) + "</b>\n" + telegramEscapeText(lines[1])
}

// telegramFooterHTML 消息末尾的收信时间，斜体。
func telegramFooterHTML(receivedAt string) string {
	stamp := telegramReceivedStamp(receivedAt)
	if stamp == "" {
		return ""
	}
	return "<i>" + telegramEscapeText(stamp) + "</i>"
}

// telegramVisibleRuneLen 数 Telegram 解析后真正显示出来的字符：
// 去掉 HTML 标签、还原 &amp; 这类实体。Telegram 的 4096 上限按这个长度算，
// 不是按我们拼出来的原始 HTML 长度算。
func telegramVisibleRuneLen(value string) int {
	plain := telegramHTMLTagPattern.ReplaceAllString(value, "")
	return len([]rune(html.UnescapeString(plain)))
}

// telegramMessageContent 一条推送要显示的全部内容。
type telegramMessageContent struct {
	Source     string
	From       string
	Subject    string
	Body       string
	ReceivedAt string
	Budget     int
}

// telegramMessageParts 把邮件拼成一条推送，总长度不超过
// telegramNotificationTextBudget（默认 200 字）。超出时截断并留一个「…」。
func telegramMessageParts(from, subject, body string, budget int) []string {
	return telegramMessagePartsAt(from, subject, body, "", budget)
}

// telegramMessagePartsAt 带收信时间的版本（普通新邮件）。
func telegramMessagePartsAt(from, subject, body, receivedAt string, budget int) []string {
	return telegramMessagePartsFor(telegramMessageContent{
		Source:     telegramSourceMail,
		From:       from,
		Subject:    subject,
		Body:       body,
		ReceivedAt: receivedAt,
		Budget:     budget,
	})
}

// telegramMessagePartsFor 版式：
//
//	新邮件 · 主题
//	发件人 · 昵称
//	正文：
//	（引用块正文）
//	…
//	12/04 · 17:41
//
// 正文放进 <blockquote> 和消息头拉开层次；截断只留一个「…」。
func telegramMessagePartsFor(content telegramMessageContent) []string {
	budget := content.Budget
	if budget <= 0 {
		budget = telegramNotificationTextBudget
	}
	header := telegramHeaderHTML(content.Source, content.From, content.Subject)
	footer := telegramFooterHTML(content.ReceivedAt)
	body, links := protectLongLinks(normalizePlainBody(content.Body))
	body = strings.TrimSpace(body)
	if body == "" {
		message := header
		if footer != "" {
			message += "\n" + footer
		}
		return []string{message}
	}
	const bodyLabel = "正文："
	headerLen := telegramVisibleRuneLen(header)
	footerLen := 0
	if footer != "" {
		footerLen = telegramVisibleRuneLen(footer) + 1
	}
	hintLen := telegramVisibleRuneLen(telegramTruncatedHint)
	// 两个空行（头↔引用块、引用块↔时间）+ 正文标签占一行。
	available := budget - headerLen - footerLen - len([]rune(bodyLabel)) - 5
	if available < hintLen+20 {
		available = hintLen + 20
	}
	if available < 40 {
		available = 40
	}
	truncated := false
	bodyRunes := []rune(body)
	if len(bodyRunes) > available {
		cutLen := available - hintLen - 2 // 留出「…」和它前面的换行
		if cutLen < 1 {
			cutLen = 1
		}
		chunk, _ := takeTelegramChunk(bodyRunes, cutLen)
		body = chunk
		truncated = true
	}
	message := header + "\n\n<blockquote>" + telegramEscapeText(bodyLabel) + "\n" + telegramChunkHTML(body, links) + "</blockquote>"
	if truncated {
		message += "\n" + telegramTruncatedHint
	}
	if footer != "" {
		message += "\n" + footer
	}
	return []string{message}
}

// takeTelegramChunk 按 rune 数切一段，返回本段和剩余部分。
// 切点如果落在长链接占位符内部，就退到占位符开头，避免把 \x01L0\x01 劈坏。
func takeTelegramChunk(value []rune, max int) (string, []rune) {
	if max <= 0 {
		max = 1
	}
	if len(value) <= max {
		return strings.TrimSpace(string(value)), nil
	}
	cut := max
	// 切点别落在一个链接占位符里。
	lastSentinel := -1
	for i := cut - 1; i >= 0; i-- {
		if value[i] == '\x01' {
			lastSentinel = i
			break
		}
	}
	if lastSentinel >= 0 && lastSentinel+2 < len(value) && value[lastSentinel+1] == 'L' {
		for i := lastSentinel + 2; i < len(value) && i < lastSentinel+12; i++ {
			if value[i] == '\x01' {
				if cut < i {
					cut = lastSentinel
				}
				break
			}
			if !unicode.IsDigit(value[i]) {
				break
			}
		}
	}
	// 200 字截断时尽量停在空白处，别把 "84.00 n" 这种半个单词留下。
	if cut > 0 && cut < len(value) && !unicode.IsSpace(value[cut]) {
		for i := cut - 1; i > cut*4/5 && i > 0; i-- {
			if unicode.IsSpace(value[i]) {
				cut = i
				break
			}
		}
	}
	if cut <= 0 {
		cut = max
	}
	chunk := strings.TrimSpace(string(value[:cut]))
	rest := value[cut:]
	for len(rest) > 0 && unicode.IsSpace(rest[0]) {
		rest = rest[1:]
	}
	return chunk, rest
}

func (a *App) telegramMessageURL(mailboxID, messageID string) string {
	return a.telegramMessageURLFor(mailboxID, messageID, "")
}

// telegramMessageURLFor 深链。外部邮箱导入的邮件在网页端只能从「外部账号」视图打开，
// 不带 externalAccountId 会落到普通 folder 视图、后端按「内容不存在」回 404
// ——这正是推送点进去打不开的原因。
func (a *App) telegramMessageURLFor(mailboxID, messageID, externalAccountID string) string {
	base, err := url.Parse(strings.TrimSpace(a.config().PublicBaseURL))
	if err != nil || base.Scheme == "" || base.Host == "" {
		return ""
	}
	base.Path = "/"
	query := base.Query()
	query.Set("mailboxId", mailboxID)
	query.Set("messageId", messageID)
	if externalAccountID != "" {
		query.Set("externalAccountId", externalAccountID)
	}
	base.RawQuery = query.Encode()
	base.Fragment = ""
	return base.String()
}

func (a *App) telegramNotificationWorker(ctx context.Context) {
	if strings.TrimSpace(a.config().NotificationSecretKey) == "" {
		return
	}
	a.log.Info("Telegram notification worker started")
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		if err := a.processDueTelegramNotifications(ctx); err != nil && !errors.Is(err, context.Canceled) {
			a.log.Warn("Telegram notification worker failed", "error", err)
		}
		select {
		case <-ctx.Done():
			a.log.Info("Telegram notification worker stopped")
			return
		case <-ticker.C:
		}
	}
}

func (a *App) processDueTelegramNotifications(ctx context.Context) error {
	if strings.TrimSpace(a.config().NotificationSecretKey) == "" {
		return nil
	}
	_, _ = a.db.ExecContext(ctx, `DELETE FROM telegram_notification_outbox WHERE updated_at<? AND (delivered_at IS NOT NULL OR attempt_count>=?)`, a.now().UTC().Add(-30*24*time.Hour).Format(time.RFC3339Nano), telegramNotificationMaxAttempts)
	nowText := a.now().UTC().Format(time.RFC3339Nano)
	rows, err := a.db.QueryContext(ctx, `SELECT id FROM telegram_notification_outbox
		WHERE delivered_at IS NULL AND attempt_count<? AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_attempt_at,created_at LIMIT 20`, telegramNotificationMaxAttempts, nowText, nowText)
	if err != nil {
		return err
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	for _, id := range ids {
		value, err := a.claimTelegramNotification(ctx, id)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		var payload telegramNotificationPayload
		if err := json.Unmarshal([]byte(value.payload), &payload); err != nil {
			a.failTelegramNotification(ctx, value.id, value.userID, value.attempt, value.leaseToken, &telegramDeliveryError{message: "invalid Telegram notification payload", permanent: true})
			continue
		}
		settings, err := a.telegramSettingsRecord(ctx, value.userID)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && !settings.Enabled) {
			_, _ = a.db.ExecContext(ctx, `DELETE FROM telegram_notification_outbox WHERE id=? AND lease_token=?`, value.id, value.leaseToken)
			continue
		}
		if err != nil {
			return err
		}
		// enqueue 时校验过权限，但那只是快照：管理员停用账号、收回邮件权限或
		// 把邮箱换给别人后，已经排队的正文不能被继续外发。读不到用户/邮箱就
		// 按无权限处理（fail-closed），删掉这条排队项，绝不发送。
		user, userErr := a.userByID(ctx, value.userID)
		if userErr != nil || user.Disabled ||
			!userHasPermission(user, PermissionMailRules) ||
			!userHasPermission(user, PermissionMailAccess) ||
			!userHasPermission(user, PermissionMailRead) {
			_, _ = a.db.ExecContext(ctx, `DELETE FROM telegram_notification_outbox WHERE id=? AND lease_token=?`, value.id, value.leaseToken)
			continue
		}
		var mailboxOwned int
		if err := a.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM mailboxes WHERE id=? AND user_id=?`, value.mailboxID, value.userID).Scan(&mailboxOwned); err != nil {
			return err
		}
		if mailboxOwned == 0 {
			_, _ = a.db.ExecContext(ctx, `DELETE FROM telegram_notification_outbox WHERE id=? AND lease_token=?`, value.id, value.leaseToken)
			continue
		}
		// 外文邮件先翻成中文再发；翻不动就原样发。
		payload = a.translateTelegramPayload(ctx, payload)
		if err := a.deliverTelegramMessage(ctx, settings, payload); err != nil {
			a.failTelegramNotification(ctx, value.id, value.userID, value.attempt, value.leaseToken, err)
			continue
		}
		now := a.now().UTC().Format(time.RFC3339Nano)
		res, err := a.db.ExecContext(ctx, `UPDATE telegram_notification_outbox SET last_error='',updated_at=?,delivered_at=?,lease_owner='',lease_token='',lease_until=NULL WHERE id=? AND delivered_at IS NULL AND lease_token=?`, now, now, value.id, value.leaseToken)
		if err != nil || res == nil {
			a.log.Warn("failed to mark Telegram notification delivered", "error", err, "outbox", value.id)
			continue
		}
		if changed, err := res.RowsAffected(); err == nil && changed > 0 {
			_, _ = a.db.ExecContext(ctx, `UPDATE telegram_notification_settings SET last_delivered_at=?,last_error='',updated_at=? WHERE user_id=?`, now, now, value.userID)
		}
	}
	return nil
}

type telegramNotificationOutboxItem struct {
	id, userID, mailboxID, messageID, payload, leaseToken string
	attempt                                               int
}

func (a *App) claimTelegramNotification(ctx context.Context, id string) (telegramNotificationOutboxItem, error) {
	now := a.now().UTC()
	nowText := now.Format(time.RFC3339Nano)
	token := newID("lease")
	res, err := a.db.ExecContext(ctx, `UPDATE telegram_notification_outbox SET attempt_count=attempt_count+1,updated_at=?,lease_owner=?,lease_token=?,lease_until=? WHERE id=? AND delivered_at IS NULL AND attempt_count<? AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)`, nowText, a.workerID, token, now.Add(outboxLeaseDuration).Format(time.RFC3339Nano), id, telegramNotificationMaxAttempts, nowText, nowText)
	if err != nil {
		return telegramNotificationOutboxItem{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return telegramNotificationOutboxItem{}, sql.ErrNoRows
	}
	var item telegramNotificationOutboxItem
	err = a.db.QueryRowContext(ctx, `SELECT id,user_id,mailbox_id,message_id,payload_json,attempt_count,lease_token FROM telegram_notification_outbox WHERE id=? AND lease_token=?`, id, token).Scan(&item.id, &item.userID, &item.mailboxID, &item.messageID, &item.payload, &item.attempt, &item.leaseToken)
	return item, err
}

func (a *App) failTelegramNotification(ctx context.Context, id, userID string, attempt int, leaseToken string, sendErr error) {
	now := a.now().UTC()
	nextAttempt := attempt
	delay := sendRetryDelay(attempt)
	var deliveryErr *telegramDeliveryError
	if errors.As(sendErr, &deliveryErr) {
		if deliveryErr.retryAfter > 0 {
			delay = deliveryErr.retryAfter
		}
		if deliveryErr.permanent {
			nextAttempt = telegramNotificationMaxAttempts
		}
	}
	message := truncateWebhookError(sendErr.Error())
	res, err := a.db.ExecContext(ctx, `UPDATE telegram_notification_outbox SET attempt_count=?,next_attempt_at=?,last_error=?,updated_at=?,lease_owner='',lease_token='',lease_until=NULL WHERE id=? AND delivered_at IS NULL AND lease_token=?`, nextAttempt, now.Add(delay).Format(time.RFC3339Nano), message, now.Format(time.RFC3339Nano), id, leaseToken)
	if err != nil || res == nil {
		a.log.Warn("failed to record Telegram notification failure", "error", err, "outbox", id)
		return
	}
	if changed, err := res.RowsAffected(); err == nil && changed > 0 {
		_, _ = a.db.ExecContext(ctx, `UPDATE telegram_notification_settings SET last_error=?,updated_at=? WHERE user_id=?`, message, now.Format(time.RFC3339Nano), userID)
	}
}

func (a *App) recordTelegramSettingsError(ctx context.Context, userID string, err error) {
	now := a.now().UTC().Format(time.RFC3339Nano)
	_, _ = a.db.ExecContext(ctx, `UPDATE telegram_notification_settings SET last_error=?,updated_at=? WHERE user_id=?`, truncateWebhookError(err.Error()), now, userID)
}

func (a *App) lookupTelegramBot(ctx context.Context, token string) (string, error) {
	response, err := a.callTelegramAPI(ctx, token, "getMe", map[string]any{})
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(response.Result.Username), nil
}

func (a *App) deliverTelegramMessage(ctx context.Context, settings telegramSettingsRecord, payload telegramNotificationPayload) error {
	token, err := a.decryptNotificationSecret(settings.BotTokenCiphertext)
	if err != nil {
		return &telegramDeliveryError{message: "failed to decrypt Telegram credentials", permanent: true}
	}
	parts := payload.Parts
	if len(parts) == 0 {
		parts = []string{payload.Text}
	}
	for i, part := range parts {
		body := map[string]any{
			"chat_id":                  settings.ChatID,
			"text":                     part,
			"parse_mode":               "HTML",
			"disable_web_page_preview": true,
		}
		// 按钮只挂在第一条：那条是消息头（发件人/主题）。
		if i == 0 {
			if markup := telegramReplyMarkup(payload, true); markup != nil {
				body["reply_markup"] = markup
			}
		}
		_, err = a.callTelegramAPI(ctx, token, "sendMessage", body)
		if err != nil && i == 0 && payload.Code != "" && telegramCopyButtonUnsupported(err) {
			// Bot API 7.11 之前 / 某些第三方镜像不认 copy_text 按钮，
			// 退化成纯文字按钮，别让整条推送因为按钮格式被丢掉。
			if markup := telegramReplyMarkup(payload, false); markup != nil {
				body["reply_markup"] = markup
			} else {
				delete(body, "reply_markup")
			}
			_, err = a.callTelegramAPI(ctx, token, "sendMessage", body)
		}
		if err != nil {
			return err
		}
		if i < len(parts)-1 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(400 * time.Millisecond):
			}
		}
	}
	return nil
}

// telegramReplyMarkup 组装消息底部的按钮：
// 第一行是「复制验证码」（copy_text，点一下直接进剪贴板），第二行是打开入口。
// Linux.do 通知的话题链接改挂在这个按钮上，点「点击查看」直接去话题。
func telegramReplyMarkup(payload telegramNotificationPayload, withCopy bool) map[string]any {
	rows := [][]map[string]any{}
	if withCopy && payload.Code != "" {
		rows = append(rows, []map[string]any{{
			"text":      "复制验证码 " + payload.Code,
			"copy_text": map[string]string{"text": payload.Code},
		}})
	}
	if payload.URL != "" {
		label := "打开邮件"
		if payload.Source == telegramSourceLinuxDo {
			label = "点击查看"
		}
		rows = append(rows, []map[string]any{{"text": label, "url": payload.URL}})
	}
	if len(rows) == 0 {
		return nil
	}
	return map[string]any{"inline_keyboard": rows}
}

func telegramCopyButtonUnsupported(err error) bool {
	message := strings.ToLower(err.Error())
	for _, hint := range []string{"copy_text", "button_type_invalid", "button_text_invalid"} {
		if strings.Contains(message, hint) {
			return true
		}
	}
	return false
}

func (a *App) callTelegramAPI(ctx context.Context, token, method string, payload any) (telegramAPIResponse, error) {
	if !telegramBotTokenPattern.MatchString(token) {
		return telegramAPIResponse{}, &telegramDeliveryError{message: "invalid Telegram credentials", permanent: true}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return telegramAPIResponse{}, &telegramDeliveryError{message: "failed to encode Telegram request", permanent: true}
	}
	base := strings.TrimRight(a.telegramAPIBaseURL, "/")
	if base == "" {
		base = defaultTelegramAPIBaseURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/bot"+token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return telegramAPIResponse{}, &telegramDeliveryError{message: "failed to create Telegram request", permanent: true}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "LanQin-Email-Telegram/1.0")
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return telegramAPIResponse{}, &telegramDeliveryError{message: "Telegram request failed"}
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return telegramAPIResponse{}, &telegramDeliveryError{message: "failed to read Telegram response"}
	}
	var result telegramAPIResponse
	if err := json.Unmarshal(raw, &result); err != nil {
		return telegramAPIResponse{}, &telegramDeliveryError{message: fmt.Sprintf("Telegram returned HTTP %d with an invalid response", resp.StatusCode)}
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 && result.OK {
		return result, nil
	}
	message := "Telegram rejected the request"
	if description := strings.TrimSpace(result.Description); description != "" {
		message += ": " + truncateWebhookError(description)
	}
	deliveryErr := &telegramDeliveryError{message: message}
	if resp.StatusCode == http.StatusTooManyRequests || result.Parameters.RetryAfter > 0 {
		seconds := result.Parameters.RetryAfter
		if seconds <= 0 {
			seconds = 30
		}
		deliveryErr.retryAfter = time.Duration(seconds) * time.Second
	}
	if resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound {
		deliveryErr.permanent = true
	}
	return telegramAPIResponse{}, deliveryErr
}

func (a *App) encryptNotificationSecret(value string) (string, error) {
	key, err := a.notificationEncryptionKey()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	out := append(nonce, gcm.Seal(nil, nonce, []byte(value), nil)...)
	return base64.StdEncoding.EncodeToString(out), nil
}

func (a *App) decryptNotificationSecret(value string) (string, error) {
	key, err := a.notificationEncryptionKey()
	if err != nil {
		return "", err
	}
	raw, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return "", errors.New("invalid encrypted notification secret")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("invalid encrypted notification secret")
	}
	plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	if err != nil {
		return "", errors.New("invalid encrypted notification secret")
	}
	return string(plain), nil
}

func (a *App) notificationEncryptionKey() ([]byte, error) {
	secret := strings.TrimSpace(a.config().NotificationSecretKey)
	if secret == "" {
		return nil, errors.New("LANQIN_NOTIFICATION_SECRET_KEY is required")
	}
	sum := sha256.Sum256([]byte(secret))
	return sum[:], nil
}
