package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

const defaultAPITokenTTL = 90 * 24 * time.Hour

var validAPITokenScopes = map[string]bool{
	"*":                    true,
	"domains:read":         true,
	"domains:write":        true,
	"mailboxes:read":       true,
	"mailboxes:write":      true,
	"messages:read":        true,
	"messages:send":        true,
	"messages:manage":      true,
	"users:reset-password": true,
	"aliases:read":         true,
	"aliases:write":        true,
	"dns:read":             true,
	"dns:check":            true,
}

func (a *App) handleListAPITokens(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	rows, err := a.db.QueryContext(r.Context(), `SELECT id,name,last_used_at,expires_at,disabled,scopes_json,created_at,updated_at
		FROM api_tokens WHERE user_id=? ORDER BY created_at DESC`, user.ID)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to list api tokens")
		return
	}
	defer rows.Close()
	items := []APIToken{}
	for rows.Next() {
		item, err := scanAPIToken(rows)
		if err != nil {
			respondError(w, http.StatusInternalServerError, "failed to scan api tokens")
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to list api tokens")
		return
	}
	respondJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a *App) handleCreateAPIToken(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	var req struct {
		Name            string          `json:"name"`
		ExpiresAt       string          `json:"expiresAt"`
		Scopes          json.RawMessage `json:"scopes"`
		CurrentPassword string          `json:"currentPassword"`
	}
	if err := decodeAuthJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	// API token 绕过 2FA 且默认活 90 天：只凭会话就能签发，等于给被盗会话
	// （同站子域 XSS、未锁屏的浏览器）留一条比改密更长寿的全权后门。
	// 签发必须再认证，并沿用 2FA/改密的同一套限速。
	clientIP := r.RemoteAddr
	if err := a.beginReauth(r.Context(), user.Email, clientIP); err != nil {
		if errors.Is(err, errReauthRateLimited) {
			respondError(w, http.StatusTooManyRequests, "尝试次数过多，请稍后再试")
			return
		}
		respondError(w, http.StatusInternalServerError, "failed to check rate limit")
		return
	}
	if err := a.verifyCurrentPassword(r.Context(), user.ID, req.CurrentPassword); err != nil {
		if recordErr := a.recordReauthFailure(r.Context(), user.Email, clientIP); errors.Is(recordErr, errReauthRateLimited) {
			respondError(w, http.StatusTooManyRequests, "尝试次数过多，请稍后再试")
			return
		}
		respondError(w, http.StatusUnauthorized, "当前密码错误")
		return
	}
	_ = a.clearLoginAccountFailures(r.Context(), user.Email)
	name := strings.TrimSpace(req.Name)
	if name == "" {
		badRequest(w, errors.New("name is required"))
		return
	}
	if len([]rune(name)) > 80 {
		badRequest(w, errors.New("name cannot exceed 80 characters"))
		return
	}
	expiresAt, err := parseOptionalFutureTime(req.ExpiresAt, a.now().UTC())
	if err != nil {
		badRequest(w, err)
		return
	}
	if expiresAt == nil {
		defaultExpiry := a.now().UTC().Add(defaultAPITokenTTL)
		expiresAt = &defaultExpiry
	}
	var requestedScopes []string
	if len(req.Scopes) > 0 {
		if string(req.Scopes) == "null" || json.Unmarshal(req.Scopes, &requestedScopes) != nil {
			badRequest(w, errors.New("scopes must be an array of strings"))
			return
		}
	} else {
		requestedScopes = nil
	}
	scopes, err := normalizeAPITokenScopes(requestedScopes)
	if err != nil {
		badRequest(w, err)
		return
	}
	id := newID("apt")
	token := "lq_" + randomToken()
	now := a.now().UTC().Format(time.RFC3339Nano)
	var expiresValue any
	if expiresAt != nil {
		expiresValue = expiresAt.UTC().Format(time.RFC3339Nano)
	}
	if _, err := a.db.ExecContext(r.Context(), `INSERT INTO api_tokens(id,user_id,name,token_hash,expires_at,disabled,scopes_json,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?)`, id, user.ID, name, hashToken(token), expiresValue, 0, jsonEncode(scopes), now, now); err != nil {
		respondError(w, http.StatusInternalServerError, "failed to create api token")
		return
	}
	item, err := a.apiTokenByID(r.Context(), user.ID, id)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to load api token")
		return
	}
	respondJSON(w, http.StatusCreated, map[string]any{"token": token, "item": item})
}

