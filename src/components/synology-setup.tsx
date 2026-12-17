"use client";

import Image from "next/image";
import { useState } from "react";

export function SynologySetup({ paired }: { paired: boolean }) {
  const [ready, setReady] = useState(paired);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [sample, setSample] = useState("");
  return (
    <form className="grid gap-5 rounded-2xl border border-stone-200 bg-white p-6" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const fingerprint = new FormData(event.currentTarget).get("fingerprint");
      setBusy(true);
      setMessage("");
      setSample("");
      try {
        const response = await fetch("/api/synology/setup", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: ready ? "test" : "pair", fingerprint }),
        });
        const data = await response.json();
        if (!response.ok) setMessage(data.error);
        else if (data.paired) {
          setReady(true);
          setMessage("Pairing saved. Allow 30 seconds for the connector to check in.");
        } else if (data.sample) {
          setSample(data.sample);
          setMessage("Connected. The NAS read Connector-Test and returned this test preview.");
        }
      } catch { setMessage("Connection interrupted. Refresh the page and try again."); }
      finally { setBusy(false); }
    }}>
      {ready ? <p>Paired · Test access to the empty Connector-Test folder and generate a sample without publishing a gallery.</p> :
        <label className="grid gap-2 text-sm">Pairing fingerprint from the container log
          <input name="fingerprint" required pattern="[a-f0-9]{64}" autoComplete="off"
            className="w-full rounded-xl border border-stone-300 p-3 font-mono" />
          Verify the 64 characters before pairing. Only one connector can be registered.
        </label>}
      <button disabled={busy} className="rounded-xl bg-stone-900 px-5 py-3 text-white disabled:opacity-60">
        {busy ? "Connecting…" : ready ? "Test connection" : "Pair NAS"}
      </button>
      <p role="status" className="text-sm">{message}</p>
      {sample && <Image unoptimized width={420} height={236} alt="Watermarked connection test" src={`data:image/jpeg;base64,${sample}`} />}
    </form>
  );
}
