import React, { useEffect, useState } from "react";
import { Disc3, Music2 } from "lucide-react";
import { normalizeRemoteImageUrl } from "../services/tauriApi";

interface CoverImageProps {
  src?: string | null;
  alt?: string;
  variant?: "track" | "card" | "disc";
  iconSize?: number;
  className?: string;
  style?: React.CSSProperties;
}

export const CoverImage: React.FC<CoverImageProps> = React.memo(
  ({ src, variant = "track", iconSize, className = "", style }) => {
    const normalized = normalizeRemoteImageUrl(src);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      setFailed(false);
    }, [normalized]);

    if (!normalized || failed) {
      const sz = iconSize ?? (variant === "disc" ? 56 : variant === "card" ? 28 : 16);
      return (
        <div
          className={`cover-placeholder cover-placeholder-${variant} ${className}`}
          style={style}
          aria-hidden="true"
        >
          {variant === "track" ? <Music2 size={sz} /> : <Disc3 size={sz} />}
        </div>
      );
    }

    return (
      <img
        src={normalized}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        className={className}
        style={style}
        onError={() => setFailed(true)}
      />
    );
  }
);
