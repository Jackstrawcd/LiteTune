import React, { useEffect, useState } from "react";
import { Disc3, Music2 } from "lucide-react";
import { getCachedImageUrl, normalizeRemoteImageUrl } from "../services/tauriApi";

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
    const directUrl = normalizeRemoteImageUrl(src);
    const cachedUrl = getCachedImageUrl(src);
    // stage: 0 = cached proxy URL, 1 = direct remote fallback, 2 = placeholder
    const [stage, setStage] = useState<0 | 1 | 2>(0);

    useEffect(() => {
      setStage(0);
    }, [cachedUrl, directUrl]);

    const effectiveSrc =
      stage === 0 ? cachedUrl : stage === 1 && directUrl !== cachedUrl ? directUrl : null;

    if (!effectiveSrc || stage === 2) {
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
        src={effectiveSrc}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        className={className}
        style={style}
        onError={() => {
          if (stage === 0 && directUrl && directUrl !== cachedUrl) {
            setStage(1);
          } else {
            setStage(2);
          }
        }}
      />
    );
  }
);
