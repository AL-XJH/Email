package app

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// publicBaseUrl is compared verbatim against the browser Origin header. Saving it
// with a trailing slash used to 403 every write request, including login.
func TestSettingsNormalizesPublicBaseURL(t *testing.T) {
	a := newTestApp(t)
	ts := httptest.NewServer(a.Router())
	defer ts.Close()
	admin := &testClient{t: t, server: ts}
	if code := admin.do("POST", "/api/auth/login", map[string]string{"email": "admin@lanqin.local", "password": "ChangeMe123!"}, nil); code != http.StatusOK {
		t.Fatalf("login=%d", code)
	}
	if code := admin.do("POST", "/api/admin/settings", map[string]string{"publicBaseUrl": "https://mail.example.test/"}, nil); code != http.StatusOK {
		t.Fatalf("trailing slash settings update=%d, want 200", code)
	}
	if got := a.config().PublicBaseURL; got != "https://mail.example.test" {
		t.Fatalf("publicBaseUrl=%q, want normalized origin", got)
	}
	for _, bad := range []string{
		"https://mail.example.test/prefix",
		"https://mail.example.test/?probe=1",
		"https://mail.example.test/#fragment",
	} {
		if code := admin.do("POST", "/api/admin/settings", map[string]string{"publicBaseUrl": bad}, nil); code != http.StatusBadRequest {
			t.Fatalf("publicBaseUrl %q accepted with code=%d, want 400", bad, code)
		}
	}
}

// 把「访问地址」清空保存过：存成空串后 crossSiteRequestGuard 对所有带 Origin 的
// 写请求（含 /api/auth/login）返回 403，且 DB 值启动时覆盖 env，重启不自愈。
// 留空必须按「不修改」处理，并保留按 publicHostname 回退的兜底。
func TestClearingPublicBaseURLKeepsExistingOrigin(t *testing.T) {
	a := newTestApp(t)
	a.updateConfig(func(cfg *Config) {
		cfg.PublicBaseURL = "https://mail.example.test"
		cfg.AllowInsecureHTTP = false
	})
	ts := httptest.NewServer(a.Router())
	defer ts.Close()
	admin := &testClient{t: t, server: ts}
	if code := admin.do("POST", "/api/auth/login", map[string]string{"email": "admin@lanqin.local", "password": "ChangeMe123!"}, nil); code != http.StatusOK {
		t.Fatalf("login=%d", code)
	}
	if code := admin.do("POST", "/api/admin/settings", map[string]string{"publicBaseUrl": "  "}, nil); code != http.StatusOK {
		t.Fatalf("clearing publicBaseUrl code=%d, want 200", code)
	}
	if got := a.config().PublicBaseURL; got != "https://mail.example.test" {
		t.Fatalf("publicBaseUrl=%q after blank save, want the previous origin", got)
	}
	// 浏览器同源写请求必须还能进到登录逻辑（401 而不是 403）。
	req, _ := http.NewRequest("POST", ts.URL+"/api/auth/login", nil)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://mail.example.test")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode == http.StatusForbidden {
		t.Fatal("same-origin write still rejected after saving a blank publicBaseUrl")
	}
}

// 存量配置里 publicBaseUrl 已经是空串时（老 DB / 手改 env），守卫要退回
// publicHostname，不能把整站写请求锁死；非本域名仍然拒绝。
func TestCrossSiteGuardFallsBackToPublicHostnameWhenBaseURLEmpty(t *testing.T) {
	a := newTestApp(t)
	a.updateConfig(func(cfg *Config) {
		cfg.PublicBaseURL = ""
		cfg.AllowInsecureHTTP = false
	})
	if !a.allowedCORSOrigin("https://mail.example.test") {
		t.Fatal("empty publicBaseUrl must fall back to publicHostname")
	}
	if a.allowedCORSOrigin("https://www.mail.example.test") {
		t.Fatal("sibling subdomain must stay rejected")
	}
	if a.allowedCORSOrigin("http://mail.example.test") {
		t.Fatal("plain http must not match an https hostname")
	}
}

func TestCrossSiteGuardAcceptsPublicBaseURLWithTrailingSlash(t *testing.T) {
	a := newTestApp(t)
	a.updateConfig(func(cfg *Config) {
		cfg.PublicBaseURL = "https://mail.example.test/"
	})
	ts := httptest.NewServer(a.Router())
	defer ts.Close()

	// Same origin the browser actually sends: must reach the login handler.
	req, _ := http.NewRequest("POST", ts.URL+"/api/auth/login", nil)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://mail.example.test")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode == http.StatusForbidden {
		t.Fatalf("same-origin login rejected with trailing-slash base URL")
	}

	// A sibling subdomain must still be rejected.
	req, _ = http.NewRequest("POST", ts.URL+"/api/auth/login", nil)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://www.mail.example.test")
	req.Header.Set("Sec-Fetch-Site", "same-site")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("sibling subdomain login code=%d, want 403", resp.StatusCode)
	}
}
