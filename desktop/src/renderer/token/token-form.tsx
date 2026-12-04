import { useState, type FormEvent } from "react";
import { useDzhura } from "@/shared/store";
import { Button } from "@/shared/ui/button";

/** When the bot stopped for want of a token: one password field; the token is never shown again after it is saved. */
export function TokenForm() {
  const needsToken = useDzhura((s) => s.process?.needsToken);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  if (!needsToken) return null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const value = new FormData(form).get("token");
    if (typeof value !== "string") return;
    setSaving(true);
    setError(undefined);
    window.dzhura
      .saveToken(value.trim())
      .then((answer) => {
        if (answer.ok) form.reset();
        else setError(answer.error);
      })
      .catch(() => setError("Не вдалося зберегти токен"))
      .finally(() => setSaving(false));
  };

  return (
    <form
      onSubmit={submit}
      className="shrink-0 rounded-xl border bg-background p-3"
    >
      <label htmlFor="bot-token" className="text-sm font-medium">
        Токен бота
      </label>
      <p className="mt-1 text-xs text-muted-foreground">
        Візьміть його у @BotFather. Він зберігається у в’язці ключів macOS.
      </p>
      <input
        id="bot-token"
        name="token"
        type="password"
        required
        autoComplete="off"
        spellCheck={false}
        className="mt-2 h-8 w-full rounded-lg border bg-background px-2 text-sm"
      />
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" className="mt-2" disabled={saving}>
        Зберегти
      </Button>
    </form>
  );
}
