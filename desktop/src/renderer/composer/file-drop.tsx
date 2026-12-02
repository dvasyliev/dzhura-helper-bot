import { useEffect, useState } from "react";
import { useDzhura } from "@/shared/store";

/**
 * Files dropped anywhere on the window go to main, one call each, and the view
 * switches to the chat, where the bot answers. While files are dragged over, a
 * dashed overlay says so. Works only while the bot runs.
 */
export function FileDrop() {
  const running = useDzhura((s) => s.process?.state === "running");
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      e.dataTransfer?.types.includes("Files") ?? false;
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // otherwise the window would open the file itself
      setDragging(running);
    };
    const drop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (!files?.length) return;
      e.preventDefault();
      setDragging(false);
      if (!running) return;
      for (const file of files) window.dzhura.dropFile(file);
      useDzhura.getState().select("chat");
    };
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragging(false); // left the window
    };

    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    document.addEventListener("dragleave", leave);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", drop);
      document.removeEventListener("dragleave", leave);
    };
  }, [running]);

  if (!dragging) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-3 z-40 grid place-items-center rounded-2xl border-2 border-dashed border-ring bg-background/80 text-sm font-medium backdrop-blur-xs"
    >
      Drop files to send them to the bot
    </div>
  );
}
