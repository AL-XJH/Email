package app

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// Telegram 回调必须同时带对 URL 里的随机串和 secret_token 头，否则一律 404；
// 带对之后「预览」按钮应当把卡片编辑成卡片+完整正文。
func TestTelegramWebhookPreviewEditsMessage(t *testing.T) {
	a := newTelegramTestApp(t)
	var mu sync.Mutex
	type call struct {
		method string
		body   map[string]any
	}
	calls := []call{}
	telegram := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		method := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
		mu.Lock()
		calls = append(calls, call{method: method, body: body})
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		switch method {
		case "getMe":
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"lanqin_test_bot"}}`)
		case "sendMessage", "editMessageText":
			_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":77}}`)
		default:
			_, _ = io.WriteString(w, `{"ok":true,"result":true}`)
		}
	}))
	defer telegram.Close()
	a.telegramAPIBaseURL = telegram.URL

	server, client := loginTelegramTestAdmin(t, a)
	if code := client.do("POST", "/api/me/telegram", map[string]any{
		"botToken": testTelegramBotToken, "chatId": "123456789", "enabled": true, "currentPassword": "ChangeMe123!",
	}, nil); code != http.StatusOK {
		t.Fatalf("save Telegram code=%d", code)
	}
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	var secret string
	if err := a.db.QueryRow(`SELECT webhook_secret FROM telegram_notification_settings WHERE user_id=?`, user.ID).Scan(&secret); err != nil || secret == "" {
		t.Fatalf("webhook_secret=%q err=%v", secret, err)
	}

	outboxID := newID("tgn")
	payload, err := json.Marshal(telegramNotificationPayload{
		Text:    "主题\n-----------\nFrom\t:\tSender",
		Parts:   []string{"主题\n-----------\nFrom\t:\tSender"},
		Body:    "这是完整正文内容，只在点「预览」时出现。",
		Subject: "主题",
		From:    "Sender",
		Mailbox: mailbox.Address,
		URL:     "https://mail.example.test/?messageId=msg_1",
	})
	if err != nil {
		t.Fatal(err)
	}
	now := queueTimestamp(a.now().UTC())
	if _, err := a.db.Exec(`INSERT INTO telegram_notification_outbox
		(id,event_key,user_id,mailbox_id,message_id,rule_id,payload_json,next_attempt_at,created_at,updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`,
		outboxID, "evt_"+outboxID, user.ID, mailbox.ID, "msg_1", "", string(payload), now, now, now); err != nil {
		t.Fatal(err)
	}

	update := `{"update_id":1,"callback_query":{"id":"cb_1","data":"p:` + outboxID + `","message":{"message_id":66,"chat":{"id":123456789}}}}`
	post := func(header string) int {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, server.URL+"/api/telegram/webhook/"+secret, bytes.NewBufferString(update))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if header != "" {
			req.Header.Set(telegramWebhookSecretHeader, header)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		_, _ = io.Copy(io.Discard, resp.Body)
		return resp.StatusCode
	}
	if code := post("wrong-secret"); code != http.StatusNotFound {
		t.Fatalf("wrong secret code=%d, want 404", code)
	}
	if code := post(secret); code != http.StatusOK {
		t.Fatalf("webhook code=%d, want 200", code)
	}

	mu.Lock()
	defer mu.Unlock()
	for _, c := range calls {
		if c.method != "editMessageText" {
			continue
		}
		text, _ := c.body["text"].(string)
		if !strings.Contains(text, "这是完整正文内容") {
			t.Fatalf("预览没有展开正文: %q", text)
		}
		if c.body["chat_id"] != "123456789" {
			t.Fatalf("chat_id=%v", c.body["chat_id"])
		}
		return
	}
	t.Fatalf("没有调用 editMessageText: %#v", calls)
}
