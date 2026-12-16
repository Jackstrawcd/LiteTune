export type ThemeId = "emerald" | "midnight" | "rose" | "amber" | "violet" | "light";

export interface ThemeSpec {
  id: ThemeId;
  name: string;
  desc: string;
  isLight: boolean;
  bgHex: string;
  surfaceHex: string;
  accentHex: string;
}

export const THEMES: ThemeSpec[] = [
  {
    id: "emerald",
    name: "暗夜青柠",
    desc: "默认 · 深邃耐看",
    isLight: false,
    bgHex: "#0c0d10",
    surfaceHex: "#14161c",
    accentHex: "#3ddc97",
  },
  {
    id: "midnight",
    name: "深海星蓝",
    desc: "夜间车机冷色调",
    isLight: false,
    bgHex: "#08101c",
    surfaceHex: "#101b2d",
    accentHex: "#38bdf8",
  },
  {
    id: "rose",
    name: "绯红黑胶",
    desc: "经典唱片酒红质感",
    isLight: false,
    bgHex: "#120c0f",
    surfaceHex: "#1c1318",
    accentHex: "#fb5874",
  },
  {
    id: "amber",
    name: "落日琥珀",
    desc: "暖金护眼氛围",
    isLight: false,
    bgHex: "#120f0b",
    surfaceHex: "#1c1712",
    accentHex: "#f59e0b",
  },
  {
    id: "violet",
    name: "赛博紫雾",
    desc: "灵动暗紫微光",
    isLight: false,
    bgHex: "#0e0c16",
    surfaceHex: "#171426",
    accentHex: "#a78bfa",
  },
  {
    id: "light",
    name: "清爽晨白",
    desc: "浅色 · 白天强光清晰",
    isLight: true,
    bgHex: "#f5f7fa",
    surfaceHex: "#ffffff",
    accentHex: "#10b981",
  },
];

export function isValidThemeId(v: string | null | undefined): v is ThemeId {
  return THEMES.some((t) => t.id === v);
}

export function getThemeSpec(id: ThemeId): ThemeSpec {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}
