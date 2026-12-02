import { useEffect } from "react";
import { toast } from "sonner";
import { useDzhura } from "@/shared/store";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Toaster } from "@/shared/ui/sonner";

const TOAST_MS = 3_000;

/** The bot's messages for the window: a toast fades after 3 s, an alert stays until OK. */
export function Toasts() {
  const notices = useDzhura((s) => s.notices);
  const dismiss = useDzhura((s) => s.dismissNotice);
  const alert = notices.find((n) => n.alert);

  useEffect(() => {
    for (const n of notices) {
      if (n.alert) continue;
      // The id keeps a repeated effect run (Strict Mode) from showing it twice.
      toast(n.text, { id: n.id, duration: TOAST_MS });
      dismiss(n.id);
    }
  }, [notices, dismiss]);

  return (
    <>
      <Toaster position="top-center" />
      {alert && (
        <AlertDialog
          key={alert.id}
          open
          onOpenChange={(open) => {
            if (!open) dismiss(alert.id);
          }}
        >
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Message from the bot</AlertDialogTitle>
              <AlertDialogDescription>{alert.text}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => dismiss(alert.id)}>
                OK
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
