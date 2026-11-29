package app

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// ruleTargetFolder 会把非法名/Sent/Drafts 静默回退成 Archive。建规则时必须
// 先拒绝这些目标，否则用户填「2026/账单」看着规则生效，邮件全进 Archive。
func TestCreateRuleRejectsSilentlyRewrittenMoveTargets(t *testing.T) {
	a := newTestApp(t)
	ts := httptest.NewServer(a.Router())
	defer ts.Close()
	client := &testClient{t: t, server: ts}
	var login map[string]any
	if code := client.do("POST", "/api/auth/login", map[string]string{"email": "admin@lanqin.local", "password": "ChangeMe123!"}, &login); code != http.StatusOK {
		t.Fatalf("login code=%d", code)
	}
	mailboxID := adminMailboxIDForTest(t, a)
	cases := []struct {
		name  string
		value string
		want  int
	}{
		{"sent", "Sent", http.StatusBadRequest},
		{"drafts", "Drafts", http.StatusBadRequest},
		{"slash", "2026/账单", http.StatusBadRequest},
		{"dot-prefix", ".hidden", http.StatusBadRequest},
		{"too-long", strings.Repeat("x", 49), http.StatusBadRequest},
		{"custom", "Receipts", http.StatusCreated},
		{"archive", "Archive", http.StatusCreated},
		{"inbox", "Inbox", http.StatusCreated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var rule MailRule
			code := client.do("POST", "/api/me/rules", map[string]any{
				"mailboxId":  mailboxID,
				"name":       "move " + tc.name,
				"matchMode":  "all",
				"conditions": []map[string]string{{"field": "from", "operator": "contains", "value": "@example.test"}},
				"actions":    []map[string]string{{"type": "move", "value": tc.value}},
			}, &rule)
			if code != tc.want {
				t.Fatalf("move=%q code=%d, want %d", tc.value, code, tc.want)
			}
			var rows int
			if err := a.db.QueryRow(`SELECT COUNT(*) FROM mail_rules WHERE name=?`, "move "+tc.name).Scan(&rows); err != nil {
				t.Fatal(err)
			}
			wantRows := 0
			if tc.want == http.StatusCreated {
				wantRows = 1
			}
			if rows != wantRows {
				t.Fatalf("move=%q persisted rules=%d, want %d", tc.value, rows, wantRows)
			}
		})
	}
}
