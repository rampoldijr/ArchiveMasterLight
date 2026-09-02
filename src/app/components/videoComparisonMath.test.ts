import { describe, it, expect } from "vitest";
import {
  formatMediaTime, normalizeDuration, clampMediaTime, syncTargetTime,
  isVideoFile, isChromiumRenderableVideo, mediaSourceUrl,
} from "./videoComparisonMath";

describe("videoComparisonMath — formatMediaTime", () => {
  it("formats zero and small values", () => {
    expect(formatMediaTime(0)).toBe("00:00");
    expect(formatMediaTime(5)).toBe("00:05");
    expect(formatMediaTime(59)).toBe("00:59");
    expect(formatMediaTime(60)).toBe("01:00");
    expect(formatMediaTime(65)).toBe("01:05");
  });

  it("formats hour+ values as H:MM:SS", () => {
    expect(formatMediaTime(3599)).toBe("59:59");
    expect(formatMediaTime(3600)).toBe("01:00:00");
    expect(formatMediaTime(3661)).toBe("01:01:01");
  });

  it("handles invalid values safely", () => {
    expect(formatMediaTime(-5)).toBe("00:00");
    expect(formatMediaTime(NaN)).toBe("00:00");
    expect(formatMediaTime(Infinity)).toBe("00:00");
    expect(formatMediaTime(undefined)).toBe("00:00");
    expect(formatMediaTime(null)).toBe("00:00");
  });
});

describe("videoComparisonMath — normalizeDuration", () => {
  it("keeps valid durations", () => {
    expect(normalizeDuration(10)).toBe(10);
    expect(normalizeDuration(0.5)).toBe(0.5);
  });

  it("coerces invalid durations to 0", () => {
    expect(normalizeDuration(0)).toBe(0);
    expect(normalizeDuration(-5)).toBe(0);
    expect(normalizeDuration(NaN)).toBe(0);
    expect(normalizeDuration(Infinity)).toBe(0);
    expect(normalizeDuration(undefined)).toBe(0);
    expect(normalizeDuration(null)).toBe(0);
  });
});

describe("videoComparisonMath — clampMediaTime", () => {
  it("keeps in-range times", () => {
    expect(clampMediaTime(5, 10)).toBe(5);
  });

  it("clamps above duration", () => {
    expect(clampMediaTime(15, 10)).toBe(10);
    expect(clampMediaTime(Infinity, 10)).toBe(0); // Infinity is invalid → sanitized to 0
  });

  it("clamps below zero", () => {
    expect(clampMediaTime(-3, 10)).toBe(0);
  });

  it("handles invalid time and duration", () => {
    expect(clampMediaTime(NaN, 10)).toBe(0);
    expect(clampMediaTime(5, 0)).toBe(0);
    expect(clampMediaTime(5, NaN)).toBe(0);
    expect(clampMediaTime(5, -10)).toBe(0);
  });
});

describe("videoComparisonMath — syncTargetTime (different durations)", () => {
  it("maps same-duration seek directly", () => {
    expect(syncTargetTime(30, 60)).toBe(30);
  });

  it("clamps when target is shorter", () => {
    expect(syncTargetTime(110, 90)).toBe(90);
    expect(syncTargetTime(120, 90)).toBe(90);
  });

  it("maps when target is longer and source within range", () => {
    expect(syncTargetTime(30, 90)).toBe(30);
    expect(syncTargetTime(90, 120)).toBe(90);
  });

  it("handles zero/invalid durations", () => {
    expect(syncTargetTime(10, 0)).toBe(0);
    expect(syncTargetTime(NaN, 90)).toBe(0);
    expect(syncTargetTime(10, Infinity)).toBe(0); // Infinity duration is invalid → 0
  });
});

describe("videoComparisonMath — format detection", () => {
  it("accepts Chromium-renderable containers", () => {
    for (const ext of [".mp4", ".webm", ".ogg", ".ogv", ".MP4", ".WEBM"]) {
      expect(isChromiumRenderableVideo(ext)).toBe(true);
    }
  });

  it("rejects non-renderable containers", () => {
    for (const ext of [".mov", ".avi", ".mkv", ".wmv", ".m4v"]) {
      expect(isChromiumRenderableVideo(ext)).toBe(false);
    }
  });

  it("rejects empty/undefined extensions", () => {
    expect(isChromiumRenderableVideo("")).toBe(false);
    expect(isChromiumRenderableVideo(null)).toBe(false);
    expect(isChromiumRenderableVideo(undefined)).toBe(false);
  });

  it("recognizes the video file set (including non-renderable)", () => {
    for (const ext of [".mp4", ".webm", ".ogg", ".ogv", ".mov", ".avi", ".mkv", ".wmv", ".m4v"]) {
      expect(isVideoFile(ext)).toBe(true);
    }
    expect(isVideoFile(".txt")).toBe(false);
    expect(isVideoFile(".png")).toBe(false);
  });
});

describe("videoComparisonMath — mediaSourceUrl", () => {
  it("builds a media:// URL with encoding", () => {
    expect(mediaSourceUrl("a b.mp4")).toBe("media://a%20b.mp4");
  });

  it("starts with the media scheme", () => {
    expect(mediaSourceUrl("C:\\videos\\clip.mp4").startsWith("media://")).toBe(true);
  });
});
