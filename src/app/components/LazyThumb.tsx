// MB46 P8 — lazy, viewport-aware, concurrency-bounded thumbnail slot.
// Only thumbnails inside the viewport (+ a small overscan margin) are requested;
// requests are deduplicated and limited to a small concurrent window; the parent
// keeps a bounded cache and evicts old entries. The main thumbnail provider's
// disk cache (64/128/256) is untouched.
import { useEffect, useRef, useState } from "react";
import { fileTypeIcon } from "./comparisonShared";

const THUMB_CONCURRENCY = 4;
let active = 0;
const queue: Array<() => void> = [];
const inFlight = new Map<string, Promise<void>>();

function pump(): void {
  while (active < THUMB_CONCURRENCY && queue.length > 0) {
    active += 1;
    const run = queue.shift();
    if (!run) continue;
    Promise.resolve()
      .then(run)
      .finally(() => { active -= 1; pump(); });
  }
}

function requestThumbnail(
  path: string,
  getThumbnail: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl?: string }>,
  onLoaded: (path: string, dataUrl: string) => void,
): void {
  if (inFlight.has(path)) return; // dedupe concurrent identical requests
  const task = () => {
    const p = getThumbnail(path, "small")
      .then((res) => { if (res?.ok && res.dataUrl) onLoaded(path, res.dataUrl); })
      .catch(() => { /* degrade to icon */ })
      .finally(() => inFlight.delete(path));
    inFlight.set(path, p);
  };
  queue.push(task);
  pump();
}

interface LazyThumbProps {
  path: string;
  name: string;
  fileType: string;
  cached?: string;
  getThumbnail: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl?: string }>;
  onLoaded: (path: string, dataUrl: string) => void;
}

export default function LazyThumb({ path, name, fileType, cached, getThumbnail, onLoaded }: LazyThumbProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const requested = useRef(false);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  // IntersectionObserver with a small overscan margin; disconnect once visible.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) { setVisible(true); io.disconnect(); return; }
        }
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || requested.current || cached) return;
    requested.current = true;
    requestThumbnail(path, getThumbnail, (p, dataUrl) => onLoadedRef.current(p, dataUrl));
  }, [visible, cached, path, getThumbnail]);

  return (
    <div ref={ref} className="flex h-16 items-center justify-center overflow-hidden rounded bg-[#0d0d10]">
      {cached
        ? <img src={cached} alt={name} className="max-h-full max-w-full object-contain" loading="lazy" />
        : fileTypeIcon(fileType === "image" ? "image" : fileType, 22)}
    </div>
  );
}