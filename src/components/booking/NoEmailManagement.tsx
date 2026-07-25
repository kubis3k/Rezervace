"use client";

import { useState } from "react";

export function NoEmailManagement({
  managementPath,
  managementUrl,
  publicToken,
  qrSvg,
}: {
  managementPath: string;
  managementUrl: string;
  publicToken: string;
  qrSvg: string;
}) {
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState("");
  const [emailSaved, setEmailSaved] = useState(false);

  if (emailSaved) {
    return (
      <p className="success-note">
        E-mail je uložený. Potvrzení a připomínku pošleme na tuto adresu.
      </p>
    );
  }

  return (
    <section className="no-email-notice">
      <h2>Tenhle odkaz si uložte.</h2>
      <p>Potvrzení vám nepřijde, e-mail jste nezadali.</p>
      <div className="management-link">
        <code>{managementPath}</code>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(managementUrl);
            setCopied(true);
          }}
        >
          {copied ? "Zkopírováno" : "Kopírovat"}
        </button>
      </div>
      <div
        className="qr-code"
        role="img"
        aria-label="QR odkaz na správu rezervace"
        dangerouslySetInnerHTML={{ __html: qrSvg }}
      />
      <form
        className="email-capture"
        onSubmit={async (event) => {
          event.preventDefault();
          const response = await fetch(`/api/public/booking/${publicToken}/email`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
          });
          if (response.ok) setEmailSaved(true);
        }}
      >
        <label htmlFor="confirmation-email">Doplnit e-mail</label>
        <div>
          <input
            id="confirmation-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="submit">Uložit</button>
        </div>
      </form>
    </section>
  );
}
