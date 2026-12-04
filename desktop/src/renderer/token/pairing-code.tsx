import { useDzhura } from "@/shared/store";

/** While no owner is bound: the command that binds the bot to the owner's Telegram account. */
export function PairingCode() {
  const code = useDzhura((s) => s.pairingCode);
  if (!code) return null;
  return (
    <section className="shrink-0 rounded-xl border bg-background p-3">
      <p className="text-sm font-medium">Send this to your bot</p>
      <code className="mt-1 block font-mono text-sm select-all">
        /start {code}
      </code>
    </section>
  );
}
