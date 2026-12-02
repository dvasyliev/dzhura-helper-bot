import {
  BookOpen,
  FileText,
  Headphones,
  MessageCircle,
  MicVocal,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useDzhura } from "@/shared/store";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar";
import { bookTopics, CHAT_KEY, CHAT_TITLE, FIXED_TOPICS } from "./entries";

const FIXED_ICONS: Record<(typeof FIXED_TOPICS)[number]["key"], ReactNode> = {
  summary: <FileText />,
  "audio-summary": <Headphones />,
  karaoke: <MicVocal />,
};

function Entry({
  entryKey,
  title,
  icon,
}: {
  entryKey: string;
  title: string;
  icon: ReactNode;
}) {
  const active = useDzhura((s) => s.selected === entryKey);
  const select = useDzhura((s) => s.select);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? "true" : undefined}
        onClick={() => select(entryKey)}
      >
        {icon}
        <span>{title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar() {
  const topics = useDzhura((s) => s.topics);
  const books = useMemo(() => bookTopics(topics), [topics]);

  return (
    <Sidebar>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <Entry
                entryKey={CHAT_KEY}
                title={CHAT_TITLE}
                icon={<MessageCircle />}
              />
              {FIXED_TOPICS.map((t) => (
                <Entry
                  key={t.key}
                  entryKey={t.key}
                  title={t.title}
                  icon={FIXED_ICONS[t.key]}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {books.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Books</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {books.map((b) => (
                  <Entry
                    key={b.key}
                    entryKey={b.key}
                    title={b.name}
                    icon={<BookOpen />}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
    </Sidebar>
  );
}
