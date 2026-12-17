import React, { useEffect, useRef, useState } from "react";

interface MarqueeTextProps {
  text: string;
  className?: string;
}

export const MarqueeText: React.FC<MarqueeTextProps> = React.memo(
  ({ text, className = "" }) => {
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const measureRef = useRef<HTMLSpanElement | null>(null);
    const [overflow, setOverflow] = useState(false);
    const [durationSec, setDurationSec] = useState(10);

    useEffect(() => {
      let rafId: number | null = null;

      const check = () => {
        const wrap = wrapRef.current;
        const measure = measureRef.current;
        if (!wrap || !measure) return;
        const wrapWidth = wrap.clientWidth;
        const textWidth = measure.scrollWidth;
        if (wrapWidth <= 0) return;

        // Hysteresis deadband prevents layout-feedback oscillation near the overflow threshold
        setOverflow((prev) => {
          const next = prev
            ? textWidth > wrapWidth - 2
            : textWidth > wrapWidth + 6;
          if (next) {
            setDurationSec(Math.max(8, Math.min(26, textWidth / 34)));
          }
          return next;
        });
      };

      const scheduleCheck = () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          check();
        });
      };

      check();
      const ro =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(scheduleCheck)
          : null;
      if (ro && wrapRef.current) {
        ro.observe(wrapRef.current);
      }
      window.addEventListener("resize", scheduleCheck);
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        ro?.disconnect();
        window.removeEventListener("resize", scheduleCheck);
      };
    }, [text]);

    return (
      <div
        ref={wrapRef}
        className={`marquee-wrap ${overflow ? "is-scrolling" : ""} ${className}`}
        title={text}
      >
        <span ref={measureRef} className="marquee-measure" aria-hidden="true">
          {text}
        </span>
        {overflow ? (
          <div
            className="marquee-track"
            style={{ "--marquee-dur": `${durationSec}s` } as React.CSSProperties}
          >
            <span className="marquee-item">{text}</span>
            <span className="marquee-item" aria-hidden="true">
              {text}
            </span>
          </div>
        ) : (
          <span className="marquee-static">{text}</span>
        )}
      </div>
    );
  }
);
