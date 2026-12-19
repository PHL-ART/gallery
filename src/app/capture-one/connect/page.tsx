"use client";
import { useState } from "react";
import { signIn } from "next-auth/react";

export default function Connect() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/capture-one/authorize", { method: "POST" });
      if (response.status === 401) {
        await signIn("github", { callbackUrl: "/capture-one/connect" });
        return;
      }
      if (!response.ok) throw new Error();
      setCode((await response.json()).token);
    } catch {
      setError("Could not authorize Capture One. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setError("Select and copy the code from the field below.");
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-canvas p-6 text-[var(--text)]">
      <section className="w-full max-w-lg space-y-5 bg-panel p-6 sm:p-10">
        <h1 className="font-display text-3xl font-bold tracking-tight">Connect Capture One</h1>
        <p>{code
          ? "Copy the code, return to Capture One, paste it into Web-gallery settings and click Connect."
          : "Use your gallery administrator account to allow Capture One to publish photos for eight hours."}</p>
        {code ? (
          <>
            <label className="block">
              <span className="text-sm">Connection code</span>
              <input className="focus-red mt-2 block w-full border border-current bg-canvas p-2 font-mono"
                value={code} readOnly onFocus={event => event.target.select()} />
            </label>
            <button type="button" className="focus-red bg-[var(--text)] px-4 py-2 text-[var(--bg)]" onClick={copyCode}>
              {copied ? "Copy again" : "Copy code"}
            </button>
            <span role="status" className="ml-3 text-sm">{copied && "Code copied."}</span>
          </>
        ) : (
          <button type="button" className="focus-red bg-[var(--text)] px-4 py-2 text-[var(--bg)] disabled:opacity-60"
            disabled={busy} onClick={connect}>
            {busy ? "Connecting…" : "Authorize with GitHub"}
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
