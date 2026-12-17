import CryptoJS from "crypto-js";
import { isBlockedDefaultPlugin } from "../plugins/builtins";
import { isAudiobookTrack, resolveAudiobookMediaSource } from "./audiobookService";
import { api, buildRemoteProxyUrl, fetchTrackLyrics, getTrackStreamUrl, parseLrc } from "./tauriApi";
import type {
  LyricLine,
  MediaSourceResult,
  PluginCapabilities,
  PluginRecord,
  PluginSubscription,
  ServerInfo,
  SheetItem,
  SheetTag,
  TopListGroup,
  TopListItem,
  Track,
} from "../types/music";

// ---- Minimal Node/Browser shims for MusicFree JS Plugins ----

const bufferShim = {
  from(input: string | Uint8Array | number[], encoding = "utf8") {
    let bytes: Uint8Array;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (Array.isArray(input)) {
      bytes = new Uint8Array(input);
    } else if (encoding === "base64") {
      const bin = atob(input);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (encoding === "hex") {
      const clean = input.replace(/\s+/g, "");
      bytes = new Uint8Array(clean.length / 2);
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
      }
    } else {
      bytes = new TextEncoder().encode(String(input));
    }

    return {
      length: bytes.length,
      toString(enc = "utf8") {
        if (enc === "base64") {
          let bin = "";
          bytes.forEach((b) => (bin += String.fromCharCode(b)));
          return btoa(bin);
        }
        if (enc === "hex") {
          return Array.from(bytes)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        }
        return new TextDecoder().decode(bytes);
      },
    };
  },
};

const heShim = {
  decode(str: string): string {
    if (!str) return "";
    const el = document.createElement("textarea");
    el.innerHTML = String(str);
    return el.value;
  },
  encode(str: string): string {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  },
};

const qsShim = {
  stringify(obj: Record<string, unknown> = {}): string {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) {
        v.forEach((item) => params.append(k, String(item)));
      } else {
        params.append(k, String(v));
      }
    }
    return params.toString();
  },
  parse(str: string): Record<string, string> {
    const out: Record<string, string> = {};
    const sp = new URLSearchParams(str.startsWith("?") ? str.slice(1) : str);
    sp.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  },
};

function createDayjs(input?: string | number | Date) {
  const d = input ? new Date(input) : new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    valueOf: () => d.getTime(),
    unix: () => Math.floor(d.getTime() / 1000),
    format(tpl = "YYYY-MM-DD HH:mm:ss") {
      return tpl
        .replace("YYYY", String(d.getFullYear()))
        .replace("MM", pad(d.getMonth() + 1))
        .replace("DD", pad(d.getDate()))
        .replace("HH", pad(d.getHours()))
        .replace("mm", pad(d.getMinutes()))
        .replace("ss", pad(d.getSeconds()));
    },
  };
}

// Native-DOM lightweight Cheerio shim (full iterator, lowercase tagName/name, attribs & $(cheerioObj) support)
const CHEERIO_RAW_EL = Symbol("cheerio_raw_el");
const CHEERIO_NODES = Symbol("cheerio_nodes");

