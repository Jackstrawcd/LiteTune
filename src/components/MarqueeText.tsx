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
      const check = () => {
        const wrap = wrapRef.current;
        const measure = measureRef.current;
        if (!wrap || !measure) return;
        const isOverflowing = measure.scrollWidth > wrap.clientWidth + 4;
        setOverflow(isOverflowing);
        if (isOverflowing) {
          setDurationSec(Math.max(8, Math.min(26, measure.scrollWidth / 34)));
        }
      };

      check();
      const ro =
        typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : null;
      if (ro && wrapRef.current) {
        ro.observe(wrapRef.current);
      }
      window.addEventListener("resize", check);
      return () => {
        ro?.disconnect();
        window.removeEventListener("resize", check);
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
