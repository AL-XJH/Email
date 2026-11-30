package app

import (
	"context"
	"testing"
	"time"
)

// 规则日期只有日期时按服务器本地日历日解释。旧实现 Parse 成 UTC 零点，
// Asia/Shanghai 的 00:00–08:00 邮件会被算到前一天，"on 2026-03-04" 漏掉
// 当天凌晨的信。
func TestRuleDateConditionUsesLocalCalendarDay(t *testing.T) {
	oldLocal := time.Local
	time.Local = time.FixedZone("CST", 8*60*60)
	defer func() { time.Local = oldLocal }()

	on := MailRuleCondition{Field: "date", Operator: "on", Value: "2026-03-04"}
	early := time.Date(2026, time.March, 4, 0, 30, 0, 0, time.Local)
	if !ruleDateConditionMatches(on, early) {
		t.Fatal("00:30 CST on 2026-03-04 should match on 2026-03-04")
	}
	latePrevious := time.Date(2026, time.March, 3, 23, 30, 0, 0, time.Local)
	if ruleDateConditionMatches(on, latePrevious) {
		t.Fatal("23:30 CST on 2026-03-03 should not match on 2026-03-04")
	}
	if ruleDateConditionMatches(MailRuleCondition{Field: "date", Operator: "before", Value: "2026-03-04"}, early) {
		t.Fatal("00:30 CST is not before local midnight 2026-03-04")
	}
	if !ruleDateConditionMatches(MailRuleCondition{Field: "date", Operator: "after", Value: "2026-03-04"}, early) {
		t.Fatal("00:30 CST is after local midnight 2026-03-04")
	}
}

// 「应用到已有邮件」不应改动回收站/垃圾邮件里的信：这两处是用户已判定
// 待删除/垃圾的内容，规则再打标/已读/移动会把它们拉回正常视图。
func TestApplyRuleToExistingSkipsTrashAndSpam(t *testing.T) {
	a := newTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	ctx := context.Background()
	if _, err := a.db.Exec(`DELETE FROM messages`); err != nil {
		t.Fatal(err)
	}

	folders := map[string]string{}
	for _, name := range []string{"Inbox", "Trash", "Spam"} {
		id, err := a.ensureFolder(ctx, mailbox.ID, name)
		if err != nil {
			t.Fatalf("ensureFolder %s: %v", name, err)
		}
		folders[name] = id
	}
	ids := map[string]string{}
	for name, folderID := range folders {
		id, err := a.insertMessage(ctx, storedMessage{
			MailboxID: mailbox.ID, FolderID: folderID, MessageUID: newID("uid"),
			MessageID: "<rule-skip-" + name + "@example.test>", Subject: "rule skip " + name,
			From: "sender@example.test", To: []string{mailbox.Address},
			SentAt: a.now(), ReceivedAt: a.now(), Snippet: "x", BodyText: "x",
		}, nil)
		if err != nil {
			t.Fatalf("insert %s: %v", name, err)
		}
		ids[name] = id
	}

	rule := MailRule{
		ID: "rule-skip-trash-spam", UserID: user.ID, MailboxID: mailbox.ID,
		Conditions: []MailRuleCondition{{Field: "all"}},
		Actions:    []MailRuleAction{{Type: "mark-read"}},
	}
	applied, failed, err := a.applyRuleToExistingMessages(ctx, user.ID, mailbox.ID, rule)
	if err != nil {
		t.Fatalf("applyRuleToExistingMessages: %v", err)
	}
	if applied != 1 || failed != 0 {
		t.Fatalf("applied=%d failed=%d, want 1/0 (only Inbox)", applied, failed)
	}
	for name, id := range ids {
		var read int
		if err := a.db.QueryRow(`SELECT is_read FROM messages WHERE id=?`, id).Scan(&read); err != nil {
			t.Fatal(err)
		}
		want := 0
		if name == "Inbox" {
			want = 1
		}
		if read != want {
			t.Errorf("%s is_read=%d, want %d", name, read, want)
		}
	}
}
