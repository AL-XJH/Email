package app

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

const telegramWebhookSecretHeader = "X-Telegram-Bot-Api-Secret-Token"

type telegramChat struct {
	ID int64 `json:"id"`
}

type telegramReplyTo struct {
	MessageID int64 `json:"message_id"`
}

type telegramCallbackQuery struct {
	ID      string `json:"id"`
	Data    string `json:"data"`
	Message *struct {
		MessageID int64        `json:"message_id"`
		Chat      telegramChat `json:"chat"`
	} `json:"message"`
}

type telegramIncomingMessage struct {
	MessageID      int64            `json:"message_id"`
	Text           string           `json:"text"`
	Chat           telegramChat     `json:"chat"`
	ReplyToMessage *telegramReplyTo `json:"reply_to_message"`
}

// telegramUpdate 只解析我们用得到的字段：回调查询与「回复推送消息」。
type telegramUpdate struct {
	UpdateID      int64                    `json:"update_id"`
	CallbackQuery *telegramCallbackQuery   `json:"callback_query"`
	Message       *telegramIncomingMessage `json:"message"`
}

// setTelegramWebhook 把回调地址注册到 Bot API。secret 同时写进 URL 与
// secret_token 头，Telegram 每次回调都会带回来，用来确认请求确实来自它。
func (a *App) setTelegramWebhook(ctx context.Context, token, secret string) error {
	base := strings.TrimRight(strings.TrimSpace(a.config().PublicBaseURL), "/")
	if base == "" {
		return errors.New("public base URL is not configured")
	}
	_, err := a.callTelegramAPI(ctx, token, "setWebhook", map[string]any{
		"url":                  base + "/api/telegram/webhook/" + secret,
		"secret_token":         secret,
		"allowed_updates":      []string{"message", "callback_query"},
		"drop_pending_updates": false,
		"max_connections":      20,
	})
	return err
}

// setTelegramMenuButton 把 Mini App 挂到机器人私聊的菜单按钮上。
// 失败不致命：用户仍可从推送按钮进入，这里只记日志。
func (a *App) setTelegramMenuButton(ctx context.Context, token string) error {
	base := strings.TrimRight(strings.TrimSpace(a.config().PublicBaseURL), "/")
	// 关闭 Mini App 时把菜单按钮退回默认，否则用户仍会看到一个打不开的入口。
	if !a.config().TelegramMiniAppEnabled {
		_, err := a.callTelegramAPI(ctx, token, "setChatMenuButton", map[string]any{
			"menu_button": map[string]any{"type": "default"},
		})
		return err
	}
	if base == "" {
		return errors.New("public base URL is not configured")
	}
	_, err := a.callTelegramAPI(ctx, token, "setChatMenuButton", map[string]any{
		"menu_button": map[string]any{
			"type":    "web_app",
			"text":    "邮箱",
			"web_app": map[string]any{"url": base + "/tg"},
		},
	})
	return err
}

// syncTelegramMenuButtons 在 Mini App 全局开关变化后，把所有已启用机器人的
// 菜单按钮同步到当前状态。失败只记日志，不阻塞设置保存。
func (a *App) syncTelegramMenuButtons(ctx context.Context) {
	rows, err := a.db.QueryContext(ctx, `SELECT bot_token_ciphertext FROM telegram_notification_settings WHERE enabled=1 AND bot_token_ciphertext<>''`)
	if err != nil {
		a.log.Warn("failed to list Telegram menu buttons", "error", err)
		return
	}
	tokens := []string{}
	for rows.Next() {
		var ciphertext string
		if err := rows.Scan(&ciphertext); err != nil {
			continue
		}
		tokens = append(tokens, ciphertext)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		a.log.Warn("failed to list Telegram menu buttons", "error", err)
		return
	}
	_ = rows.Close()
	for _, ciphertext := range tokens {
		token, err := a.decryptNotificationSecret(ciphertext)
		if err != nil {
			continue
		}
		if err := a.setTelegramMenuButton(ctx, token); err != nil {
			a.log.Warn("failed to sync Telegram menu button", "error", err)
		}
	}
}

