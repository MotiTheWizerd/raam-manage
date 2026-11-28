"use client";

import { useRef, type ReactNode } from "react";
import { CameraFeed } from "@/components/camera/CameraFeed";
import { cn } from "@/lib/cn";
import { useFullscreen } from "@/lib/hooks/useFullscreen";

// Slower than the gate popup's 400ms — a wall of cameras polling that fast
// would pound the hardware. 1s is smooth enough for monitoring.
const WALL_REFRESH_MS = 1000;

// One live camera in the wall: the same window as the gate popup (CameraFeed —
// detection toggle + fullscreen), but as an inline grid cell with no auto-close
// and no close button. When `onSelect` is given (the surrounding thumbnails),
// clicking the tile promotes it into the big center spotlight.
export function CameraTile({
  camId,
  title,
  onSelect,
  onExclude,
  pinned,
  onTogglePin,
  footer,
  autoDetect,
  detectLite,
}: {
  camId: string;
  title: string;
  onSelect?: () => void;
  onExclude?: () => void;
  /** The motion-follow wall's pin: keep this tile on the wall without motion. */
  pinned?: boolean;
  onTogglePin?: () => void;
  footer?: ReactNode;
  /** Object detection switched on from outside (the follow wall's button). */
  autoDetect?: boolean;
  /** One of several tiles: lighter detection (see CameraFeed). */
  detectLite?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(ref);

  return (
    <div
      ref={ref}
      onClick={onSelect}
      onKeyDown={
        onSelect
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect();
              }
            }
          : undefined
      }
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      title={onSelect ? `הצג את ${title} במרכז` : undefined}
      className={cn(
        "flex flex-col overflow-hidden border border-zinc-700 bg-zinc-900 shadow-sm",
        onSelect &&
          "cursor-pointer transition hover:border-zinc-400 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400",
        isFullscreen
          ? "h-screen w-screen rounded-none border-0"
          : "h-full rounded-xl"
      )}
    >
      <CameraFeed
        camId={camId}
        title={title}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        onExclude={onExclude}
        pinned={pinned}
        onTogglePin={onTogglePin}
        footer={footer}
        refreshMs={WALL_REFRESH_MS}
        fill
        autoDetect={autoDetect}
        detectLite={detectLite}
      />
    </div>
  );
}
