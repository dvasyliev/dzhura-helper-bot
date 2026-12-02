import { useEffect, useState } from "react";
import type { MirrorMessage } from "../../../src/lib/mirror/protocol";
import { MessageList } from "@/chat";
import { Composer, FileDrop } from "@/composer";
import { AppSidebar, entryTitle } from "@/sidebar";
import { useDzhura } from "@/shared/store";
import { CrashPanel, StatusLine, Toasts } from "@/status";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/shared/ui/sidebar";

const NO_MESSAGES: MirrorMessage[] = [];

/** The messages of the selected entry: the chat, or one topic. */
function useShownMessages(): MirrorMessage[] {
  return useDzhura((s) =>
    s.selected === "chat"
      ? s.messages
      : (s.topics.find((t) => t.key === s.selected)?.messages ?? NO_MESSAGES),
  );
}

function Main() {
  const selected = useDzhura((s) => s.selected);
  const title = useDzhura((s) => entryTitle(s.selected, s.topics));
  const messages = useShownMessages();
  const chat = selected === "chat";

  return (
    <SidebarInset className="h-svh min-w-0">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger />
        <h1 className="truncate text-sm font-medium">{title}</h1>
        <StatusLine className="ml-auto" />
      </header>
      <CrashPanel />
      <MessageList
        key={selected}
        messages={messages}
        topic={chat ? undefined : selected}
      />
      {/* Only the chat takes input. */}
      {chat && (
        <footer data-testid="composer-slot" className="shrink-0 px-4 pb-4">
          <Composer />
        </footer>
      )}
    </SidebarInset>
  );
}

const SIDEBAR_KEY = "sidebar-open";

/** Whether the sidebar was open when the window was last used; open when nothing is saved or storage is blocked. */
function savedSidebarOpen(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== "false";
  } catch (error) {
    console.warn("Reading the sidebar state failed:", error);
    return true;
  }
}

function saveSidebarOpen(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, String(open));
  } catch (error) {
    console.warn("Saving the sidebar state failed:", error); // the sidebar works, it just opens next time
  }
}

export function App() {
  const [sidebarOpen, setSidebarOpen] = useState(savedSidebarOpen);
  useEffect(() => {
    const unsubscribe = window.dzhura.onEvent(useDzhura.getState().apply);
    window.dzhura.ready(); // only now: what main sends before this would be lost
    return unsubscribe;
  }, []);

  return (
    <SidebarProvider
      open={sidebarOpen}
      onOpenChange={(open) => {
        setSidebarOpen(open);
        saveSidebarOpen(open);
      }}
    >
      <AppSidebar />
      <Main />
      <FileDrop />
      <Toasts />
    </SidebarProvider>
  );
}