function createCheerioShim() {
  const nodeProxyCache = new WeakMap<Element, Element>();

  function asCheerioNode(el: Element): Element {
    const cached = nodeProxyCache.get(el);
    if (cached) return cached;
    const proxy = new Proxy(el, {
      get(target, prop) {
        if (prop === CHEERIO_RAW_EL) return target;
        if (prop === "tagName" || prop === "name") {
          return target.tagName.toLowerCase();
        }
        if (prop === "attribs") {
          const map: Record<string, string> = {};
          for (let i = 0; i < target.attributes.length; i++) {
            const attr = target.attributes[i];
            map[attr.name] = attr.value;
          }
          return map;
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    nodeProxyCache.set(el, proxy);
    return proxy;
  }

  function unwrapElement(input: unknown): Element | null {
    if (!input || typeof input !== "object") return null;
    const raw = (input as Record<symbol, unknown>)[CHEERIO_RAW_EL];
    if (raw instanceof Element) return raw;
    if (input instanceof Element) return input;
    return null;
  }

  function wrap(nodes: Element[]) {
    const wrappedNodes = nodes.map((n) => asCheerioNode(n));
    const apiObj: Record<PropertyKey, unknown> = {
      [CHEERIO_NODES]: nodes,
      length: nodes.length,
      [Symbol.iterator]: function* () {
        for (const n of wrappedNodes) {
          yield n;
        }
      },
      get(idx?: number) {
        return idx === undefined ? wrappedNodes : wrappedNodes[idx];
      },
      toArray() {
        return wrappedNodes;
      },
      eq(idx: number) {
        const target = idx < 0 ? nodes[nodes.length + idx] : nodes[idx];
        return wrap(target ? [target] : []);
      },
      first() {
        return wrap(nodes[0] ? [nodes[0]] : []);
      },
      last() {
        return wrap(nodes.length ? [nodes[nodes.length - 1]] : []);
      },
      find(selector: string) {
        const found: Element[] = [];
        for (const n of nodes) {
          n.querySelectorAll(selector).forEach((el) => found.push(el));
        }
        return wrap(found);
      },
      children(selector?: string) {
        const found: Element[] = [];
        for (const n of nodes) {
          Array.from(n.children).forEach((c) => {
            if (!selector || c.matches(selector)) found.push(c);
          });
        }
        return wrap(found);
      },
      parent() {
        const found = nodes.map((n) => n.parentElement).filter(Boolean) as Element[];
        return wrap(found);
      },
      next() {
        const found = nodes.map((n) => n.nextElementSibling).filter(Boolean) as Element[];
        return wrap(found);
      },
      prev() {
        const found = nodes.map((n) => n.previousElementSibling).filter(Boolean) as Element[];
        return wrap(found);
      },
      text() {
        return nodes.map((n) => n.textContent || "").join("");
      },
      html() {
        return nodes[0]?.innerHTML ?? null;
      },
      attr(name: string) {
        return nodes[0]?.getAttribute(name) ?? undefined;
      },
      prop(name: string) {
        const el = nodes[0] as unknown as Record<string, unknown> | undefined;
        if (!el) return undefined;
        if (name === "tagName") return nodes[0].tagName.toLowerCase();
        return el[name];
      },
      val() {
        const el = nodes[0] as HTMLInputElement | undefined;
        return el?.value ?? "";
      },
      data(name?: string) {
        const el = nodes[0] as HTMLElement | undefined;
        if (!el) return undefined;
        return name ? el.dataset?.[name] : { ...el.dataset };
      },
      hasClass(cls: string) {
        return nodes[0]?.classList?.contains(cls) ?? false;
      },
      slice(start?: number, end?: number) {
        return wrap(nodes.slice(start, end));
      },
      filter(selectorOrFn: string | ((idx: number, el: Element) => boolean)) {
        if (typeof selectorOrFn === "string") {
          return wrap(nodes.filter((n) => n.matches(selectorOrFn)));
        }
        return wrap(nodes.filter((n, i) => selectorOrFn(i, asCheerioNode(n))));
      },
      closest(selector: string) {
        const found = nodes.map((n) => n.closest(selector)).filter(Boolean) as Element[];
        return wrap(found);
      },
      each(cb: (index: number, el: Element) => void) {
        wrappedNodes.forEach((n, i) => cb(i, n));
        return apiObj;
      },
      map(cb: (index: number, el: Element) => unknown) {
        const mapped = wrappedNodes.map((n, i) => cb(i, n));
        return {
          get: () => mapped,
          toArray: () => mapped,
          [Symbol.iterator]: function* () {
            for (const m of mapped) yield m;
          },
        };
      },
    };
    wrappedNodes.forEach((n, i) => {
      apiObj[i] = n;
    });
    return apiObj;
  }

  return {
    load(html: string) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(String(html || ""), "text/html");
      const $ = (selector: unknown, context?: unknown) => {
        if (typeof selector === "string") {
          const ctxEl = unwrapElement(context);
          const root: ParentNode = ctxEl || doc;
          return wrap(Array.from(root.querySelectorAll(selector)));
        }
        if (selector && typeof selector === "object") {
          const existing = (selector as Record<symbol, unknown>)[CHEERIO_NODES];
          if (Array.isArray(existing)) {
            return wrap(existing as Element[]);
          }
          const singleEl = unwrapElement(selector);
          if (singleEl) return wrap([singleEl]);
          if (Array.isArray(selector)) {
            const els = selector
              .map((it) => unwrapElement(it))
              .filter(Boolean) as Element[];
            return wrap(els);
          }
        }
        return wrap([]);
      };
      return Object.assign($, {
        root: () => wrap([doc.documentElement]),
        text: () => doc.body?.textContent || "",
        html: () => doc.documentElement?.outerHTML || "",
      });
    },
  };
}

// Rust-backed CORS-free axios shim
interface AxiosConfig {
  url?: string;
  baseURL?: string;
  method?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  data?: unknown;
  responseType?: "text" | "json" | "arraybuffer";
  timeout?: number;
}

function createAxiosInstance(defaults: AxiosConfig = {}) {
  async function request(configOrUrl: string | AxiosConfig, maybeConfig?: AxiosConfig) {
    const cfg: AxiosConfig =
      typeof configOrUrl === "string"
        ? { ...defaults, ...maybeConfig, url: configOrUrl }
        : { ...defaults, ...configOrUrl };

    let fullUrl = cfg.url || "";
    if (cfg.baseURL && !/^https?:\/\//i.test(fullUrl)) {
      fullUrl = `${cfg.baseURL.replace(/\/+$/, "")}/${fullUrl.replace(/^\/+/, "")}`;
    }

    const headers: Record<string, string> = {
      ...(defaults.headers || {}),
      ...(cfg.headers || {}),
    };

    const params: Record<string, string> = {};
    if (cfg.params) {
      for (const [k, v] of Object.entries(cfg.params)) {
        if (v !== undefined && v !== null) {
          params[k] = String(v);
        }
      }
    }

    let body: string | undefined;
    if (cfg.data !== undefined && cfg.data !== null) {
      if (typeof cfg.data === "string") {
        body = cfg.data;
      } else if (cfg.data instanceof URLSearchParams) {
        body = cfg.data.toString();
        if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
          headers["Content-Type"] = "application/x-www-form-urlencoded";
        }
      } else {
        body = JSON.stringify(cfg.data);
        if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
          headers["Content-Type"] = "application/json";
        }
      }
    }

    const res = await api.httpRequest({
      url: fullUrl,
      method: (cfg.method || "GET").toUpperCase(),
      headers,
      params: Object.keys(params).length > 0 ? params : undefined,
      body,
      responseType: cfg.responseType === "arraybuffer" ? "base64" : "text",
      timeoutMs: cfg.timeout,
    });

    let parsedData: unknown = res.data;
    if (cfg.responseType !== "text" && cfg.responseType !== "arraybuffer") {
      const trimmed = res.data.trim();
      if (
        (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]"))
      ) {
        try {
          parsedData = JSON.parse(trimmed);
        } catch {
          parsedData = res.data;
        }
      }
    }

    return {
      data: parsedData,
      status: res.status,
      headers: res.headers,
      config: cfg,
    };
  }

  const normalizedDefaults = {
    ...defaults,
    headers: {
      common: {},
      ...(defaults.headers || {}),
    },
  };

  const instance = Object.assign(request, {
    __esModule: true,
    defaults: normalizedDefaults,
    interceptors: {
      request: { use: () => 0, eject: () => {} },
      response: { use: () => 0, eject: () => {} },
    },
    request,
    get: (url: string, config?: AxiosConfig) => request({ ...config, url, method: "GET" }),
    delete: (url: string, config?: AxiosConfig) =>
      request({ ...config, url, method: "DELETE" }),
    head: (url: string, config?: AxiosConfig) => request({ ...config, url, method: "HEAD" }),
    post: (url: string, data?: unknown, config?: AxiosConfig) =>
      request({ ...config, url, data, method: "POST" }),
    put: (url: string, data?: unknown, config?: AxiosConfig) =>
      request({ ...config, url, data, method: "PUT" }),
    create: (newDefaults?: AxiosConfig) =>
      createAxiosInstance({
        ...defaults,
        ...newDefaults,
        headers: { ...(defaults.headers || {}), ...(newDefaults?.headers || {}) },
      }),
  });
  (instance as unknown as Record<string, unknown>).default = instance;

  return instance;
}

const axiosShim = createAxiosInstance();
const cheerioShim = Object.assign(createCheerioShim(), { __esModule: true });
(cheerioShim as Record<string, unknown>).default = cheerioShim;

const cryptoCompat: Record<string, unknown> = Object.assign({}, CryptoJS, {
  __esModule: true,
  default: CryptoJS,
});
const heCompat = Object.assign({}, heShim, { __esModule: true, default: heShim });
const qsCompat = Object.assign({}, qsShim, { __esModule: true, default: qsShim });
const dayjsCompat = Object.assign(createDayjs, { __esModule: true, default: createDayjs });

// ---- MusicFree Plugin Evaluation & Instance Cache ----

export interface MusicFreePluginInstance {
  platform?: string;
  version?: string;
  author?: string;
  srcUrl?: string;
  supportedSearchType?: string[];
  search?: (
    query: string,
    page: number,
    type: string
  ) => Promise<{ isEnd?: boolean; data?: Record<string, unknown>[] }>;
  getTopLists?: () => Promise<Record<string, unknown>[]>;
  getTopListDetail?: (
    topListItem: Record<string, unknown>,
    page?: number
  ) => Promise<{
    isEnd?: boolean;
    topListItem?: Record<string, unknown>;
    musicList?: Record<string, unknown>[];
  }>;
  getRecommendSheetTags?: () => Promise<Record<string, unknown>>;
  getRecommendSheetsByTag?: (
    tag: Record<string, unknown>,
    page?: number
  ) => Promise<{ isEnd?: boolean; data?: Record<string, unknown>[] }>;
  getMusicSheetInfo?: (
    sheetItem: Record<string, unknown>,
    page?: number
  ) => Promise<{ isEnd?: boolean; musicList?: Record<string, unknown>[] }>;
  getMediaSource?: (
    musicItem: Record<string, unknown>,
    quality: string
  ) => Promise<{
    url?: string;
    headers?: Record<string, string>;
    userAgent?: string;
  } | null>;
  getLyric?: (
    musicItem: Record<string, unknown>
  ) => Promise<{ rawLrc?: string; translation?: string } | null>;
  importMusicSheet?: (urlLike: string) => Promise<Record<string, unknown>[]>;
}

export interface LoadedPlugin {
  record: PluginRecord;
  instance: MusicFreePluginInstance;
  capabilities: PluginCapabilities;
}

const rawItemMemoryCache = new Map<string, Record<string, unknown>>();

function pluginRequire(pkg: string): unknown {
  switch (pkg) {
    case "axios":
      return axiosShim;
    case "cheerio":
      return cheerioShim;
    case "crypto-js":
      return cryptoCompat;
    case "he":
      return heCompat;
    case "qs":
    case "querystring":
      return qsCompat;
    case "dayjs":
      return dayjsCompat;
    case "big-integer": {
      const modPowBig = (base: bigint, exp: bigint, mod: bigint): bigint => {
        if (mod === 1n) return 0n;
        let result = 1n;
        let b = ((base % mod) + mod) % mod;
        let e = exp;
        while (e > 0n) {
          if (e & 1n) result = (result * b) % mod;
          e >>= 1n;
          b = (b * b) % mod;
        }
        return result;
      };
      const toBi = (v: unknown, radix?: number): bigint => {
        if (typeof v === "bigint") return v;
        if (v && typeof v === "object" && "_bi" in v && typeof (v as { _bi: unknown })._bi === "bigint") {
          return (v as { _bi: bigint })._bi;
        }
        const s = String(v ?? "0").trim();
        if (radix === 16) return BigInt("0x" + s.replace(/^0x/i, ""));
        if (radix === 2) return BigInt("0b" + s.replace(/^0b/i, ""));
        if (radix === 8) return BigInt("0o" + s.replace(/^0o/i, ""));
        return BigInt(s);
      };
      const makeBi = (v: unknown, radix?: number) => {
        const bi = toBi(v, radix);
        return {
          _bi: bi,
          modPow: (e: unknown, m: unknown) => makeBi(modPowBig(bi, toBi(e), toBi(m))),
          add: (o: unknown) => makeBi(bi + toBi(o)),
          subtract: (o: unknown) => makeBi(bi - toBi(o)),
          multiply: (o: unknown) => makeBi(bi * toBi(o)),
          divide: (o: unknown) => makeBi(bi / toBi(o)),
          mod: (o: unknown) => makeBi(bi % toBi(o)),
          toString: (r = 10) => bi.toString(r),
          valueOf: () => Number(bi),
        };
      };
      return Object.assign(makeBi, { __esModule: true, default: makeBi });
    }
    default:
      throw new Error(`插件请求的模块暂未内置: ${pkg}`);
  }
}

export function evaluatePluginCode(code: string): {
  instance: MusicFreePluginInstance;
  capabilities: PluginCapabilities;
} {
  const moduleObj: { exports: unknown } = { exports: {} };
  const processShim = { env: {} };
  const envShim = {
    getUserVariables: () => ({}),
    os: "macos",
  };

  const fn = new Function(
    "module",
    "exports",
    "require",
    "Buffer",
    "process",
    "env",
    code
  );
  fn(moduleObj, moduleObj.exports, pluginRequire, bufferShim, processShim, envShim);

  const exported = moduleObj.exports as
    | MusicFreePluginInstance
    | { default?: MusicFreePluginInstance };
  const instance =
    exported && typeof exported === "object" && "default" in exported && exported.default
      ? exported.default
      : (exported as MusicFreePluginInstance);

  if (!instance || typeof instance !== "object") {
    throw new Error("插件未正确导出 MusicFree 规范对象 (module.exports)");
  }

  const capabilities: PluginCapabilities = {
    search: typeof instance.search === "function",
    topLists:
      typeof instance.getTopLists === "function" &&
      typeof instance.getTopListDetail === "function",
    sheets:
      typeof instance.getRecommendSheetsByTag === "function" &&
      typeof instance.getMusicSheetInfo === "function",
    lyric: typeof instance.getLyric === "function",
    importSheet: typeof instance.importMusicSheet === "function",
  };

  return { instance, capabilities };
}

export function loadPluginsFromRecords(records: PluginRecord[]): LoadedPlugin[] {
  const loaded: LoadedPlugin[] = [];
  for (const record of records) {
    try {
      const { instance, capabilities } = evaluatePluginCode(record.code);
      loaded.push({ record, instance, capabilities });
    } catch (err) {
      console.warn(`插件加载失败 [${record.name}]:`, err);
    }
  }
  return loaded;
}

// ---- GitHub Mirror Helper & plugins.json Subscription Sync ----

export function applyGithubMirror(url: string, mirrorPrefix: string): string {
  const prefix = mirrorPrefix.trim();
  if (!prefix) return url;
  if (
    /^https:\/\/(raw\.githubusercontent\.com|github\.com|gist\.githubusercontent\.com)\//i.test(
      url
    ) &&
    !url.startsWith(prefix)
  ) {
    const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
    return `${normalized}${url}`;
  }
  return url;
}

