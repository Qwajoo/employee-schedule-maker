"use client";

import { useState } from "react";
import { uiStringsFor } from "@/lib/ui-strings";

const strings = uiStringsFor("en");
const t = {
  send: strings.contactSend,
  sending: strings.contactSending,
  stored: strings.contactStored,
  storeFailed: strings.contactStoreFailed,
};

export default function ContactForm() {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setStatus(t.sending);
    try {
      const data = new FormData(form);
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const body = (await response.json()) as { ok?: boolean };
      if (response.ok && body.ok) {
        setStatus(t.stored);
        form.reset();
      } else {
        setStatus(t.storeFailed);
      }
    } catch {
      setStatus(t.storeFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="esm-form" data-shipsite-contact onSubmit={onSubmit}>
      <label>
        Your email
        <input className="esm-input" type="email" name="email" required autoComplete="email" />
      </label>
      <label>
        Message
        <textarea className="esm-input" name="message" required />
      </label>
      <button className="esm-btn esm-btn-primary" type="submit" disabled={busy} aria-busy={busy}>
        {busy ? t.sending : t.send}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