// ensureTelegramWebhooks 在启动时给所有已启用的机器人补登回调地址。
// 老版本的设置没有 webhook_secret，这里生成并落库，避免用户必须重新保存一次。
func (a *App) ensureTelegramWebhooks(ctx context.Context) {
	type target struct {
		userID     string
		ciphertext string
		secret     string
	}
	rows, err := a.db.QueryContext(ctx, `SELECT user_id,bot_token_ciphertext,webhook_secret
		FROM telegram_notification_settings WHERE enabled=1 AND bot_token_ciphertext<>''`)
	if err != nil {
		a.log.Warn("failed to list Telegram webhooks", "error", err)
		return
	}
	targets := []target{}
	for rows.Next() {
		var item target
		if err := rows.Scan(&item.userID, &item.ciphertext, &item.secret); err != nil {
			continue
		}
		targets = append(targets, item)
	}
	if err := rows.Err(); err != nil {
		a.log.Warn("Telegram webhook list read incompletely", "error", err)
	}
	_ = rows.Close()
	for _, item := range targets {
		token, err := a.decryptNotificationSecret(item.ciphertext)
		if err != nil {
			continue
		}
		if strings.TrimSpace(item.secret) == "" {
			item.secret = newID("tgs")
			if _, err := a.db.ExecContext(ctx, `UPDATE telegram_notification_settings SET webhook_secret=?,updated_at=? WHERE user_id=?`,
				item.secret, queueTimestamp(a.now().UTC()), item.userID); err != nil {
				a.log.Warn("failed to persist Telegram webhook secret", "error", err)
				continue
			}
		}
		if err := a.setTelegramWebhook(ctx, token, item.secret); err != nil {
			a.log.Warn("failed to register Telegram webhook", "error", err)
		}
		if err := a.setTelegramMenuButton(ctx, token); err != nil {
			a.log.Warn("failed to set Telegram menu button", "error", err)
		}
	}
}

// handleTelegramWebhook 是 Bot API 的回调入口。公开路由，鉴权只靠 URL 里的随机串
// 与 secret_token 头；找不到匹配的已启用设置一律 404。
func (a *App) handleTelegramWebhook(w http.ResponseWriter, r *http.Request) {
	secret := strings.TrimSpace(chi.URLParam(r, "secret"))
	// 常量时间比较，避免按时间差逐字节猜 secret（BUG-037）。
	if secret == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get(telegramWebhookSecretHeader)), []byte(secret)) != 1 {
		http.NotFound(w, r)
		return
	}
	var settings telegramSettingsRecord
	var enabled int
	err := a.db.QueryRowContext(r.Context(), `SELECT user_id,bot_token_ciphertext,bot_username,chat_id,enabled,last_error,webhook_secret
		FROM telegram_notification_settings WHERE webhook_secret=?`, secret).
		Scan(&settings.UserID, &settings.BotTokenCiphertext, &settings.BotUsername, &settings.ChatID, &enabled, &settings.LastError, &settings.WebhookSecret)
	if err != nil || !intBool(enabled) || settings.BotTokenCiphertext == "" {
		http.NotFound(w, r)
		return
	}
	settings.Enabled = true
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	var update telegramUpdate
	if err := json.Unmarshal(raw, &update); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	// 先回 200：Telegram 对非 2xx 会重投同一条更新，编辑消息这类操作不是幂等的。
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte("ok"))
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	// 已经回过 200 了。Telegram 收到响应后会尽快断开，r.Context() 随之取消；
	// 后面的查库、发信和回执都是副作用，不能挂在请求上下文上，否则会被
	// 静默掐断（之前「回复推送没反应」就是这条路径）。
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Minute)
	defer cancel()
	if update.CallbackQuery != nil {
		a.handleTelegramCallback(ctx, settings, update.CallbackQuery)
		return
	}
	if update.Message != nil && update.Message.ReplyToMessage != nil {
		a.handleTelegramReply(ctx, settings, update.Message)
	}
}