export interface ManifestEntry {
  name?: string;
  url: string;
  version?: string;
  author?: string;
  description?: string;
}

export function parseSubscriptionManifest(rawText: string): ManifestEntry[] {
  const parsed = JSON.parse(rawText);
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.plugins)
    ? parsed.plugins
    : [];
  return arr.filter((x: unknown): x is ManifestEntry => {
    return Boolean(x && typeof x === "object" && typeof (x as ManifestEntry).url === "string");
  });
}

function makePluginId(platformOrName: string, url?: string | null): string {
  const base = (platformOrName || url || "plugin")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "_");
  return `mf_${base}`;
}

export async function installSinglePluginFromCode(
  code: string,
  meta?: {
    sourceUrl?: string;
    subscriptionId?: string;
    fallbackName?: string;
    fallbackVersion?: string;
    fallbackAuthor?: string;
    priority?: number;
  }
): Promise<PluginRecord> {
  const { instance } = evaluatePluginCode(code);
  const name = instance.platform || meta?.fallbackName || "未命名音源";
  const version = instance.version || meta?.fallbackVersion || "1.0.0";
  const author = instance.author || meta?.fallbackAuthor || "社区作者";
  // Plugins that require personal login/tokens (e.g. AliyunDrive, WebDAV, Navidrome)
  // are installed disabled by default so they don't throw errors during normal search.
  const needsUserConfig =
    Array.isArray((instance as Record<string, unknown>).userVariables) &&
    ((instance as Record<string, unknown>).userVariables as unknown[]).length > 0;
  const record: PluginRecord = {
    id: makePluginId(name, meta?.sourceUrl),
    name,
    version,
    author,
    sourceUrl: meta?.sourceUrl || instance.srcUrl || null,
    subscriptionId: meta?.subscriptionId || null,
    code,
    enabled: !needsUserConfig,
    priority: meta?.priority ?? 100,
    updatedAt: Date.now(),
  };
  await api.upsertPlugin(record);
  return record;
}

