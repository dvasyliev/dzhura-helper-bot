import { useEffect } from "react";
import logo from "@/shared/logo.svg";
import { useDzhura } from "@/shared/store";
import { ChatList } from "@/sidebar";
import { PairingCode, TokenForm } from "@/token";
import { CrashPanel, StatusLine } from "@/status";

/** The sidebar beside Telegram: Джура's chats, and the bot's state at the bottom. */
export function App() {
  useEffect(() => {
    const unsubscribe = window.dzhura.onEvent(useDzhura.getState().apply);
    window.dzhura.ready(); // only now: what main sends before this would be lost
    return unsubscribe;
  }, []);

  return (
    <div className="flex h-svh flex-col gap-3 border-r bg-sidebar text-sidebar-foreground">
      {/* The window has no title bar: this strip drags it, below the traffic lights. */}
      <header className="flex shrink-0 items-center gap-2 px-4 pt-11 [-webkit-app-region:drag]">
        <img src={logo} alt="" className="size-4 rounded-sm" />
        <span className="text-sm font-semibold">Джура</span>
      </header>
      <div className="min-h-0 flex-1">
        <ChatList />
      </div>
      <footer className="flex shrink-0 flex-col gap-2 px-3 pb-3">
        <TokenForm />
        <PairingCode />
        <CrashPanel />
        <StatusLine className="px-1" />
      </footer>
    </div>
  );
}