// handleTelegramCallback 处理预览 / 摘要 / 返回三个按钮。
func (a *App) handleTelegramCallback(ctx context.Context, settings telegramSettingsRecord, cb *telegramCallbackQuery) {
	token, err := a.decryptNotificationSecret(settings.BotTokenCiphertext)
	if err != nil || cb.Message == nil {
		return
	}
	chatID := strconv.FormatInt(cb.Message.Chat.ID, 10)
	action, outboxID, ok := strings.Cut(strings.TrimSpace(cb.Data), ":")
	if !ok || outboxID == "" {
		a.answerTelegramCallback(ctx, token, cb.ID, "")
		return
	}
	// 先 ack 再查库：Telegram 的按钮转圈要等 answerCallbackQuery，查库和编辑
	// 必须发生在转圈消失之后，否则一次出网抖动就卡到 10s。
	a.answerTelegramCallback(ctx, token, cb.ID, "")
	card, body, payload, err := a.telegramOutboxContent(ctx, settings.UserID, outboxID)
	if err != nil {
		a.sendTelegramPlain(ctx, token, chatID, "这条推送已经找不到了")
		return
	}
	back := map[string]any{"inline_keyboard": [][]map[string]any{
		{{"text": "返回", "callback_data": "l:" + outboxID}},
		{{"text": "打开邮件", "url": payload.URL}},
	}}
	switch action {
	case "p":
		text := telegramPreviewText(payload, body)
		markup := map[string]any{"inline_keyboard": [][]map[string]any{
			{{"text": "返回", "callback_data": "l:" + outboxID}},
		}}
		if payload.URL != "" {
			markup = back
		}
		if err := a.editTelegramMessage(ctx, token, chatID, cb.Message.MessageID, text, markup); err != nil {
			a.log.Warn("Telegram callback edit failed", "action", action, "outbox", outboxID, "error", err)
		}
	case "l":
		if err := a.editTelegramMessage(ctx, token, chatID, cb.Message.MessageID, card, telegramReplyMarkup(payload, outboxID, payload.Code != "", a.telegramSummaryConfigured())); err != nil {
			a.log.Warn("Telegram callback edit failed", "action", action, "outbox", outboxID, "error", err)
		}
	case "s":
		if !a.telegramSummaryConfigured() {
			a.sendTelegramPlain(ctx, token, chatID, "没有配置 AI 摘要")
			return
		}
		summary, err := a.telegramSummarize(ctx, body)
		if err != nil {
			// 回调已经 ack，不能再 answer 第二次（Telegram 会拒绝过期查询），
			// 单独发一条提示，原卡片保持不动。
			a.sendTelegramPlain(ctx, token, chatID, "摘要失败，请稍后再试。")
			return
		}
		text := telegramTruncateRunes("摘要\n"+telegramCardDivider+"\n"+summary, 4000)
		markup := map[string]any{"inline_keyboard": [][]map[string]any{
			{{"text": "返回", "callback_data": "l:" + outboxID}},
		}}
		if payload.URL != "" {
			markup = back
		}
		if err := a.editTelegramMessage(ctx, token, chatID, cb.Message.MessageID, text, markup); err != nil {
			a.log.Warn("Telegram callback edit failed", "action", action, "outbox", outboxID, "error", err)
		}
	default:
	}
}

// telegramReplyOutboxTarget 用用户回复的那条推送找回原邮件。先按 Telegram
// message_id 精确匹配；旧版本的推送没有回写 message_id（列为 0），此时退回
// 到该聊天最近 7 天内最后一条已投递的旧推送。两条都查不到才报错。
func (a *App) telegramReplyOutboxTarget(ctx context.Context, userID, chatID string, replyMessageID int64) (string, string, error) {
	var mailboxID, messageID string
	err := a.db.QueryRowContext(ctx, `SELECT mailbox_id,message_id FROM telegram_notification_outbox
		WHERE user_id=? AND chat_id=? AND telegram_message_id=? ORDER BY created_at DESC LIMIT 1`,
		userID, chatID, replyMessageID).Scan(&mailboxID, &messageID)
	if err == nil {
		return mailboxID, messageID, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", "", err
	}
	cutoff := queueTimestamp(a.now().UTC().Add(-7 * 24 * time.Hour))
	err = a.db.QueryRowContext(ctx, `SELECT mailbox_id,message_id FROM telegram_notification_outbox
		WHERE user_id=? AND chat_id=? AND delivered_at IS NOT NULL AND created_at>=? AND telegram_message_id=0
		ORDER BY COALESCE(delivered_at,created_at) DESC LIMIT 1`,
		userID, chatID, cutoff).Scan(&mailboxID, &messageID)
	if err != nil {
		return "", "", err
	}
	return mailboxID, messageID, nil
}

