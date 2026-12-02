import {
  Sidebar,
  SidebarContent,
  SidebarInset,
  SidebarProvider,
} from "@/shared/ui/sidebar";

export function App() {
  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarContent />
      </Sidebar>
      <SidebarInset />
    </SidebarProvider>
  );
}
