import React, { useEffect, useRef } from "react";
import { sampleLiveAudioVisualizer } from "../services/audioEffects";

interface AmbientWaveCanvasProps {
  isPlaying: boolean;
  hidden?: boolean;
}

const FFT_BIN_COUNT = 64;
const BAR_COUNT = 32;
const WAVE_POINTS = 40;

// Smoothly cycle through curated aurora hues (emerald -> cyan -> indigo -> rose -> amber -> emerald)
const PALETTE_HUES = [156, 194, 256, 326, 34, 156];

function sampleBreathingHue(cyclePos: number): number {
  const segCount = PALETTE_HUES.length - 1;
  const wrapped = ((cyclePos % segCount) + segCount) % segCount;
  const idx = Math.floor(wrapped);
  const t = wrapped - idx;
  // Smoothstep easing for organic breathing color drift
  const ease = t * t * (3 - 2 * t);
  const a = PALETTE_HUES[idx];
  const b = PALETTE_HUES[idx + 1];
  let diff = b - a;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return (a + diff * ease + 360) % 360;
}

export const AmbientWaveCanvas: React.FC<AmbientWaveCanvasProps> = ({
  isPlaying,
  hidden = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  useEffect(() => {
    if (hidden) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const fftBins = new Uint8Array(FFT_BIN_COUNT);
    const smoothBars = new Float32Array(BAR_COUNT);
    let rafId = 0;
    let width = 0;
    let height = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    let hueCycle = 0;

    let smoothEnergy = 0.08;
    let smoothBass = 0.06;
    let smoothMid = 0.06;
    let smoothHigh = 0.04;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);
    window.addEventListener("resize", resize);

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;

      const activePlay = playingRef.current;
      elapsed += dt * (activePlay ? 1.0 : 0.28);

      // 1. Sample real FFT when Web Audio DSP is active, otherwise synthesize smooth musical breathing
      const live = activePlay
        ? sampleLiveAudioVisualizer(fftBins)
        : { active: false, energy: 0, bass: 0, mid: 0, high: 0 };

      let targetEnergy: number;
      let targetBass: number;
      let targetMid: number;
      let targetHigh: number;

      if (live.active && live.energy > 0.008) {
        targetEnergy = Math.min(1, live.energy * 1.18);
        targetBass = Math.min(1, live.bass * 1.22);
        targetMid = Math.min(1, live.mid * 1.15);
        targetHigh = Math.min(1, live.high * 1.15);

        for (let i = 0; i < BAR_COUNT; i++) {
          // Focus on musical frequency range (bins 1..44) with mirror symmetry feel
          const binIdx = Math.min(
            FFT_BIN_COUNT - 1,
            1 + Math.floor((i / BAR_COUNT) * 38)
          );
          const v = fftBins[binIdx] / 255;
          smoothBars[i] += (v - smoothBars[i]) * Math.min(1, dt * 11);
        }
      } else if (activePlay) {
        // Organic multi-harmonic breathing + rhythmic swell for Android native / direct / HLS playback
        const breathe = 0.5 + 0.5 * Math.sin(elapsed * 0.92);
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(elapsed * 2.45 + Math.sin(elapsed * 0.7)), 2.2);
        const shimmer = 0.5 + 0.5 * Math.sin(elapsed * 3.7 + 1.1);

        targetBass = 0.24 + pulse * 0.48 + breathe * 0.12;
        targetMid = 0.22 + breathe * 0.34 + shimmer * 0.16;
        targetHigh = 0.16 + shimmer * 0.3;
        targetEnergy = Math.min(0.92, targetBass * 0.5 + targetMid * 0.35 + targetHigh * 0.15);

        for (let i = 0; i < BAR_COUNT; i++) {
          const norm = i / (BAR_COUNT - 1);
          const centerBell = Math.sin(norm * Math.PI);
          const wave =
            0.5 +
            0.5 *
              Math.sin(
                elapsed * (1.7 + (i % 5) * 0.28) +
                  norm * 7.5 +
                  Math.cos(elapsed * 0.9 + norm * 3.2)
              );
          const v = (0.14 + wave * 0.44 + pulse * 0.26) * (0.42 + 0.58 * centerBell);
          smoothBars[i] += (v - smoothBars[i]) * Math.min(1, dt * 7);
        }
      } else {
        // Calm idle breathing when paused
        const calm = 0.5 + 0.5 * Math.sin(elapsed * 1.1);
        targetEnergy = 0.06 + calm * 0.05;
        targetBass = 0.05 + calm * 0.04;
        targetMid = 0.05 + calm * 0.04;
        targetHigh = 0.04;

        for (let i = 0; i < BAR_COUNT; i++) {
          const norm = i / (BAR_COUNT - 1);
          const v = (0.04 + 0.04 * Math.sin(elapsed * 1.2 + norm * Math.PI)) * Math.sin(norm * Math.PI);
          smoothBars[i] += (v - smoothBars[i]) * Math.min(1, dt * 4);
        }
      }

      const lerpRate = Math.min(1, dt * (activePlay ? 8.5 : 3.5));
      smoothEnergy += (targetEnergy - smoothEnergy) * lerpRate;
      smoothBass += (targetBass - smoothBass) * lerpRate;
      smoothMid += (targetMid - smoothMid) * lerpRate;
      smoothHigh += (targetHigh - smoothHigh) * lerpRate;

      // Advance breathing color cycle faster during energetic passages
      hueCycle += dt * (0.11 + smoothEnergy * 0.24);
      const baseHue = sampleBreathingHue(hueCycle);
      // Amplitude-reactive hue shift: surges warmer/luminous on loud bass & energy peaks
      const reactiveHue = (baseHue + smoothBass * 48 + smoothEnergy * 24) % 360;
      const secondaryHue = (reactiveHue + 46 + smoothMid * 26) % 360;
      const accentHue = (reactiveHue - 38 + 360) % 360;
      const sat = Math.round(74 + smoothEnergy * 22);
      const light = Math.round(54 + smoothEnergy * 14);

      ctx.clearRect(0, 0, width, height);

      // 2. Dual Full-Screen Ambient Breathing Aurora Glows
      const cx1 = width * (0.28 + 0.08 * Math.sin(elapsed * 0.34));
      const cy1 = height * (0.36 + 0.06 * Math.cos(elapsed * 0.29));
      const r1 = Math.max(width, height) * (0.46 + smoothBass * 0.22);
      const g1 = ctx.createRadialGradient(cx1, cy1, 0, cx1, cy1, r1);
      g1.addColorStop(0, `hsla(${reactiveHue}, ${sat}%, ${light}%, ${(0.14 + smoothEnergy * 0.16).toFixed(3)})`);
      g1.addColorStop(0.55, `hsla(${secondaryHue}, ${sat}%, ${light - 6}%, ${(0.05 + smoothEnergy * 0.07).toFixed(3)})`);
      g1.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      const cx2 = width * (0.74 + 0.07 * Math.cos(elapsed * 0.31));
      const cy2 = height * (0.68 + 0.06 * Math.sin(elapsed * 0.27));
      const r2 = Math.max(width, height) * (0.44 + smoothMid * 0.2);
      const g2 = ctx.createRadialGradient(cx2, cy2, 0, cx2, cy2, r2);
      g2.addColorStop(0, `hsla(${accentHue}, ${sat}%, ${light}%, ${(0.12 + smoothMid * 0.14).toFixed(3)})`);
      g2.addColorStop(0.6, `hsla(${reactiveHue}, ${sat}%, ${light - 8}%, ${(0.04 + smoothEnergy * 0.06).toFixed(3)})`);
      g2.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, width, height);

      // 3. Soft Translucent Full-Width Reflected Spectrum Pillars (subtle ambient mist behind content)
      const pillarBaseY = height * 0.8;
      const pillarStep = width / BAR_COUNT;
      const pillarMaxH = height * (0.26 + smoothEnergy * 0.16);
      for (let i = 0; i < BAR_COUNT; i++) {
        // Mirror from center outwards for a balanced panoramic stage feel
        const distFromCenter = Math.abs(i - (BAR_COUNT - 1) / 2) / ((BAR_COUNT - 1) / 2);
        const mirroredIdx = Math.min(BAR_COUNT - 1, Math.floor(distFromCenter * (BAR_COUNT * 0.85)));
        const val = smoothBars[mirroredIdx];
        const barH = Math.max(8, val * pillarMaxH);
        const bx = i * pillarStep + pillarStep * 0.18;
        const bw = Math.max(3, pillarStep * 0.64);
        const barHue = (reactiveHue + (i / BAR_COUNT) * 65 - 32 + 360) % 360;
        const barAlpha = (0.04 + val * 0.16).toFixed(3);

        const bg = ctx.createLinearGradient(0, pillarBaseY - barH, 0, pillarBaseY + barH * 0.35);
        bg.addColorStop(0, `hsla(${barHue}, ${sat}%, ${light + 8}%, 0)`);
        bg.addColorStop(0.35, `hsla(${barHue}, ${sat}%, ${light + 4}%, ${barAlpha})`);
        bg.addColorStop(0.75, `hsla(${barHue}, ${sat}%, ${light}%, ${(Number(barAlpha) * 0.65).toFixed(3)})`);
        bg.addColorStop(1, `hsla(${barHue}, ${sat}%, ${light}%, 0)`);
        ctx.fillStyle = bg;
        ctx.fillRect(bx, pillarBaseY - barH, bw, barH * 1.35);
      }

      // 4. Four Overlapping Full-Screen Fluid Breathing & Amplitude-Reactive Wave Ribbons
      const ribbons = [
        {
          yRatio: 0.56,
          ampScale: 0.115,
          freq: 2.1,
          speed: 1.05,
          phaseOffset: 0,
          hueShift: -24,
          fillAlpha: 0.13,
          strokeAlpha: 0.42,
          lineWidth: 1.6,
          bandWeight: smoothMid,
        },
        {
          yRatio: 0.62,
          ampScale: 0.145,
          freq: 1.65,
          speed: -0.88,
          phaseOffset: 1.8,
          hueShift: 0,
          fillAlpha: 0.18,
          strokeAlpha: 0.68,
          lineWidth: 2.2,
          bandWeight: smoothBass,
        },
        {
          yRatio: 0.68,
          ampScale: 0.12,
          freq: 2.65,
          speed: 1.32,
          phaseOffset: 3.4,
          hueShift: 38,
          fillAlpha: 0.15,
          strokeAlpha: 0.52,
          lineWidth: 1.8,
          bandWeight: smoothEnergy,
        },
        {
          yRatio: 0.74,
          ampScale: 0.085,
          freq: 3.4,
          speed: -1.55,
          phaseOffset: 5.1,
          hueShift: 72,
          fillAlpha: 0.11,
          strokeAlpha: 0.36,
          lineWidth: 1.4,
          bandWeight: smoothHigh,
        },
      ];

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      for (let r = 0; r < ribbons.length; r++) {
        const rb = ribbons[r];
        const baseY = height * rb.yRatio;
        const maxAmp = height * rb.ampScale * (0.28 + rb.bandWeight * 0.95 + smoothEnergy * 0.35);
        const h1 = (reactiveHue + rb.hueShift + 360) % 360;
        const h2 = (secondaryHue + rb.hueShift + 360) % 360;

        const ptsX: number[] = [];
        const ptsY: number[] = [];
        for (let p = 0; p <= WAVE_POINTS; p++) {
          const u = p / WAVE_POINTS;
          const x = -20 + u * (width + 40);
          // Smooth bell taper near screen edges + lively center motion
          const edgeEnv = 0.35 + 0.65 * Math.sin(u * Math.PI);
          const barSample =
            smoothBars[Math.min(BAR_COUNT - 1, Math.floor(Math.abs(u - 0.5) * 2 * (BAR_COUNT - 1)))];

          const yOff =
            Math.sin(u * Math.PI * 2 * rb.freq + elapsed * rb.speed + rb.phaseOffset) *
              maxAmp *
              0.62 +
            Math.sin(u * Math.PI * 2 * (rb.freq * 1.9) - elapsed * rb.speed * 1.45 + r) *
              maxAmp *
              0.26 +
            (barSample - 0.18) * maxAmp * 0.65;

          ptsX.push(x);
          ptsY.push(baseY + yOff * edgeEnv);
        }

        // Build smooth quadratic spline path
        ctx.beginPath();
        ctx.moveTo(ptsX[0], ptsY[0]);
        for (let p = 1; p < ptsX.length - 1; p++) {
          const midX = (ptsX[p] + ptsX[p + 1]) * 0.5;
          const midY = (ptsY[p] + ptsY[p + 1]) * 0.5;
          ctx.quadraticCurveTo(ptsX[p], ptsY[p], midX, midY);
        }
        const lastIdx = ptsX.length - 1;
        ctx.lineTo(ptsX[lastIdx], ptsY[lastIdx]);

        // Glowing luminous crest stroke
        const strokeGrad = ctx.createLinearGradient(0, 0, width, 0);
        strokeGrad.addColorStop(0, `hsla(${h1}, ${sat}%, ${light + 10}%, ${(rb.strokeAlpha * 0.35).toFixed(3)})`);
        strokeGrad.addColorStop(0.28, `hsla(${h1}, ${sat}%, ${light + 14}%, ${(rb.strokeAlpha * (0.65 + smoothEnergy * 0.55)).toFixed(3)})`);
        strokeGrad.addColorStop(0.55, `hsla(${h2}, ${sat}%, ${light + 16}%, ${(rb.strokeAlpha * (0.72 + smoothBass * 0.5)).toFixed(3)})`);
        strokeGrad.addColorStop(0.82, `hsla(${h1}, ${sat}%, ${light + 12}%, ${(rb.strokeAlpha * (0.6 + smoothEnergy * 0.5)).toFixed(3)})`);
        strokeGrad.addColorStop(1, `hsla(${h2}, ${sat}%, ${light + 10}%, ${(rb.strokeAlpha * 0.3).toFixed(3)})`);

        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = rb.lineWidth + smoothBass * 1.1;
        ctx.shadowColor = `hsla(${h1}, 95%, 64%, ${(0.35 + smoothBass * 0.45).toFixed(3)})`;
        ctx.shadowBlur = 10 + smoothBass * 18;
        ctx.stroke();

        // Soft translucent aurora ribbon fill fading downward
        ctx.shadowBlur = 0;
        ctx.lineTo(width + 20, height + 20);
        ctx.lineTo(-20, height + 20);
        ctx.closePath();

        const fillGrad = ctx.createLinearGradient(0, baseY - maxAmp, 0, height);
        const topAlpha = Math.min(0.36, rb.fillAlpha * (0.68 + smoothEnergy * 0.95));
        fillGrad.addColorStop(0, `hsla(${h1}, ${sat}%, ${light}%, ${topAlpha.toFixed(3)})`);
        fillGrad.addColorStop(0.45, `hsla(${h2}, ${sat}%, ${light - 6}%, ${(topAlpha * 0.42).toFixed(3)})`);
        fillGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = fillGrad;
        ctx.fill();
      }

      ctx.restore();

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [hidden]);

  if (hidden) return null;

  return (
    <canvas
      ref={canvasRef}
      className="ambient-wave-canvas"
      aria-hidden="true"
    />
  );
};
