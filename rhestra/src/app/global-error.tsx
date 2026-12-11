"use client";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ background: "#080B13", color: "#E8EAF2", fontFamily: "system-ui, sans-serif", padding: "48px 24px" }}>
        <div style={{ maxWidth: 640, margin: "0 auto" }}>
          <h1 style={{ fontSize: 22, fontWeight: 600 }}>RHESTRA could not render</h1>
          <p style={{ color: "#99A3B5", marginTop: 12, lineHeight: 1.6 }}>
            A critical error prevented the application shell from loading
            {error.digest ? ` (digest ${error.digest})` : ""}. Reload the page; protocol state is
            unaffected.
          </p>
          <button
            onClick={reset}
            style={{
              marginTop: 20,
              padding: "10px 18px",
              borderRadius: 8,
              border: "1px solid rgba(153,163,181,0.3)",
              background: "rgba(155,135,255,0.16)",
              color: "#E8EAF2",
              cursor: "pointer",
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