// handleTelegramReply 把「回复推送消息」变成回信：用 outbox 里记下的
// chat_id + telegram_message_id 找回原邮件，走与网页端相同的发信路径。
func (a *App) handleTelegramReply(ctx context.Context, settings telegramSettingsRecord, msg *telegramIncomingMessage) {
	text := strings.TrimSpace(msg.Text)
	if text == "" || msg.ReplyToMessage == nil {
		return
	}
	token, err := a.decryptNotificationSecret(settings.BotTokenCiphertext)
	if err != nil {
		return
	}
	chatID := strconv.FormatInt(msg.Chat.ID, 10)
	mailboxID, messageID, err := a.telegramReplyOutboxTarget(ctx, settings.UserID, chatID, msg.ReplyToMessage.MessageID)
	if err != nil {
		a.log.Warn("Telegram reply target not found", "error", err, "chat_id", chatID, "reply_message_id", msg.ReplyToMessage.MessageID)
		a.sendTelegramPlain(ctx, token, chatID, "没找到这条推送对应的邮件，请直接回复最新一条推送。")
		return
	}
	user, err := a.userByID(ctx, settings.UserID)
	if err != nil || user.Disabled || !userHasPermission(user, PermissionMailSend) {
		a.sendTelegramPlain(ctx, token, chatID, "当前账号没有发信权限，无法回复。")
		return
	}
	mailbox, err := a.mailboxForUserByID(ctx, user.ID, mailboxID)
	if err != nil {
		a.sendTelegramPlain(ctx, token, chatID, "原邮箱已不存在，无法回复。")
		return
	}
	var fromAddr, subject string
	if err := a.db.QueryRowContext(ctx, `SELECT from_addr,subject FROM messages WHERE id=?`, messageID).Scan(&fromAddr, &subject); err != nil {
		a.sendTelegramPlain(ctx, token, chatID, "原邮件已不存在，无法回复。")
		return
	}
	_, inReplyTo, references, err := a.messageThreadingHeaders(ctx, messageID)
	if err != nil {
		a.sendTelegramPlain(ctx, token, chatID, "读取原邮件头失败，无法回复。")
		return
	}
	replySubject := strings.TrimSpace(subject)
	if !strings.HasPrefix(strings.ToLower(replySubject), "re:") {
		replySubject = "Re: " + replySubject
	}
	_, err = a.sendMailWithSource(ctx, user, mailbox, mailComposeInput{
		MailboxID:  mailbox.ID,
		From:       mailbox.Address,
		To:         []string{fromAddr},
		Subject:    replySubject,
		Text:       text,
		InReplyTo:  inReplyTo,
		References: references,
	}, sendSourceWebmail)
	if err != nil {
		a.log.Warn("Telegram reply failed", "error", err)
		a.sendTelegramPlain(ctx, token, chatID, "回复失败："+err.Error())
		return
	}
	a.sendTelegramPlain(ctx, token, chatID, "已回复 "+fromAddr)
}

// telegramOutboxContent 取推送卡片、完整正文与 payload，供预览/返回复用。
func (a *App) telegramOutboxContent(ctx context.Context, userID, outboxID string) (string, string, telegramNotificationPayload, error) {
	var raw string
	if err := a.db.QueryRowContext(ctx, `SELECT payload_json FROM telegram_notification_outbox WHERE id=? AND user_id=?`, outboxID, userID).Scan(&raw); err != nil {
		return "", "", telegramNotificationPayload{}, err
	}
	var payload telegramNotificationPayload
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return "", "", payload, err
	}
	card := payload.Text
	if len(payload.Parts) > 0 {
		card = payload.Parts[0]
	}
	if strings.TrimSpace(card) == "" {
		card = telegramCardText(payload.Subject, payload.From, payload.FromAddress, payload.Mailbox, payload.SentAt)
	}
	return card, payload.Body, payload, nil
}

