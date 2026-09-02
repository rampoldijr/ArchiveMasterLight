import { useState, useEffect, useRef } from "react";
import { Play, Pause, Volume2, VolumeX, RotateCcw, Loader2, AlertTriangle, Video, Link2, Link2Off } from "lucide-react";
import {
  isChromiumRenderableVideo, mediaSourceUrl, formatMediaTime, clampMediaTime, syncTargetTime,
} from "./videoComparisonMath";

interface VideoComparisonProps {
  files: FileSystemEntry[];
  recommendedPath?: string | null;
}

type LoadState = "loading" | "ready" | "unsupported" | "error";

export default function VideoComparison({ files, recommendedPath }: VideoComparisonProps) {
  const count = files.length;
  const [primaryA, setPrimaryA] = useState(0);
  const [primaryB, setPrimaryB] = useState(count >= 2 ? 1 : 0);
  const [syncPlayback, setSyncPlayback] = useState(false);
  const [syncSeek, setSyncSeek] = useState(false);

  const [loadA, setLoadA] = useState<LoadState>("loading");
  const [loadB, setLoadB] = useState<LoadState>("loading");
  const [errorA, setErrorA] = useState("");
  const [errorB, setErrorB] = useState("");
  const [thumbA, setThumbA] = useState<string | null>(null);
  const [thumbB, setThumbB] = useState<string | null>(null);
  const [durA, setDurA] = useState(0);
  const [durB, setDurB] = useState(0);
  const [timeA, setTimeA] = useState(0);
  const [timeB, setTimeB] = useState(0);
  const [playingA, setPlayingA] = useState(false);
  const [playingB, setPlayingB] = useState(false);
  const [mutedA, setMutedA] = useState(false);
  const [mutedB, setMutedB] = useState(false);

  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const lastSyncAtRef = useRef(0);

  const fileA = files[primaryA];
  const fileB = files[primaryB];

  const withinCooldown = () => Date.now() - lastSyncAtRef.current < 250;
  const markSync = () => { lastSyncAtRef.current = Date.now(); };

  useEffect(() => {
    setLoadA("loading"); setLoadB("loading");
    setErrorA(""); setErrorB("");
    setThumbA(null); setThumbB(null);
    setDurA(0); setDurB(0); setTimeA(0); setTimeB(0);
    setPlayingA(false); setPlayingB(false);

    const api = window.archiveMaster;
    const setup = (
      file: FileSystemEntry | undefined,
      setLoad: (s: LoadState) => void,
      setErr: (e: string) => void,
      setThumb: (t: string | null) => void,
    ) => {
      if (!file) { setLoad("error"); setErr("File unavailable."); return; }
      if (!isChromiumRenderableVideo(file.extension)) {
        setLoad("unsupported");
        if (api) api.getThumbnail(file.path, "large").then((r) => { if (r.ok && r.dataUrl) setThumb(r.dataUrl); }).catch(() => {});
      }
    };
    setup(fileA, setLoadA, setErrorA, setThumbA);
    setup(fileB, setLoadB, setErrorB, setThumbB);
  }, [primaryA, primaryB, fileA, fileB]);

  // ─── Sync helpers (timestamp guard prevents A→B→A feedback loops) ──

  const handlePlayA = () => {
    setPlayingA(true);
    if (syncPlayback && !withinCooldown()) { markSync(); void videoBRef.current?.play().catch(() => {}); }
  };
  const handlePauseA = () => {
    setPlayingA(false);
    if (syncPlayback && !withinCooldown()) { markSync(); videoBRef.current?.pause(); }
  };
  const handlePlayB = () => {
    setPlayingB(true);
    if (syncPlayback && !withinCooldown()) { markSync(); void videoARef.current?.play().catch(() => {}); }
  };
  const handlePauseB = () => {
    setPlayingB(false);
    if (syncPlayback && !withinCooldown()) { markSync(); videoARef.current?.pause(); }
  };

  const togglePlay = (side: "A" | "B") => {
    const v = side === "A" ? videoARef.current : videoBRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };

  const seek = (side: "A" | "B", time: number) => {
    const v = side === "A" ? videoARef.current : videoBRef.current;
    const other = side === "A" ? videoBRef.current : videoARef.current;
    const dur = side === "A" ? durA : durB;
    const otherDur = side === "A" ? durB : durA;
    const setTime = side === "A" ? setTimeA : setTimeB;
    const setOtherTime = side === "A" ? setTimeB : setTimeA;
    const clamped = clampMediaTime(time, dur);
    if (v) v.currentTime = clamped;
    setTime(clamped);
    if (syncSeek && other && !withinCooldown()) {
      markSync();
      const t = syncTargetTime(clamped, otherDur);
      other.currentTime = t;
      setOtherTime(t);
    }
  };

  const toggleMute = (side: "A" | "B") => {
    const v = side === "A" ? videoARef.current : videoBRef.current;
    if (!v) return;
    v.muted = !v.muted;
    if (side === "A") setMutedA(v.muted); else setMutedB(v.muted);
  };

  const handleReset = () => {
    for (const v of [videoARef.current, videoBRef.current]) {
      if (v) { v.pause(); v.currentTime = 0; }
    }
    setPlayingA(false); setPlayingB(false); setTimeA(0); setTimeB(0);
    // Sync Playback / Sync Seek / mute toggles are intentionally preserved.
  };

  if (!fileA || !fileB) {
    return (
      <div className="flex-1 flex items-center justify-center text-foreground-muted text-body">
        Not enough videos to compare.
      </div>
    );
  }

  const renderPane = (
    side: "A" | "B",
    file: FileSystemEntry,
    recommended: boolean,
    videoRef: { current: HTMLVideoElement | null },
    load: LoadState,
    error: string,
    thumb: string | null,
    duration: number,
    time: number,
    playing: boolean,
    muted: boolean,
  ) => (
    <div className="flex flex-col min-w-0">
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Video size={13} className="text-purple-400 shrink-0" />
          <span className="text-caption font-mono font-semibold text-foreground truncate">{file.name}</span>
          <span className="text-caption text-foreground-muted/50 shrink-0">{file.extension}</span>
          {recommended && <span className="text-caption font-semibold text-success shrink-0">RECOMMENDED</span>}
        </div>
      </div>

      <div className="bg-black/70 border border-border-subtle rounded-lg overflow-hidden relative" style={{ height: "34vh" }}>
        {load === "unsupported" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-foreground-muted gap-2 p-4">
            {thumb ? (
              <img src={thumb} alt={file.name} draggable={false} className="max-h-[70%] max-w-full object-contain rounded" />
            ) : (
              <Video size={32} className="opacity-30" />
            )}
            <span className="text-[12px] text-center">Video preview unavailable — this format or codec is not supported by the current renderer.</span>
          </div>
        ) : load === "error" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-foreground-muted gap-2 p-4">
            <AlertTriangle size={24} className="text-warning" />
            <span className="text-[12px]">{error || "Unable to display video."}</span>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              src={mediaSourceUrl(file.path)}
              className="w-full h-full object-contain"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                const safe = Number.isFinite(d) && d > 0 ? d : 0;
                if (side === "A") { setDurA(safe); setLoadA("ready"); }
                else { setDurB(safe); setLoadB("ready"); }
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                if (side === "A") setTimeA(t); else setTimeB(t);
              }}
              onPlay={side === "A" ? handlePlayA : handlePlayB}
              onPause={side === "A" ? handlePauseA : handlePauseB}
              onError={() => {
                if (side === "A") { setLoadA("error"); setErrorA("Unable to display video."); }
                else { setLoadB("error"); setErrorB("Unable to display video."); }
              }}
            />
            {load === "loading" && (
              <div className="absolute inset-0 flex items-center justify-center text-foreground-muted">
                <Loader2 size={20} className="animate-spin mr-2" />
                <span className="text-[12px]">Loading video…</span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex items-center gap-2 mt-2">
        <button
          onClick={() => togglePlay(side)}
          disabled={load !== "ready"}
          className="p-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover disabled:opacity-30 transition-colors shrink-0"
          title={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <span className="text-caption font-mono text-foreground-muted whitespace-nowrap shrink-0">
          {formatMediaTime(time)} / {formatMediaTime(duration)}
        </span>
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 0}
          step={0.1}
          value={time}
          disabled={load !== "ready"}
          onChange={(e) => seek(side, Number(e.target.value))}
          className="flex-1"
        />
        <button
          onClick={() => toggleMute(side)}
          disabled={load !== "ready"}
          className="p-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover disabled:opacity-30 transition-colors shrink-0"
          title={muted ? "Unmute" : "Mute"}
        >
          {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ─── Toolbar ─────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-border-subtle bg-surface/30 flex-wrap">
        <button
          onClick={() => setSyncPlayback((v) => !v)}
          title="Synchronize playback"
          className={`px-2.5 py-1.5 rounded-md border text-caption transition-colors flex items-center gap-1.5 ${
            syncPlayback ? "border-primary/40 bg-primary/10 text-primary" : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground"
          }`}
        >
          {syncPlayback ? <Link2 size={13} /> : <Link2Off size={13} />}
          Sync Playback
        </button>
        <button
          onClick={() => setSyncSeek((v) => !v)}
          title="Synchronize seeking"
          className={`px-2.5 py-1.5 rounded-md border text-caption transition-colors flex items-center gap-1.5 ${
            syncSeek ? "border-primary/40 bg-primary/10 text-primary" : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground"
          }`}
        >
          {syncSeek ? <Link2 size={13} /> : <Link2Off size={13} />}
          Sync Seek
        </button>
        <button
          onClick={handleReset}
          title="Reset playback"
          className="px-2.5 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption flex items-center gap-1.5"
        >
          <RotateCcw size={13} />
          Reset
        </button>
      </div>

      {/* ─── Primary pane selector (N > 2) ───────────────────────────── */}
      {count > 2 && (
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border-subtle bg-surface/20">
          <span className="text-caption text-foreground-muted">Video A</span>
          <select
            value={primaryA}
            onChange={(e) => setPrimaryA(Number(e.target.value))}
            className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
          >
            {files.map((f, i) => (
              <option key={f.path} value={i}>{f.name}</option>
            ))}
          </select>
          <span className="text-caption text-foreground-muted">Video B</span>
          <select
            value={primaryB}
            onChange={(e) => setPrimaryB(Number(e.target.value))}
            className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
          >
            {files.map((f, i) => (
              <option key={f.path} value={i}>{f.name}</option>
            ))}
          </select>
        </div>
      )}

      {/* ─── Panes ───────────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
        <div className="grid grid-cols-2 gap-4 items-start">
          {renderPane("A", fileA, recommendedPath === fileA.path, videoARef, loadA, errorA, thumbA, durA, timeA, playingA, mutedA)}
          {renderPane("B", fileB, recommendedPath === fileB.path, videoBRef, loadB, errorB, thumbB, durB, timeB, playingB, mutedB)}
        </div>
      </div>
    </div>
  );
}