func (a *App) handleUpdateAPIToken(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		respondError(w, http.StatusNotFound, "api token not found")
		return
	}
	var req struct {
		Name            *string   `json:"name"`
		ExpiresAt       *string   `json:"expiresAt"`
		Disabled        *bool     `json:"disabled"`
		Scopes          *[]string `json:"scopes"`
		CurrentPassword string    `json:"currentPassword"`
	}
	if err := decodeAuthJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	current, err := a.apiTokenByID(r.Context(), user.ID, id)
	if err != nil {
		respondError(w, http.StatusNotFound, "api token not found")
		return
	}
	name := current.Name
	if req.Name != nil {
		name = strings.TrimSpace(*req.Name)
		if name == "" {
			badRequest(w, errors.New("name is required"))
			return
		}
		if len([]rune(name)) > 80 {
			badRequest(w, errors.New("name cannot exceed 80 characters"))
			return
		}
	}
	var expiresValue any
	if current.ExpiresAt != nil {
		expiresValue = current.ExpiresAt.UTC().Format(time.RFC3339Nano)
	}
	if req.ExpiresAt != nil {
		if strings.TrimSpace(*req.ExpiresAt) == "" {
			badRequest(w, errors.New("expiresAt must be an RFC3339 timestamp"))
			return
		}
		expiresAt, err := parseOptionalFutureTime(*req.ExpiresAt, a.now().UTC())
		if err != nil {
			badRequest(w, err)
			return
		}
		expiresValue = nil
		if expiresAt != nil {
			expiresValue = expiresAt.UTC().Format(time.RFC3339Nano)
		}
	}
	disabled := current.Disabled
	if req.Disabled != nil {
		disabled = *req.Disabled
	}
	scopes := current.Scopes
	if req.Scopes != nil {
		scopes, err = normalizeAPITokenScopes(*req.Scopes)
		if err != nil {
			badRequest(w, err)
			return
		}
	}
	// 改权限、延长有效期、重新启用都是把一枚已存在的 token 变得更强；
	// 只凭会话就能做等于绕过 .171 给创建路径加的再认证：被盗会话可以把
	// 一枚已泄露的低权 token 升成 "*" 或让已撤销的 token 复活。降权、
	// 改名、禁用是纯收敛操作，不要求密码。
	expiryChanged := false
	if req.ExpiresAt != nil {
		currentExpiry := ""
		if current.ExpiresAt != nil {
			currentExpiry = current.ExpiresAt.UTC().Format(time.RFC3339Nano)
		}
		nextExpiry := ""
		if expiresValue != nil {
			nextExpiry = expiresValue.(string)
		}
		expiryChanged = currentExpiry != nextExpiry
	}
	needsReauth := expiryChanged
	if req.Scopes != nil && !sameAPITokenScopeSet(scopes, current.Scopes) {
		needsReauth = true
	}
	if req.Disabled != nil && current.Disabled && !disabled {
		needsReauth = true
	}
	if needsReauth {
		clientIP := r.RemoteAddr
		if err := a.beginReauth(r.Context(), user.Email, clientIP); err != nil {
			if errors.Is(err, errReauthRateLimited) {
				respondError(w, http.StatusTooManyRequests, "尝试次数过多，请稍后再试")
				return
			}
			respondError(w, http.StatusInternalServerError, "failed to check rate limit")
			return
		}
		if err := a.verifyCurrentPassword(r.Context(), user.ID, req.CurrentPassword); err != nil {
			if recordErr := a.recordReauthFailure(r.Context(), user.Email, clientIP); errors.Is(recordErr, errReauthRateLimited) {
				respondError(w, http.StatusTooManyRequests, "尝试次数过多，请稍后再试")
				return
			}
			respondError(w, http.StatusUnauthorized, "当前密码错误")
			return
		}
		_ = a.clearLoginAccountFailures(r.Context(), user.Email)
	}
	res, err := a.db.ExecContext(r.Context(), `UPDATE api_tokens SET name=?,expires_at=?,disabled=?,scopes_json=?,updated_at=? WHERE id=? AND user_id=?`,
		name, expiresValue, boolInt(disabled), jsonEncode(scopes), a.now().UTC().Format(time.RFC3339Nano), id, user.ID)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to update api token")
		return
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		respondError(w, http.StatusNotFound, "api token not found")
		return
	}
	item, err := a.apiTokenByID(r.Context(), user.ID, id)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to load api token")
		return
	}
	respondJSON(w, http.StatusOK, item)
}