func (a *App) telegramSummaryConfigured() bool {
	cfg := a.config()
	return cfg.TelegramSummaryEnabled && strings.TrimSpace(cfg.SummaryAIKey) != "" && strings.TrimSpace(cfg.SummaryAIModel) != ""
}

func (a *App) telegramSummarize(ctx context.Context, body string) (string, error) {
	body = strings.TrimSpace(body)
	if body == "" {
		return "", errors.New("empty body")
	}
	cfg := a.config()
	if !cfg.TelegramSummaryEnabled {
		return "", errors.New("summary disabled")
	}
	endpoint := strings.TrimRight(strings.TrimSpace(cfg.SummaryAIBaseURL), "/")
	if endpoint == "" {
		endpoint = translateAIDefaultBaseURL
	}
	if !strings.HasSuffix(endpoint, "/chat/completions") {
		endpoint += "/chat/completions"
	}
	requestBody, err := json.Marshal(translateAIChatRequest{
		Model:       cfg.SummaryAIModel,
		Temperature: 0.2,
		Messages: []translateAIMessage{
			{Role: "system", Content: "你是邮件摘要助手。用中文给出 2-4 行要点，只讲这封邮件要做什么、有什么时间点或金额，不复述原文，不用 Markdown 标记。"},
			{Role: "user", Content: telegramTruncateRunes(body, 6000)},
		},
		Thinking: translateAIThinkingPayload("off"),
	})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(requestBody)))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(cfg.SummaryAIKey))
	resp, err := translateAIHTTPClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, translateAIMaxResponseBytes))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("summary http %d", resp.StatusCode)
	}
	var parsed translateAIChatResponse
	if err := json.Unmarshal(raw, &parsed); err != nil || len(parsed.Choices) == 0 {
		return "", errors.New("summary response is invalid")
	}
	out := strings.TrimSpace(parsed.Choices[0].Message.Content)
	if out == "" {
		return "", errors.New("summary is empty")
	}
	return out, nil
}

func telegramPreviewText(payload telegramNotificationPayload, body string) string {
	if strings.TrimSpace(payload.Subject) == "" && strings.TrimSpace(payload.From) == "" {
		text := strings.TrimSpace(payload.Text)
		if body = strings.TrimSpace(body); body != "" {
			text += "\n\n" + body
		}
		return telegramTruncateRunes(text, 4000)
	}
	return telegramCardHTML(telegramMessageContent{
		From:        payload.From,
		FromAddress: payload.FromAddress,
		Subject:     payload.Subject,
		Body:        body,
		Mailbox:     payload.Mailbox,
		ReceivedAt:  payload.SentAt,
	}, true)
}

func (a *App) editTelegramMessage(ctx context.Context, token, chatID string, messageID int64, text string, markup map[string]any) error {
	body := map[string]any{
		"chat_id":                  chatID,
		"message_id":               messageID,
		"text":                     telegramTruncateRunes(text, 4000),
		"disable_web_page_preview": true,
	}
	if telegramLooksLikeHTML(text) {
		body["parse_mode"] = "HTML"
	}
	if markup != nil {
		body["reply_markup"] = markup
	}
	_, err := a.callTelegramAPI(ctx, token, "editMessageText", body)
	return err
}

func (a *App) answerTelegramCallback(ctx context.Context, token, callbackID, alert string) {
	if callbackID == "" {
		return
	}
	body := map[string]any{"callback_query_id": callbackID}
	if alert != "" {
		body["text"] = alert
		body["show_alert"] = true
	}
	if _, err := a.callTelegramAPI(ctx, token, "answerCallbackQuery", body); err != nil &&
		!strings.Contains(err.Error(), "query is too old") {
		a.log.Warn("Telegram callback answer failed", "error", err)
	}
}

func (a *App) sendTelegramPlain(ctx context.Context, token, chatID, text string) {
	if strings.TrimSpace(text) == "" {
		return
	}
	_, _ = a.callTelegramAPI(ctx, token, "sendMessage", map[string]any{
		"chat_id":                  chatID,
		"text":                     text,
		"disable_web_page_preview": true,
	})
}