export async function installSinglePluginFromUrl(
  url: string,
  ghMirror = ""
): Promise<PluginRecord> {
  const targetUrl = applyGithubMirror(url.trim(), ghMirror);
  const res = await api.httpRequest({ url: targetUrl, method: "GET" });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`下载插件失败 (HTTP ${res.status})`);
  }
  return installSinglePluginFromCode(res.data, { sourceUrl: url.trim() });
}

export async function syncPluginSubscription(
  sub: PluginSubscription,
  existingPlugins: PluginRecord[],
  ghMirror = "",
  onProgress?: (info: { processed: number; total: number; currentName: string }) => void
): Promise<{ installed: number; updated: number; failed: number }> {
  const manifestUrl = applyGithubMirror(sub.url, ghMirror);
  const res = await api.httpRequest({ url: manifestUrl, method: "GET" });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`拉取订阅清单失败 (HTTP ${res.status})`);
  }
  const entries = parseSubscriptionManifest(res.data).filter(
    (entry) => !isBlockedDefaultPlugin(entry.name, entry.url)
  );
  if (entries.length === 0) {
    throw new Error("订阅 JSON 中未找到有效的可用插件");
  }

  const existingByUrl = new Map<string, PluginRecord>();
  const existingByName = new Map<string, PluginRecord>();
  for (const p of existingPlugins) {
    if (p.sourceUrl) existingByUrl.set(p.sourceUrl, p);
    existingByName.set(p.name, p);
  }

  let installed = 0;
  let updated = 0;
  let failed = 0;
  let completed = 0;
  let nextIdx = 0;
  const concurrency = 6;

  async function worker() {
    while (nextIdx < entries.length) {
      const i = nextIdx++;
      const entry = entries[i];
      const existing =
        existingByUrl.get(entry.url) ||
        (entry.name ? existingByName.get(entry.name) : undefined);

      if (existing && entry.version && existing.version === entry.version) {
        completed++;
        onProgress?.({
          processed: completed,
          total: entries.length,
          currentName: entry.name || entry.url,
        });
        continue;
      }

      try {
        const codeUrl = applyGithubMirror(entry.url, ghMirror);
        const codeRes = await api.httpRequest({ url: codeUrl, method: "GET", timeoutMs: 12000 });
        if (codeRes.status < 200 || codeRes.status >= 300) {
          failed++;
        } else {
          // Inspect evaluated plugin metadata before persisting: skip login-only or blocked plugins
          const { instance } = evaluatePluginCode(codeRes.data);
          const resolvedName = instance.platform || entry.name || "";
          const needsUserConfig =
            Array.isArray((instance as Record<string, unknown>).userVariables) &&
            ((instance as Record<string, unknown>).userVariables as unknown[]).length > 0;

          if (!needsUserConfig && !isBlockedDefaultPlugin(resolvedName, entry.url)) {
            await installSinglePluginFromCode(codeRes.data, {
              sourceUrl: entry.url,
              subscriptionId: sub.id,
              fallbackName: entry.name,
              fallbackVersion: entry.version,
              fallbackAuthor: entry.author,
              priority: existing ? existing.priority : 100 + i,
            });
            if (existing) updated++;
            else installed++;
          }
        }
      } catch {
        failed++;
      }

      completed++;
      onProgress?.({
        processed: completed,
        total: entries.length,
        currentName: entry.name || entry.url,
      });
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, entries.length) }, () => worker())
  );

  await api.touchSubscriptionUpdated(sub.id);
  return { installed, updated, failed };
}

// ---- Track Conversion, Search, TopLists & Cross-Source Playback Resolution ----

export function musicFreeItemToTrack(
  plugin: LoadedPlugin,
  item: Record<string, unknown>,
  favoriteIds?: Set<string>
): Track {
  const rawId = String(item.id ?? item.songmid ?? item.bvid ?? Math.random().toString(36).slice(2));
  const trackId = `onl_${plugin.record.id}_${rawId}`;
  rawItemMemoryCache.set(trackId, item);

  const durationNum = Number(item.duration || 0);
  // Only convert milliseconds -> seconds when clearly > 24 hours (e.g. 180000ms),
  // so long 6-10 hour Bilibili music mixes (21600-36000s) stay in seconds!
  const normalizedDuration = durationNum > 86400 ? Math.round(durationNum / 1000) : durationNum;

  return {
    id: trackId,
    title: String(item.title || item.name || "未知曲目"),
    artist: String(item.artist || item.singer || "未知歌手"),
    album: String(item.album || ""),
    duration: Number.isFinite(normalizedDuration) ? normalizedDuration : 0,
    format: plugin.record.name,
    bitrate: null,
    sourceType: "online",
    localPath: null,
    sourceId: plugin.record.id,
    sourceTrackId: rawId,
    coverPath: null,
    coverUrl: typeof item.artwork === "string" ? item.artwork : null,
    lyricPath: null,
    isFavorite: favoriteIds ? favoriteIds.has(trackId) : false,
    playCount: 0,
    addedAt: Date.now(),
    rawItem: item,
  };
}

export interface PagedResult<T> {
  items: T[];
  isEnd: boolean;
}

export async function searchAcrossPluginsPaged(
  plugins: LoadedPlugin[],
  query: string,
  page = 1,
  targetPluginId?: string,
  favoriteIds?: Set<string>
): Promise<PagedResult<Track>> {
  const targets = plugins.filter(
    (p) =>
      p.record.enabled &&
      p.capabilities.search &&
      (!targetPluginId || targetPluginId === "all" || p.record.id === targetPluginId)
  );
  if (targets.length === 0) return { items: [], isEnd: true };

  const settled = await Promise.allSettled(
    targets.map(async (p) => {
      const res = await p.instance.search!(query, page, "music");
      const rawItems = res?.data || [];
      const tracks = rawItems.map((it) => musicFreeItemToTrack(p, it, favoriteIds));
      const pluginEnd = res?.isEnd === true || rawItems.length === 0;
      return { tracks, isEnd: pluginEnd };
    })
  );

  const merged: Track[] = [];
  let anyMore = false;
  for (const r of settled) {
    if (r.status === "fulfilled") {
      merged.push(...r.value.tracks);
      if (!r.value.isEnd) anyMore = true;
    }
  }
  return {
    items: merged,
    isEnd: !anyMore || merged.length === 0,
  };
}

