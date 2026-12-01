import React, { useState } from "react";
import { KeyRound, LogIn, LogOut, CheckCircle2, AlertCircle, X, ExternalLink } from "lucide-react";
import type { SDKAuthInfo } from "../../shared/types";

interface AuthModalProps {
  open: boolean;
  authInfo: SDKAuthInfo;
  onClose: () => void;
  onAuthUpdated: (info: SDKAuthInfo) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  authInfo,
  onClose,
  onAuthUpdated,
}) => {
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [oauthPending, setOauthPending] = useState(false);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!open) return null;

  const handleSaveApiKey = async () => {
    setSavingKey(true);
    setLocalError(null);
    try {
      const resp = await fetch("/api/auth/apikey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: apiKeyInput }),
      });
      const data = (await resp.json()) as SDKAuthInfo;
      onAuthUpdated(data);
      if (data.authenticated) {
        setApiKeyInput("");
      } else if (data.error) {
        setLocalError(data.error);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingKey(false);
    }
  };

  const handleOAuthLogin = async () => {
    setOauthPending(true);
    setLoginUrl(null);
    setLocalError(null);

    try {
      const resp = await fetch("/api/auth/login", { method: "POST" });
      const reader = resp.body?.getReader();
      if (!reader) throw new Error("无法读取登录流");
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith("data:")) continue;
          const payload = JSON.parse(line.slice(5).trim()) as {
            type: string;
            url?: string;
            authInfo?: SDKAuthInfo;
            error?: string;
          };
          if (payload.type === "login_url" && payload.url) {
            setLoginUrl(payload.url);
          } else if (payload.type === "login_success" && payload.authInfo) {
            onAuthUpdated(payload.authInfo);
            setLoginUrl(null);
          } else if (payload.type === "login_error") {
            setLocalError(payload.error || "授权登录失败");
          }
        }
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setOauthPending(false);
    }
  };

  const handleLogout = async () => {
    const resp = await fetch("/api/auth/logout", { method: "POST" });
    const data = (await resp.json()) as SDKAuthInfo;
    onAuthUpdated(data);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card auth-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <KeyRound size={18} className="accent-icon" />
            <h3>Cursor SDK 身份认证配置</h3>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className={`auth-status-banner ${authInfo.authenticated ? "ok" : "warn"}`}>
            {authInfo.authenticated ? (
              <>
                <CheckCircle2 size={18} />
                <div>
                  <div className="status-main">
                    Cursor SDK 已就绪
                    {authInfo.email ? ` (${authInfo.email})` : ""}
                    {authInfo.apiKeyName ? ` · Key: ${authInfo.apiKeyName}` : ""}
                  </div>
                  <div className="status-sub">
                    凭证来源:{" "}
                    {authInfo.source === "env_key"
                      ? "环境变量 CURSOR_API_KEY"
                      : authInfo.source === "runtime_key"
                        ? "当前会话 API Key"
                        : "本地 Cursor OAuth 授权 (~/.cursor/sdk/auth.json)"}
                  </div>
                </div>
              </>
            ) : (
              <>
                <AlertCircle size={18} />
                <div>
                  <div className="status-main">尚未配置 Cursor SDK 凭证</div>
                  <div className="status-sub">
                    本竞技场无任何本地假 AI 脚本，每一回合坦克行动都必须调用真实大模型返回决策。请先通过下方任一方式完成认证！
                  </div>
                </div>
              </>
            )}
          </div>

          {localError && <div className="error-alert">{localError}</div>}

          <div className="auth-section">
            <h4>方式一：一键浏览器 OAuth 登录 (推荐)</h4>
            <p className="muted-desc">
              调用 <code>Cursor.auth.login()</code> 打开浏览器完成 Cursor 账号授权，自动签发并持久化 SDK 凭证。
            </p>
            <button
              className="primary-btn full-w"
              onClick={handleOAuthLogin}
              disabled={oauthPending}
            >
              <LogIn size={16} />
              {oauthPending ? "正在等待浏览器完成授权..." : "打开浏览器一键登录 Cursor"}
            </button>
            {loginUrl && (
              <div className="login-url-box">
                <span>若浏览器未自动弹出，请点击：</span>
                <a href={loginUrl} target="_blank" rel="noreferrer">
                  打开授权页面 <ExternalLink size={13} />
                </a>
              </div>
            )}
          </div>

          <div className="divider-line">或</div>

          <div className="auth-section">
            <h4>方式二：填入 CURSOR_API_KEY</h4>
            <p className="muted-desc">
              可在 <a href="https://cursor.com/dashboard/integrations" target="_blank" rel="noreferrer">Cursor Dashboard → Integrations</a> 创建 User API Key。
            </p>
            <div className="input-row">
              <input
                type="password"
                placeholder="粘贴 cursor_... 或 key_..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
              />
              <button
                className="secondary-btn"
                onClick={handleSaveApiKey}
                disabled={savingKey || !apiKeyInput.trim()}
              >
                {savingKey ? "验证中..." : "验证并应用"}
              </button>
            </div>
          </div>

          {authInfo.authenticated && (
            <div className="auth-footer">
              <button className="ghost-danger-btn" onClick={handleLogout}>
                <LogOut size={15} /> 清除当前登录态
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
