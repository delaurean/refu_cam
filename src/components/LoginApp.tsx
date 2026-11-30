"use client";

import { useEffect, useState } from "react";
import s from "./LoginApp.module.css";

type Session = { mode: "open" | "locked" | "password"; authed: boolean; message: string | null };

const goAdmin = () => window.location.replace(`/admin${window.location.search}`);

export default function LoginApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    fetch("/api/admin/session", { cache: "no-store" })
      .then((r) => r.json())
      .then((sess: Session) => {
        if (sess.authed) goAdmin();
        else setSession(sess);
      })
      .catch(() => setSession({ mode: "password", authed: false, message: null }));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      goAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo entrar");
      setSending(false);
    }
  };

  return (
    <main className={s.app}>
      <form className={s.card} onSubmit={submit}>
        <p className={s.logo}>refu_cam</p>
        <h1>Admin</h1>
        {session?.mode === "locked" ? (
          <p className={s.error}>{session.message}</p>
        ) : (
          <>
            <p className={s.muted}>Escribe la contraseña del equipo para gestionar los eventos.</p>
            <input
              type="password"
              autoFocus
              autoComplete="current-password"
              placeholder="Contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={!session || sending}
            />
            {error && <p className={s.error}>{error}</p>}
            <button type="submit" className="primary" disabled={!session || !password || sending}>
              {sending ? "Entrando…" : "Entrar"}
            </button>
          </>
        )}
      </form>
    </main>
  );
}
