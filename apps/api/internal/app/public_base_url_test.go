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