export async function searchAcrossPlugins(
  plugins: LoadedPlugin[],
  query: string,
  page = 1,
  targetPluginId?: string,
  favoriteIds?: Set<string>
): Promise<Track[]> {
  const res = await searchAcrossPluginsPaged(plugins, query, page, targetPluginId, favoriteIds);
  return res.items;
}

export async function fetchPluginTopLists(plugin: LoadedPlugin): Promise<TopListGroup[]> {
  if (!plugin.instance.getTopLists) return [];
  const rawGroups = (await plugin.instance.getTopLists()) || [];
  return rawGroups.map((g) => ({
    title: String(g.title || "热门榜单"),
    data: (Array.isArray(g.data) ? g.data : []).map((item: Record<string, unknown>) => ({
      id: String(item.id ?? item.title ?? Math.random()),
      title: String(item.title || "未命名榜单"),
      description: typeof item.description === "string" ? item.description : undefined,
      coverImg: typeof item.coverImg === "string" ? item.coverImg : undefined,
      raw: item,
    })),
  }));
}

export async function fetchPluginTopListDetail(
  plugin: LoadedPlugin,
  topList: TopListItem,
  page = 1,
  favoriteIds?: Set<string>
): Promise<PagedResult<Track>> {
  if (!plugin.instance.getTopListDetail) return { items: [], isEnd: true };
  const detail = await plugin.instance.getTopListDetail(topList.raw, page);
  const list = detail?.musicList || [];
  const items = list.map((it) => musicFreeItemToTrack(plugin, it, favoriteIds));
  const isEnd = detail?.isEnd === true || items.length === 0;
  return { items, isEnd };
}

export async function fetchPluginSheetTags(plugin: LoadedPlugin): Promise<SheetTag[]> {
  if (!plugin.instance.getRecommendSheetTags) {
    return [{ id: "default", title: "推荐", raw: { id: "default", title: "推荐" } }];
  }
  const raw = (await plugin.instance.getRecommendSheetTags()) || {};
  const tags: SheetTag[] = [];
  const seen = new Set<string>();

  const pushTag = (t: Record<string, unknown>) => {
    // Filter out upstream KuWo digest="43" zone tags whose community plugin crashes on .reduce() without initial []
    if (String(t.digest ?? "") === "43") return;
    const id = String(t.id ?? t.title ?? "");
    const title = String(t.title ?? t.id ?? "");
    if (!title || seen.has(id)) return;
    seen.add(id);
    tags.push({ id, title, raw: t });
  };

  if (Array.isArray(raw.pinned)) {
    raw.pinned.forEach((t) => t && typeof t === "object" && pushTag(t as Record<string, unknown>));
  }
  if (Array.isArray(raw.data)) {
    for (const group of raw.data as Record<string, unknown>[]) {
      if (Array.isArray(group?.data)) {
        (group.data as Record<string, unknown>[]).forEach((t) => pushTag(t));
      } else if (group && typeof group === "object" && "title" in group) {
        pushTag(group);
      }
    }
  }
  if (tags.length === 0) {
    tags.push({ id: "default", title: "全部推荐", raw: { id: "default", title: "全部推荐" } });
  }
  return tags;
}

export async function fetchPluginRecommendSheets(
  plugin: LoadedPlugin,
  tag: SheetTag,
  page = 1
): Promise<PagedResult<SheetItem>> {
  if (!plugin.instance.getRecommendSheetsByTag) return { items: [], isEnd: true };
  const res = await plugin.instance.getRecommendSheetsByTag(tag.raw, page);
  const list = res?.data || [];
  const items = list.map((it) => ({
    id: String(it.id ?? it.bvid ?? Math.random()),
    title: String(it.title || "未命名歌单"),
    artist: typeof it.artist === "string" ? it.artist : undefined,
    description: typeof it.description === "string" ? it.description : undefined,
    coverImg:
      typeof it.artwork === "string"
        ? it.artwork
        : typeof it.coverImg === "string"
        ? it.coverImg
        : undefined,
    playCount: typeof it.playCount === "number" ? it.playCount : undefined,
    raw: it,
  }));
  const isEnd = res?.isEnd === true || items.length === 0;
  return { items, isEnd };
}

export async function fetchPluginSheetTracks(
  plugin: LoadedPlugin,
  sheet: SheetItem,
  page = 1,
  favoriteIds?: Set<string>
): Promise<PagedResult<Track>> {
  if (!plugin.instance.getMusicSheetInfo) return { items: [], isEnd: true };
  const res = await plugin.instance.getMusicSheetInfo(sheet.raw, page);
  const list = res?.musicList || [];
  const items = list.map((it) => musicFreeItemToTrack(plugin, it, favoriteIds));
  const isEnd = res?.isEnd === true || items.length === 0;
  return { items, isEnd };
}

function getRawItemForTrack(track: Track): Record<string, unknown> {
  return (
    track.rawItem ||
    rawItemMemoryCache.get(track.id) || {
      id: track.sourceTrackId || track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.coverUrl || undefined,
      duration: track.duration,
    }
  );
}

