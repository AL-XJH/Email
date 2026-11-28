package app

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

// 批量菜单在垃圾邮件/回收站里必须提供「移出」，后端 action 落到收件箱。
// 以前只有 trash/spam 两个方向，在垃圾邮件里批量「移入垃圾邮件」目标等于
// 当前文件夹，接口返回 200 但什么都没发生。
func TestBulkRestoreActionsMoveMessagesOutOfSpamAndTrash(t *testing.T) {
	dir := newTestDir(t)
	a := newTestAppWithConfig(t, Config{
		Addr:              ":0",
		DBPath:            filepath.Join(dir, "lanqin.db"),
		DataDir:           filepath.Join(dir, "data"),
		CookieName:        "lanqin_test",
		SessionTTLHours:   24,
		AdminEmail:        "admin@lanqin.local",
		AdminPassword:     "ChangeMe123!",
		PublicHostname:    "mail.example.test",
		PublicBaseURL:     "http://localhost:5173",
		AllowInsecureHTTP: true,
	})
	ts := httptest.NewServer(a.Router())
	defer ts.Close()
	admin := &testClient{t: t, server: ts}
	if code := admin.do("POST", "/api/auth/login", map[string]string{"email": "admin@lanqin.local", "password": "ChangeMe123!"}, nil); code != http.StatusOK {
		t.Fatalf("login code=%d", code)
	}
	_, mailbox := defaultAdminUserAndMailbox(t, a)
	folder := func(name string) string {
		id, err := a.ensureFolder(t.Context(), mailbox.ID, name)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	inboxID := folder("Inbox")
	spamID := folder("Spam")
	trashID := folder("Trash")
	now := a.now().UTC()
	insert := func(messageID, folderID, subject string) string {
		id, err := a.insertMessage(t.Context(), storedMessage{
			MailboxID: mailbox.ID, FolderID: folderID, MessageUID: newID("uid"),
			MessageID: messageID, Subject: subject,
			From: "sender@example.test", To: []string{mailbox.Address},
			SentAt: now, ReceivedAt: now, BodyText: subject, Snippet: subject,
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	spamMessageID := insert("<msg_bulk_spam@example.test>", spamID, "restore from spam")
	trashMessageID := insert("<msg_bulk_trash@example.test>", trashID, "restore from trash")

	run := func(id, action string) {
		var result struct {
			OK      bool     `json:"ok"`
			Updated int      `json:"updated"`
			Failed  []string `json:"failed"`
		}
		if code := admin.do("POST", "/api/mail/messages/bulk", map[string]any{"ids": []string{id}, "action": action}, &result); code != http.StatusOK {
			t.Fatalf("bulk %s code=%d", action, code)
		}
		if result.Updated != 1 || len(result.Failed) != 0 {
			t.Fatalf("bulk %s updated=%d failed=%v", action, result.Updated, result.Failed)
		}
		var gotFolder string
		if err := a.db.QueryRow(`SELECT folder_id FROM messages WHERE id=?`, id).Scan(&gotFolder); err != nil {
			t.Fatalf("load %s: %v", id, err)
		}
		if gotFolder != inboxID {
			t.Fatalf("bulk %s moved %s to folder %q, want inbox %q", action, id, gotFolder, inboxID)
		}
	}
	run(spamMessageID, "notspam")
	run(trashMessageID, "untrash")
}

// 外部账号的批量「移出」要解析成镜像收件箱，而不是新建本地系统 Inbox。
func TestExternalIMAPMirrorFolderNameForRoleResolvesInbox(t *testing.T) {
	a := newTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	ctx := t.Context()
	now := a.now().UTC().Format(time.RFC3339Nano)
	accountID := "ximap_bulk_restore"
	if _, err := a.db.Exec(`INSERT INTO external_imap_accounts(id,user_id,mailbox_id,name,host,port,tls_mode,username,password_ciphertext,storage_mode,sync_read_state,enabled,last_status,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, accountID, user.ID, mailbox.ID, "Gmail", "imap.example.test", 993, externalIMAPTLS, "remote@example.test", "ciphertext", externalIMAPStorageLocal, 0, 1, "idle", now, now); err != nil {
		t.Fatal(err)
	}
	inboxMirror, err := a.ensureFolder(ctx, mailbox.ID, "外部 · Gmail · 收件箱")
	if err != nil {
		t.Fatal(err)
	}
	spamMirror, err := a.ensureFolder(ctx, mailbox.ID, "外部 · Gmail · 垃圾邮件")
	if err != nil {
		t.Fatal(err)
	}
	for remote, local := range map[string]string{"INBOX": inboxMirror, "Junk": spamMirror} {
		if _, err := a.db.Exec(`INSERT INTO external_imap_folder_states(account_id,remote_folder,local_folder_id,uid_validity,last_uid,created_at,updated_at)
			VALUES(?,?,?,?,?,?,?)`, accountID, remote, local, 1, 0, now, now); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.db.Exec(`INSERT INTO external_imap_folder_snapshots(account_id,payload,fetched_at) VALUES(?,?,?)`,
		accountID, `[{"name":"INBOX","role":"Inbox"},{"name":"Junk","role":"Spam"}]`, now); err != nil {
		t.Fatal(err)
	}
	for role, want := range map[string]string{"Inbox": "外部 · Gmail · 收件箱", "Spam": "外部 · Gmail · 垃圾邮件"} {
		got, ok := a.externalIMAPMirrorFolderNameForRole(ctx, accountID, role)
		if !ok || got != want {
			t.Fatalf("mirror for role %s = %q ok=%v, want %q", role, got, ok, want)
		}
	}
}
