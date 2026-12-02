import { File as FileIcon, FolderSearch, Smartphone } from "lucide-react";
import type { MirrorFile } from "../../../../src/lib/mirror/protocol";
import { fileUrl } from "../../shared/file-url";
import { Button } from "@/shared/ui/button";

/** A file the phone sent has no copy here, so it has no path. */
function PhoneOnly({ file }: { file: MirrorFile }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <Smartphone className="size-4 shrink-0 opacity-70" aria-hidden />
      <span className="min-w-0 truncate">{file.name}</span>
      <span className="shrink-0 text-xs opacity-70">On your phone</span>
    </div>
  );
}

function Document({ file }: { file: MirrorFile }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <FileIcon className="size-4 shrink-0 opacity-70" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{file.name}</span>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Open ${file.name}`}
        onClick={() => window.dzhura.openFile(file.path, false)}
      >
        Open
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Show ${file.name} in Finder`}
        title="Show in Finder"
        onClick={() => window.dzhura.openFile(file.path, true)}
      >
        <FolderSearch />
      </Button>
    </div>
  );
}

function Attachment({ file }: { file: MirrorFile }) {
  if (file.path === "") return <PhoneOnly file={file} />;
  const src = fileUrl(file.path);
  switch (file.kind) {
    case "photo":
      return (
        <img
          src={src}
          alt={file.name}
          loading="lazy"
          className="h-60 max-w-full rounded-lg bg-background/50 object-contain"
        />
      );
    case "video":
      return (
        // The files are the owner's own recordings and karaoke videos: there are no caption tracks to offer.
        // oxlint-disable-next-line jsx-a11y/media-has-caption
        <video
          src={src}
          controls
          preload="metadata"
          className="h-60 min-w-64 max-w-full rounded-lg bg-black"
        />
      );
    case "audio":
      return (
        <div className="flex w-80 max-w-full flex-col gap-1">
          <span className="truncate text-sm">{file.name}</span>
          {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- the owner's own recordings have no caption tracks */}
          <audio src={src} controls preload="metadata" className="w-full" />
        </div>
      );
    case "document":
      return <Document file={file} />;
  }
}

/** The files of a message: images and players from `data/`, other files as a row with Open and Show in Finder. */
export function Files({ files }: { files: MirrorFile[] }) {
  return (
    <div className="flex flex-col gap-2">
      {files.map((file, i) => (
        <Attachment key={`${i}:${file.path}`} file={file} />
      ))}
    </div>
  );
}