function normalizeStr(s: string): string {
  return s.toLowerCase().replace(/[\s()（）【】[\]《》<>「」『』\-_·.,!?'"/\\]+/g, "");
}

function stripTrackTitleNoise(title: string): string {
  return title
    .replace(/^\d{1,3}[\s._-]+/, "")
    .replace(/[\(（\[【].*?[\)）\]】]/g, " ")
    .replace(/\b(?:feat\.?|ft\.?|live|dj|remix|ver\.?|version|mv|hq|sq|flac|mp3)\b/gi, " ")
    .replace(/\s*[-–—]\s*(?:电视剧|电影|动画|游戏|综艺|插曲|片尾曲|主题曲|片头曲).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreMatch(target: Track, candidate: Track): number {
  const t1Raw = normalizeStr(target.title);
  const t1Clean = normalizeStr(stripTrackTitleNoise(target.title));
  const t2Raw = normalizeStr(candidate.title);
  const t2Clean = normalizeStr(stripTrackTitleNoise(candidate.title));

  const primaryArtist =
    target.artist && target.artist !== "未知歌手"
      ? normalizeStr(target.artist.split(/[,，/&、]/)[0] || target.artist)
      : "";
  const a2 = normalizeStr(candidate.artist);

  let score = 0;

  // Title match (prefer cleaned title match so "(Live)" / "【无损】" don't break matching)
  if (t1Clean && t2Clean) {
    if (t1Clean === t2Clean) score += 65;
    else if (t2Raw.includes(t1Clean) || t2Clean.includes(t1Clean)) score += 45;
    else if (t1Clean.length >= 2 && t2Clean.length >= 2 && t1Clean.includes(t2Clean)) score += 32;
  } else if (t1Raw && t2Raw) {
    if (t1Raw === t2Raw) score += 60;
    else if (t2Raw.includes(t1Raw) || t1Raw.includes(t2Raw)) score += 35;
  }

  // Artist match: on Bilibili the singer name is almost always inside candidate.title rather than UP uploader name
  if (primaryArtist && primaryArtist.length >= 2) {
    if (a2 === primaryArtist) score += 40;
    else if (a2.includes(primaryArtist) || t2Raw.includes(primaryArtist)) score += 28;
  }

  // Slight preference for normal song duration (60s - 12min) and penalize tutorials/reactions unless requested
  if (candidate.duration >= 60 && candidate.duration <= 720) {
    score += 5;
  }
  const candLower = candidate.title.toLowerCase();
  const targetLower = target.title.toLowerCase();
  if (
    /(教程|教学|反应|reaction|解说|扒谱|简谱|吉他谱|钢琴教学|翻跳)/i.test(candLower) &&
    !/(教程|教学|反应|reaction|解说)/i.test(targetLower)
  ) {
    score -= 35;
  }

  return score;
}

const primaryMediaCooldown = new Map<string, number>();

export function markPluginMediaFailed(pluginId?: string | null, durationMs = 5 * 60 * 1000): void {
  if (!pluginId || pluginId === "builtin_bilibili_music") return;
  primaryMediaCooldown.set(pluginId, Date.now() + durationMs);
}

export function isPluginMediaCooledDown(pluginId?: string | null): boolean {
  if (!pluginId) return false;
  return Date.now() < (primaryMediaCooldown.get(pluginId) || 0);
}

export async function resolveRawMediaSource(
  track: Track,
  plugins: LoadedPlugin[],
  quality = "standard",
  options?: { skipPrimaryPlugin?: boolean }
): Promise<MediaSourceResult> {
  // 0. Built-in audiobook sources (Bilibili Audiobooks / Ximalaya Free / Podcast RSS)
  if (isAudiobookTrack(track)) {
    return resolveAudiobookMediaSource(track);
  }

  // 1. Try original plugin first (with 4.5s timeout + 5-min cooldown if upstream audio API is down)
  const primary = plugins.find(
    (p) => p.record.id === track.sourceId && p.record.enabled && p.instance.getMediaSource
  );
  if (primary && !options?.skipPrimaryPlugin) {
    const cooledUntil = primaryMediaCooldown.get(primary.record.id) || 0;
    if (Date.now() > cooledUntil) {
      try {
        const raw = getRawItemForTrack(track);
        const media = await Promise.race([
          primary.instance.getMediaSource!(raw, quality),
          new Promise<null>((_, rej) =>
            window.setTimeout(() => rej(new Error("主音源解析超时")), 4500)
          ),
        ]);
        if (media?.url && /^https?:\/\//i.test(media.url.trim())) {
          const headers: Record<string, string> = { ...(media.headers || {}) };
          if (media.userAgent && !headers["User-Agent"]) {
            headers["User-Agent"] = media.userAgent;
          }
          return {
            url: media.url.trim(),
            headers,
            resolvedBy: primary.record.name,
          };
        }
        markPluginMediaFailed(primary.record.id);
      } catch (err) {
        console.warn(`主音源 [${primary.record.name}] 解析失败，启用快速跨源兜底:`, err);
        markPluginMediaFailed(primary.record.id);
      }
    }
  }

  // 2. Cross-source fallback across enabled plugins ordered by priority
  //    (always prioritize built-in Bilibili full-length source if enabled & healthy)
  const fallbacks = plugins
    .filter(
      (p) =>
        p.record.enabled &&
        p.record.id !== primary?.record.id &&
        p.capabilities.search &&
        typeof p.instance.getMediaSource === "function" &&
        !isPluginMediaCooledDown(p.record.id)
    )
    .sort((a, b) => a.record.priority - b.record.priority);

  const cleanTitle = stripTrackTitleNoise(track.title) || track.title.trim();
  const cleanArtist =
    track.artist === "未知歌手" ? "" : track.artist.split(/[,，/&、]/)[0].trim();
  const keyword = `${cleanTitle} ${cleanArtist}`.trim();

  for (const fb of fallbacks) {
    try {
      const res = await Promise.race([
        fb.instance.search!(keyword, 1, "music"),
        new Promise<null>((_, rej) =>
          window.setTimeout(() => rej(new Error("兜底搜索超时")), 6000)
        ),
      ]);
      let candidates = (res?.data || []).map((it) => musicFreeItemToTrack(fb, it));

      // If "title + artist" returned nothing, retry once with cleanTitle alone
      if (candidates.length === 0 && cleanArtist && cleanTitle.length >= 2) {
        const resTitleOnly = await Promise.race([
          fb.instance.search!(cleanTitle, 1, "music"),
          new Promise<null>((_, rej) =>
            window.setTimeout(() => rej(new Error("兜底搜索超时")), 5000)
          ),
        ]).catch(() => null);
        candidates = (resTitleOnly?.data || []).map((it) => musicFreeItemToTrack(fb, it));
      }

      if (candidates.length === 0) continue;

      candidates.sort((a, b) => scoreMatch(track, b) - scoreMatch(track, a));
      const best = candidates[0];
      if (scoreMatch(track, best) < 25) continue;

      const media = await Promise.race([
        fb.instance.getMediaSource!(getRawItemForTrack(best), quality),
        new Promise<null>((_, rej) =>
          window.setTimeout(() => rej(new Error("兜底音频解析超时")), 5000)
        ),
      ]);
      if (media?.url && /^https?:\/\//i.test(media.url.trim())) {
        const headers: Record<string, string> = { ...(media.headers || {}) };
        if (media.userAgent && !headers["User-Agent"]) {
          headers["User-Agent"] = media.userAgent;
        }
        return {
          url: media.url.trim(),
          headers,
          resolvedBy: `${fb.record.name} (跨源匹配)`,
        };
      }
    } catch {
      // continue to next source
    }
  }

  throw new Error("当前已启用的音源均无法解析该曲目，请在「音源插件」中添加更多音源");
}

export async function resolveTrackAudio(
  track: Track,
  plugins: LoadedPlugin[],
  serverInfo: ServerInfo,
  quality = "standard",
  options?: { skipPrimaryPlugin?: boolean }
): Promise<MediaSourceResult> {
  // 1. Offline-first: local file always wins!
  const localUrl = getTrackStreamUrl(track, serverInfo);
  if (localUrl) {
    return { url: localUrl, resolvedBy: "本地音频" };
  }

  const raw = await resolveRawMediaSource(track, plugins, quality, options);
  return {
    url: buildRemoteProxyUrl(raw.url, raw.headers, serverInfo, track.duration || 0),
    headers: raw.headers,
    resolvedBy: raw.resolvedBy,
  };
}

const lyricMemoryCache = new Map<string, string>();
const mvUrlMemoryCache = new Map<string, { ts: number; url: string; title: string }>();

const BILI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const BILI_HEADERS: Record<string, string> = {
  "User-Agent": BILI_UA,
  Referer: "https://www.bilibili.com/",
};

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Cleans messy Bilibili / video titles into accurate "Singer Song" search keywords.
 * e.g. "周杰伦-以父之名MV 高清1080p" -> "周杰伦 以父之名"
 *      "【4K修复】周杰伦《止战之殇》MV 「孩子...」" -> "周杰伦 止战之殇"
 */
export function cleanSongKeyword(track: Track): string {
  let t = (track.title || "")
    // Strip leading multi-level numbering like "1.1.001. " or "002 "
    .replace(/^(\d{1,3}[.\-_、\s]+)+/, "")
    // Strip bracketed tags like 【4K修复】 (官方MV) 「...」
    .replace(/[【\[（(「『][^】\]）)」』]*[】\]）)」』]/g, " ")
    // Replace book title quotes with spaces so song name stands out
    .replace(/[《》<>“”"']/g, " ")
    // Strip common video/audio quality & MV buzzwords
    .replace(
      /\b(official\s*mv|music\s*video|mv|pv|live|hd|4k|8k|2k|1080p|720p|60fps|hi-?res|flac|sq|hq|vip|dolby)\b/gi,
      " "
    )
    .replace(/(高清|超清|修复|无损|完整版|纯享版|歌词版|官方版|官方|现场版|演唱会|音质|杜比|全景声|立体声|动态歌词|附歌词|中文字幕|高音质|原声带|主题曲|片尾曲|插曲)/g, " ")
    // Normalize separators to single spaces
    .replace(/[-—–_/|·:：,，]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!t) t = track.title.trim();

  // For Bilibili tracks, track.artist is usually the UP主 nickname (e.g. "九层妖塔不好看"),
  // NOT the real singer — so omit it if the cleaned title already looks like a real song name!
  const isBili = track.sourceId === "builtin_bilibili_music";
  const artist = (track.artist || "").trim();
  if (
    !isBili &&
    artist &&
    artist !== "未知歌手" &&
    artist !== "B站音乐人" &&
    !t.toLowerCase().includes(artist.toLowerCase())
  ) {
    const primaryArtist = artist.split(/[,，/&]/)[0].trim();
    if (primaryArtist) {
      return `${t} ${primaryArtist}`.trim();
    }
  }
  return t;
}

async function fetchDirectKugouLyricText(
  keyword: string,
  durationSec = 0
): Promise<string | null> {
  if (!keyword.trim()) return null;
  try {
    const searchUrl =
      "http://mobilecdn.kugou.com/api/v3/search/song?format=json&page=1&pagesize=3&keyword=" +
      encodeURIComponent(keyword);
    const sRes = await api.httpRequest({ url: searchUrl, method: "GET", timeoutMs: 5000 });
    if (sRes.status < 200 || sRes.status >= 300) return null;
    const sJson = JSON.parse(sRes.data);
    const list = (sJson?.data?.info || []) as Array<{
      hash?: string;
      duration?: number;
      songname?: string;
      singername?: string;
    }>;
    if (list.length === 0) return null;

    // Pick candidate closest in duration if duration is known
    let best = list[0];
    if (durationSec > 30 && durationSec < 1200) {
      let bestDiff = Infinity;
      for (const item of list) {
        const d = Number(item.duration || 0);
        const diff = d > 0 ? Math.abs(d - durationSec) : 999;
        if (diff < bestDiff) {
          bestDiff = diff;
          best = item;
        }
      }
    }
    if (!best?.hash) return null;

    const durMs = Math.round((Number(best.duration || durationSec || 240)) * 1000);
    const lrcSearchUrl =
      `https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${encodeURIComponent(
        keyword
      )}&duration=${durMs}&hash=${encodeURIComponent(best.hash)}`;
    const lsRes = await api.httpRequest({ url: lrcSearchUrl, method: "GET", timeoutMs: 5000 });
    if (lsRes.status < 200 || lsRes.status >= 300) return null;
    const lsJson = JSON.parse(lsRes.data);
    const cand = lsJson?.candidates?.[0];
    if (!cand?.id || !cand?.accesskey) return null;

    const dlUrl =
      `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
        String(cand.id)
      )}&accesskey=${encodeURIComponent(String(cand.accesskey))}&fmt=lrc&charset=utf8`;
    const dlRes = await api.httpRequest({ url: dlUrl, method: "GET", timeoutMs: 5000 });
    if (dlRes.status < 200 || dlRes.status >= 300) return null;
    const dlJson = JSON.parse(dlRes.data);
    if (typeof dlJson?.content === "string" && dlJson.content.length > 0) {
      return decodeBase64Utf8(dlJson.content);
    }
  } catch {
    // fall through
  }
  return null;
}

export async function fetchRawLyricText(
  track: Track,
  plugins: LoadedPlugin[],
  customKeyword?: string
): Promise<string | null> {
  const cacheKey = `${track.id}::${customKeyword || ""}`;
  const cached = lyricMemoryCache.get(cacheKey);
  if (cached) return cached;

  // 1. Try track's own source plugin first (unless user manually typed a custom keyword)
  if (!customKeyword) {
    const primary = plugins.find(
      (p) => p.record.id === track.sourceId && p.record.enabled && p.instance.getLyric
    );
    if (primary) {
      try {
        const res = await primary.instance.getLyric!(getRawItemForTrack(track));
        if (res?.rawLrc) {
          lyricMemoryCache.set(cacheKey, res.rawLrc);
          return res.rawLrc;
        }
      } catch {
        // fall through
      }
    }
  }

  const keyword = (customKeyword || cleanSongKeyword(track)).trim();
  if (!keyword) return null;

  // 2. Built-in direct domestic lyric matcher (Kugou public LRC — works even without extra plugins!)
  const directLrc = await fetchDirectKugouLyricText(keyword, track.duration || 0);
  if (directLrc && parseLrc(directLrc).length > 0) {
    lyricMemoryCache.set(cacheKey, directLrc);
    return directLrc;
  }

  // 3. Cross-source lyric lookup via enabled MusicFree lyric plugins
  const lyricSources = plugins.filter(
    (p) =>
      p.record.enabled &&
      p.record.id !== track.sourceId &&
      p.capabilities.search &&
      p.capabilities.lyric
  );

  for (const ls of lyricSources.slice(0, 2)) {
    try {
      const searchRes = await Promise.race([
        ls.instance.search!(keyword, 1, "music"),
        new Promise<null>((_, rej) => window.setTimeout(() => rej(new Error("timeout")), 4500)),
      ]);
      const first = searchRes?.data?.[0];
      if (!first) continue;
      const lrcRes = await ls.instance.getLyric!(first);
      if (lrcRes?.rawLrc && parseLrc(lrcRes.rawLrc).length > 0) {
        lyricMemoryCache.set(cacheKey, lrcRes.rawLrc);
        return lrcRes.rawLrc;
      }
    } catch {
      // continue
    }
  }
  return null;
}

export async function resolveTrackLyrics(
  track: Track,
  plugins: LoadedPlugin[],
  serverInfo: ServerInfo | null,
  options?: { allowOnlineMatch?: boolean; customKeyword?: string }
): Promise<LyricLine[]> {
  if (isAudiobookTrack(track)) {
    return [];
  }
  const allowOnline = options?.allowOnlineMatch ?? true;
  if (!options?.customKeyword) {
    const localLyrics = await fetchTrackLyrics(track, serverInfo);
    if (localLyrics.length > 0) return localLyrics;
  }

  if (!allowOnline && !options?.customKeyword) {
    return [];
  }

  const rawLrc = await fetchRawLyricText(track, plugins, options?.customKeyword);
  if (rawLrc) return parseLrc(rawLrc);
  return [];
}

/**
 * Resolves a muxed HD MP4 MV stream URL (proxied through local /stream/remote with Bilibili Referer).
 * - For Bilibili tracks: directly fetches the exact video's HTML5 progressive MP4 (`fnval=1&platform=html5&high_quality=1`).
 * - For non-Bilibili tracks: searches Bilibili for "<cleaned song> MV" and resolves the top match.
 */
export async function resolveTrackMvUrl(
  track: Track,
  serverInfo: ServerInfo
): Promise<{ url: string; title: string }> {
  const cached = mvUrlMemoryCache.get(track.id);
  if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
    return { url: cached.url, title: cached.title };
  }

  // Fetch lightweight buvid3 cookie for Bilibili API reliability
  let cookie = "";
  try {
    const spiRes = await api.httpRequest({
      url: "https://api.bilibili.com/x/frontend/finger/spi",
      method: "GET",
      headers: BILI_HEADERS,
      timeoutMs: 5000,
    });
    const spiJson = JSON.parse(spiRes.data);
    if (spiJson?.data?.b_3) {
      cookie = `buvid3=${spiJson.data.b_3}`;
    }
  } catch {
    // optional
  }
  const reqHeaders = cookie ? { ...BILI_HEADERS, Cookie: cookie } : BILI_HEADERS;

  let bvid = "";
  let cid = "";
  let mvTitle = track.title;

  const raw = getRawItemForTrack(track);
  if (track.sourceId === "builtin_bilibili_music" || typeof raw.bvid === "string") {
    const parts = String(track.sourceTrackId || raw.id || "").split("_");
    bvid = (typeof raw.bvid === "string" && raw.bvid) || parts[0];
    if (raw.cid) cid = String(raw.cid);
    else if (parts[1] && /^\d+$/.test(parts[1])) cid = parts[1];
  }

  // If not a Bilibili track, search Bilibili for the song's official MV
  if (!bvid || !bvid.startsWith("BV")) {
    const kw = `${cleanSongKeyword(track)} MV`;
    const searchUrl =
      "https://api.bilibili.com/x/web-interface/search/type?search_type=video&tids=3&order=totalrank&page=1&page_size=5&keyword=" +
      encodeURIComponent(kw);
    const sRes = await api.httpRequest({
      url: searchUrl,
      method: "GET",
      headers: reqHeaders,
      timeoutMs: 8000,
    });
    const sJson = JSON.parse(sRes.data);
    const list = (sJson?.data?.result || []) as Array<{ bvid?: string; title?: string }>;
    const pick = list.find((it) => it && it.bvid);
    if (!pick?.bvid) {
      throw new Error("未在 B站找到该曲目的 MV 视频");
    }
    bvid = pick.bvid;
    mvTitle = String(pick.title || track.title).replace(/<[^>]+>/g, "").trim();
  }

  if (!cid) {
    const viewRes = await api.httpRequest({
      url: `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      method: "GET",
      headers: reqHeaders,
      timeoutMs: 8000,
    });
    const viewJson = JSON.parse(viewRes.data);
    cid = String(viewJson?.data?.cid || "");
  }
  if (!cid) {
    throw new Error("未获取到 MV 视频分片信息");
  }

  const playUrl =
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}` +
    `&cid=${encodeURIComponent(cid)}&qn=80&fnval=1&platform=html5&high_quality=1`;
  const pRes = await api.httpRequest({
    url: playUrl,
    method: "GET",
    headers: reqHeaders,
    timeoutMs: 8000,
  });
  const pJson = JSON.parse(pRes.data);
  const durl = (pJson?.data?.durl || []) as Array<{ url?: string; backup_url?: string[] }>;
  const firstDurl = durl[0];
  const candidates = [
    ...(firstDurl?.backup_url || []),
    firstDurl?.url || "",
  ].filter(Boolean);
  const rawVideoUrl =
    candidates.find((u) => u.includes("upos-")) ||
    candidates.find((u) => !u.includes("mcdn.bilivideo")) ||
    candidates[0];

  if (!rawVideoUrl) {
    throw new Error("未获取到可播放的 MV 视频流");
  }

  // Always proxy progressive MP4 via /stream/remote (durationSec=0 forces direct stream, never HLS)
  const proxiedUrl = buildRemoteProxyUrl(rawVideoUrl, BILI_HEADERS, serverInfo, 0);
  mvUrlMemoryCache.set(track.id, { ts: Date.now(), url: proxiedUrl, title: mvTitle });
  return { url: proxiedUrl, title: mvTitle };
}

export async function importExternalSheetByPlugins(
  urlLike: string,
  plugins: LoadedPlugin[],
  favoriteIds?: Set<string>
): Promise<{ tracks: Track[]; pluginName: string } | null> {
  const importers = plugins.filter((p) => p.record.enabled && p.capabilities.importSheet);
  for (const p of importers) {
    try {
      const items = await p.instance.importMusicSheet!(urlLike);
      if (Array.isArray(items) && items.length > 0) {
        return {
          tracks: items.map((it) => musicFreeItemToTrack(p, it, favoriteIds)),
          pluginName: p.record.name,
        };
      }
    } catch {
      // try next plugin
    }
  }
  return null;
}
