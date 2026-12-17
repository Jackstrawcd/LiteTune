import type React from "react";

const IGNORED_SELECTOR = [
  "input",
  "textarea",
  "select",
  ".range-slider",
  ".tag-strip",
  ".source-tabs",
  ".mine-subnav-bar",
  ".full-action-row",
  ".search-history-chips",
  ".library-filter-pills",
  "[data-no-gesture='true']",
].join(",");

/**
 * Returns true if the touch started inside a slider, form input, or horizontally scrollable strip
 * so swipe gestures never clash with native scrolling or seek bars.
 */
export function isGestureIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(IGNORED_SELECTOR));
}

export interface SwipeTracker {
  x: number;
  y: number;
  t: number;
  ignored: boolean;
}

export function createSwipeStart(e: React.TouchEvent): SwipeTracker | null {
  if (e.touches.length !== 1) return null;
  const touch = e.touches[0];
  return {
    x: touch.clientX,
    y: touch.clientY,
    t: Date.now(),
    ignored: isGestureIgnoredTarget(e.target),
  };
}

export function detectSwipeEnd(
  start: SwipeTracker | null,
  e: React.TouchEvent,
  opts?: { minDx?: number; minDy?: number; maxMs?: number }
): "left" | "right" | "up" | "down" | null {
  if (!start || start.ignored || e.changedTouches.length !== 1) return null;
  const elapsed = Date.now() - start.t;
  if (elapsed > (opts?.maxMs ?? 650)) return null;

  const touch = e.changedTouches[0];
  const dx = touch.clientX - start.x;
  const dy = touch.clientY - start.y;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const minDx = opts?.minDx ?? 64;
  const minDy = opts?.minDy ?? 56;

  if (absX >= minDx && absX > absY * 1.55) {
    return dx > 0 ? "right" : "left";
  }
  if (absY >= minDy && absY > absX * 1.45) {
    return dy > 0 ? "down" : "up";
  }
  return null;
}
