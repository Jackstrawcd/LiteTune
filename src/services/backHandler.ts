import { useEffect, useRef } from "react";

interface BackEntry {
  id: number;
  priority: number;
  handler: () => boolean | void;
}

const registry: BackEntry[] = [];
let nextId = 1;

declare global {
  interface Window {
    __litetuneHandleBack?: () => boolean;
  }
}

export function dispatchBackGesture(): boolean {
  if (registry.length === 0) return false;
  // Sort descending by priority, then LIFO (newest id first)
  const ordered = [...registry].sort((a, b) =>
    b.priority !== a.priority ? b.priority - a.priority : b.id - a.id
  );
  for (const entry of ordered) {
    try {
      const result = entry.handler();
      if (result !== false) {
        return true;
      }
    } catch {
      // ignore handler errors and try next
    }
  }
  return false;
}

if (typeof window !== "undefined") {
  window.__litetuneHandleBack = () => dispatchBackGesture();
}

/**
 * Registers an Android system Back gesture / key interceptor while `enabled` is true.
 * Higher `priority` runs first (e.g. ActionSheet=100, Modal=90, Queue=80, Driving=70, FullPlayer=60, Detail=50, Root=10).
 */
export function useBackHandler(
  enabled: boolean,
  handler: () => boolean | void,
  priority: number
): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const entry: BackEntry = {
      id: nextId++,
      priority,
      handler: () => handlerRef.current(),
    };
    registry.push(entry);
    return () => {
      const idx = registry.indexOf(entry);
      if (idx >= 0) {
        registry.splice(idx, 1);
      }
    };
  }, [enabled, priority]);
}
