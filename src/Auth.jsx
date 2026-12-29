import { useState } from "react";
import { apiRequest } from "./api";
import "./Auth.css";

function Auth({ onAuthenticated, connectionError = "", onRetryConnection }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (loading) return;
    setError("");
    setLoading(true);

    try {
      const endpoint =
        mode === "login" ? "/auth/login" : "/auth/register";

      const trimmedEmail = email.trim();
      const body =
        mode === "login"
          ? { email: trimmedEmail, password }
          : { email: trimmedEmail, password, displayName: displayName.trim() };

      const result = await apiRequest(endpoint, {
        method: "POST",
        body,
      });

      if (!result?.user) {
        throw new Error("Unexpected response from authentication server.");
      }

      onAuthenticated(result.user);
    } catch (err) {
      setError(err.message || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  function switchMode() {
    setMode(mode === "login" ? "register" : "login");
    setError("");
  }

  return (
    <main className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <h1>Nexora</h1>
        <p className="auth-subtitle">
          {mode === "login"
            ? "Welcome back! Log in to continue."
            : "Create your Nexora account."}
        </p>

        {connectionError && (
          <div className="auth-connection-banner" role="alert">
            <span>{connectionError}</span>
            {onRetryConnection && (
              <button
                type="button"
                className="auth-retry-button"
                onClick={onRetryConnection}
                disabled={loading}
              >
                Retry
              </button>
            )}
          </div>
        )}

        {mode === "register" && (
          <div className="auth-field">
            <label htmlFor="auth-display-name">Full Name</label>
            <input
              id="auth-display-name"
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Enter your name"
              required
            />
          </div>
        )}

        <div className="auth-field">
          <label htmlFor="auth-email">Email Address</label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Enter your email"
            required
          />
        </div>

        <div className="auth-field">
          <label htmlFor="auth-password">Password</label>
          <input
            id="auth-password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Enter your password"
            minLength={8}
            required
          />
        </div>

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}

        <button
          className="auth-submit"
          type="submit"
          disabled={loading}
        >
          {loading
            ? "Please wait..."
            : mode === "login"
              ? "Login"
              : "Create Account"}
        </button>

        <p className="auth-switch">
          {mode === "login"
            ? "Don't have an account?"
            : "Already have an account?"}

          <button type="button" onClick={switchMode}>
            {mode === "login" ? "Register" : "Login"}
          </button>
        </p>
      </form>
    </main>
  );
}

export default Auth;