func (a *App) handleDeleteAPIToken(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	res, err := a.db.ExecContext(r.Context(), `DELETE FROM api_tokens WHERE id=? AND user_id=?`, chi.URLParam(r, "id"), user.ID)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to delete api token")
		return
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		respondError(w, http.StatusNotFound, "api token not found")
		return
	}
	respondJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) apiTokenByID(ctx context.Context, userID, id string) (APIToken, error) {
	row := a.db.QueryRowContext(ctx, `SELECT id,name,last_used_at,expires_at,disabled,scopes_json,created_at,updated_at
		FROM api_tokens WHERE id=? AND user_id=?`, id, userID)
	return scanAPIToken(row)
}

type apiTokenScanner interface{ Scan(dest ...any) error }

func scanAPIToken(row apiTokenScanner) (APIToken, error) {
	var item APIToken
	var lastUsed, expires sql.NullString
	var disabled int
	var scopesJSON, created, updated string
	if err := row.Scan(&item.ID, &item.Name, &lastUsed, &expires, &disabled, &scopesJSON, &created, &updated); err != nil {
		return item, err
	}
	item.LastUsedAt = nullableTime(lastUsed)
	item.ExpiresAt = nullableTime(expires)
	item.Disabled = intBool(disabled)
	item.Scopes = jsonDecodeSlice(scopesJSON)
	item.CreatedAt = parseTime(created)
	item.UpdatedAt = parseTime(updated)
	return item, nil
}

func normalizeAPITokenScopes(scopes []string) ([]string, error) {
	if scopes == nil {
		// 以前省略 scopes 会静默签发全权限 token：客户端丢个字段就拿到 "*"。
		// 要全权限必须显式写 ["*"]。
		return nil, errors.New(`scopes is required (use ["*"] for full access)`)
	}
	if len(scopes) == 0 {
		return nil, errors.New("at least one api token scope is required")
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		scope = strings.ToLower(strings.TrimSpace(scope))
		if !validAPITokenScopes[scope] {
			return nil, fmt.Errorf("invalid api token scope: %s", scope)
		}
		if !seen[scope] {
			seen[scope] = true
			out = append(out, scope)
		}
	}
	if seen["*"] && len(out) != 1 {
		return nil, errors.New("wildcard scope cannot be combined with other scopes")
	}
	return out, nil
}

func sameAPITokenScopeSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	counts := make(map[string]int, len(a))
	for _, scope := range a {
		counts[scope]++
	}
	for _, scope := range b {
		counts[scope]--
		if counts[scope] < 0 {
			return false
		}
	}
	for _, n := range counts {
		if n != 0 {
			return false
		}
	}
	return true
}

func parseOptionalFutureTime(value string, now time.Time) (*time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return nil, errors.New("expiresAt must be an RFC3339 timestamp")
	}
	t = t.UTC()
	if !t.After(now) {
		return nil, errors.New("expiresAt must be in the future")
	}
	return &t, nil
}
