import {
  BUNDLED_LOCALES,
  type LocalePack,
  type MessageKey,
  type Messages,
} from "./locales/index.ts";
import { pref, setPref } from "./prefs.ts";

export type { LocalePack, MessageKey, Messages };

export type Params = Record<string, string | number>;
export type LocaleMode = "auto" | "manual";

export interface LocaleState {
  readonly uiLocale: string;
  readonly requestedLocale: string;
  readonly mode: LocaleMode;
  readonly dir: "ltr" | "rtl";
}

export interface InitLocaleOptions {
  search?: string;
  saved?: string | null;
  browser?: readonly string[];
}

const RTL_LANGS = new Set([
  "ar",
  "arc",
  "dv",
  "fa",
  "ha",
  "he",
  "iw",
  "ji",
  "khw",
  "ks",
  "ku",
  "ps",
  "sd",
  "ug",
  "ur",
  "yi",
]);

const TRADITIONAL_ZH_REGIONS = new Set(["TW", "HK", "MO"]);
const LEGACY_LANG_MAP: Record<string, string> = { iw: "he", in: "id", ji: "yi" };
const BCP47_FALLBACK_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const FSI = "\u2068";
const PDI = "\u2069";
const BIDI_CONTROL_RE = /[\u202A-\u202E\u2066-\u2069]/g;
const RAW_COPY_KEYS = new Set<MessageKey>(["connect.agentPrompt", "connect.agentCloudHook"]);

const EXACT_WORKER_MESSAGES: Record<string, MessageKey> = {
  "This world was saved before saves were kept, so its island starts afresh.": "worker.olderSave",
  "That's the world you're watching.": "worker.watchingWorld",
  "That slot is empty.": "worker.slotEmpty",
  "That file is too big.": "worker.fileTooBig",
  "That file is too big unpacked.": "worker.fileTooBigUnpacked",
  "That file isn't a world (it couldn't be unpacked).": "worker.notWorldUnpack",
  "That file isn't a world (not JSON).": "worker.notWorldJson",
  "That file isn't an agent-inception world.": "worker.notWorldFormat",
};

const packs = new Map<string, LocalePack>();
for (const pack of BUNDLED_LOCALES) packs.set(pack.tag, pack);

const listeners = new Set<(state: LocaleState) => void>();

let browserLocales: string[] = ["en"];
let state: LocaleState = {
  uiLocale: "en",
  requestedLocale: "en",
  mode: "auto",
  dir: "ltr",
};

export function canonicalLocale(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/_/g, "-");
  if (!trimmed || trimmed.toLowerCase() === "auto" || trimmed.length > 35) return null;
  if (!BCP47_FALLBACK_RE.test(trimmed)) return null;
  try {
    const [canon] = Intl.getCanonicalLocales(trimmed);
    if (!canon) return null;
    const parts = canon.split("-");
    const mapped = LEGACY_LANG_MAP[parts[0].toLowerCase()];
    if (mapped) parts[0] = mapped;
    return parts.join("-");
  } catch {
    return null;
  }
}

export function baseLanguage(tag: string): string {
  return tag.split("-")[0].toLowerCase();
}

export function isRtlLocale(tag: string): boolean {
  const canon = canonicalLocale(tag) ?? tag;
  try {
    const loc = new Intl.Locale(canon) as Intl.Locale & {
      getTextInfo?: () => { direction?: string };
      textInfo?: { direction?: string };
    };
    const dir = loc.getTextInfo?.().direction ?? loc.textInfo?.direction;
    if (dir === "rtl") return true;
    if (dir === "ltr") return false;
  } catch {
    void 0;
  }
  return RTL_LANGS.has(baseLanguage(canon));
}

export function matchLocale(
  preferred: readonly string[],
  available: readonly string[] = [...packs.keys()],
  fallback: string | null = "en",
): string | null {
  const byLower = new Map<string, string>();
  for (const tag of available) byLower.set(tag.toLowerCase(), tag);

  for (const raw of preferred) {
    const canon = canonicalLocale(raw);
    if (!canon) continue;
    const exact = byLower.get(canon.toLowerCase());
    if (exact) return exact;

    const parts = canon.split("-");
    const lang = parts[0].toLowerCase();
    if (lang === "zh") {
      const hasHant = parts.some((p) => p.toLowerCase() === "hant") ||
        parts.some((p) => TRADITIONAL_ZH_REGIONS.has(p.toUpperCase()));
      const zhMatch = byLower.get(hasHant ? "zh-hant" : "zh-hans");
      if (zhMatch) return zhMatch;
    }

    for (let len = parts.length - 1; len >= 1; len--) {
      const hit = byLower.get(parts.slice(0, len).join("-").toLowerCase());
      if (hit) return hit;
    }
  }
  return fallback;
}

export function detectBrowserLocales(): string[] {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const raw: string[] = [];
  if (nav?.languages?.length) raw.push(...nav.languages);
  if (nav?.language) raw.push(nav.language);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const c = canonicalLocale(entry);
    if (c && !seen.has(c.toLowerCase())) {
      seen.add(c.toLowerCase());
      out.push(c);
    }
  }
  return out.length ? out : ["en"];
}

function computeState(mode: LocaleMode, manualTag: string | null): LocaleState {
  const preferred = mode === "manual" && manualTag
    ? [manualTag, ...browserLocales]
    : browserLocales;
  const requestedLocale = mode === "manual" && manualTag ? manualTag : (browserLocales[0] ?? "en");
  const uiLocale = matchLocale(preferred) ?? "en";
  const pack = packs.get(uiLocale);
  return {
    uiLocale,
    requestedLocale,
    mode,
    dir: pack?.dir ?? (isRtlLocale(uiLocale) ? "rtl" : "ltr"),
  };
}

function notify() {
  for (const cb of listeners) cb(state);
}

export function initLocale(opts: InitLocaleOptions = {}): LocaleState {
  browserLocales = opts.browser
    ? opts.browser.map(canonicalLocale).filter((x): x is string => x !== null)
    : detectBrowserLocales();
  if (!browserLocales.length) browserLocales = ["en"];

  const search = opts.search ?? (typeof location !== "undefined" ? location.search : "");
  const queryLang = new URLSearchParams(search).get("lang")?.trim() ?? null;
  const savedLang = opts.saved !== undefined ? opts.saved : pref("lang");

  if (queryLang !== null) {
    if (queryLang.toLowerCase() === "auto" || queryLang === "") {
      state = computeState("auto", null);
    } else {
      const canon = canonicalLocale(queryLang);
      state = canon ? computeState("manual", canon) : computeState("auto", null);
    }
  } else if (savedLang) {
    const canon = canonicalLocale(savedLang);
    state = canon ? computeState("manual", canon) : computeState("auto", null);
  } else {
    state = computeState("auto", null);
  }
  notify();
  return state;
}

export function localeState(): LocaleState {
  return state;
}

export function browserDefaultLocale(): string {
  return browserLocales[0] ?? "en";
}

export function availableLocales(): readonly LocalePack[] {
  return [...packs.values()];
}

export function setLocale(
  tag: string | null,
  opts: { persist?: boolean } = {},
): LocaleState {
  const persist = opts.persist ?? true;
  if (!tag || tag.trim().toLowerCase() === "auto") {
    if (persist) setPref("lang", null);
    state = computeState("auto", null);
    notify();
    return state;
  }
  const canon = canonicalLocale(tag);
  if (!canon) return state;
  if (persist) setPref("lang", canon);
  state = computeState("manual", canon);
  notify();
  return state;
}

export function registerLocale(
  tag: string,
  messages: Partial<Messages>,
  meta: { endonym?: string; dir?: "ltr" | "rtl" } = {},
): LocalePack | null {
  const canon = canonicalLocale(tag);
  if (!canon) return null;
  const base = packs.get("en")!.messages;
  const pack: LocalePack = {
    tag: canon,
    endonym: meta.endonym ?? languageEndonym(canon),
    dir: meta.dir ?? (isRtlLocale(canon) ? "rtl" : "ltr"),
    messages: { ...base, ...messages },
  };
  packs.set(canon, pack);
  const next = computeState(state.mode, state.mode === "manual" ? state.requestedLocale : null);
  if (next.uiLocale !== state.uiLocale || next.dir !== state.dir || canon === state.uiLocale) {
    state = next;
    notify();
  }
  return pack;
}

function makeUnbundledOption(tag: string): HTMLOptionElement {
  const opt = document.createElement("option");
  opt.value = tag;
  const endonym = languageEndonym(tag);
  opt.textContent = endonym === tag ? tag : `${endonym} (${tag})`;
  return opt;
}

export function populateLanguageSelect(select: HTMLSelectElement): void {
  const autoOption = document.createElement("option");
  autoOption.value = "auto";
  autoOption.textContent = t("panel.languageAuto", {
    name: languageEndonym(browserDefaultLocale()),
  });

  const options: HTMLOptionElement[] = [autoOption];
  const seen = new Set<string>();
  for (const pack of availableLocales()) {
    seen.add(pack.tag.toLowerCase());
    const opt = document.createElement("option");
    opt.value = pack.tag;
    opt.textContent = pack.endonym;
    options.push(opt);
  }

  if (state.mode === "manual" && !seen.has(state.requestedLocale.toLowerCase())) {
    options.push(makeUnbundledOption(state.requestedLocale));
  }

  select.replaceChildren(...options);
  select.setAttribute("aria-label", t("panel.languageAria"));
  const activeValue = state.mode === "auto"
    ? "auto"
    : seen.has(state.requestedLocale.toLowerCase())
    ? [...packs.values()].find((p) => p.tag.toLowerCase() === state.requestedLocale.toLowerCase())
      ?.tag ?? state.requestedLocale
    : seen.has(state.uiLocale.toLowerCase()) &&
        baseLanguage(state.requestedLocale) === baseLanguage(state.uiLocale)
    ? state.uiLocale
    : state.requestedLocale;

  if (!options.some((o) => o.value === activeValue)) {
    select.append(makeUnbundledOption(state.requestedLocale));
    select.value = state.requestedLocale;
  } else {
    select.value = activeValue;
  }
}

export function onLocaleChange(cb: (state: LocaleState) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function bidiIsolate(value: string | number): string {
  const clean = String(value).replace(BIDI_CONTROL_RE, "");
  return `${FSI}${clean}${PDI}`;
}

export function bdi(text: string | number, dir: "auto" | "ltr" | "rtl" = "auto"): HTMLElement {
  const el = document.createElement("bdi");
  if (dir !== "auto") el.dir = dir;
  el.textContent = String(text);
  return el;
}

export function isRtlPack(locale = state.uiLocale): boolean {
  const pack = packs.get(locale) ?? packs.get(matchLocale([locale]) ?? "en") ?? packs.get("en")!;
  return pack.dir === "rtl";
}

function interpolate(template: string, params?: Params, isolate = false): string {
  if (!params) return template;
  return template.replace(
    /\{(\w+)\}/g,
    (match, key) => {
      if (!Object.prototype.hasOwnProperty.call(params, key)) return match;
      const raw = params[key];
      return isolate ? bidiIsolate(raw) : String(raw);
    },
  );
}

export function t(key: MessageKey, params?: Params, locale = state.uiLocale): string {
  const pack = packs.get(locale) ?? packs.get(matchLocale([locale]) ?? "en") ?? packs.get("en")!;
  const template = pack.messages[key] ?? packs.get("en")!.messages[key];
  const isolate = pack.dir === "rtl" && !RAW_COPY_KEYS.has(key);
  return interpolate(template, params, isolate);
}

export function tPlural(
  oneKey: MessageKey,
  otherKey: MessageKey,
  count: number,
  params: Params = {},
  locale = state.uiLocale,
): string {
  let category: Intl.LDMLPluralRule = count === 1 ? "one" : "other";
  try {
    category = new Intl.PluralRules(locale).select(count);
  } catch {
    void 0;
  }
  const key = category === "one" ? oneKey : otherKey;
  return t(key, { count, ...params }, locale);
}

export function languageDisplayName(tag: string, inLocale = state.uiLocale): string {
  const canon = canonicalLocale(tag) ?? tag;
  try {
    const name = new Intl.DisplayNames([inLocale], { type: "language" }).of(canon);
    if (name) return name;
  } catch {
    void 0;
  }
  return packs.get(canon)?.endonym ?? canon;
}

export function languageEndonym(tag: string): string {
  const canon = canonicalLocale(tag) ?? tag;
  const direct = packs.get(canon);
  if (direct) return direct.endonym;
  try {
    const name = new Intl.DisplayNames([canon], { type: "language" }).of(canon);
    if (name) return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    void 0;
  }
  return canon;
}

export function formatDateTime(ms: number, locale = state.requestedLocale): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function agentPrompt(locale = state.requestedLocale): string {
  const canon = canonicalLocale(locale) ?? "en";
  const direct = matchLocale([canon], [...packs.keys()], null);
  if (direct === "en") return packs.get("en")!.messages["connect.agentPrompt"];
  if (direct !== null) return packs.get(direct)!.messages["connect.agentPrompt"];
  const langName = languageDisplayName(baseLanguage(canon), "en");
  const suffix = t("connect.agentLanguageSuffix", { language: langName, locale: canon }, "en");
  return `${packs.get("en")!.messages["connect.agentPrompt"]} ${suffix}`;
}

export function agentCloudHook(url: string, locale = state.requestedLocale): string {
  const canon = canonicalLocale(locale) ?? "en";
  const direct = matchLocale([canon], [...packs.keys()], null);
  if (direct === "en") return t("connect.agentCloudHook", { url }, "en");
  if (direct !== null) return t("connect.agentCloudHook", { url }, direct);
  const langName = languageDisplayName(baseLanguage(canon), "en");
  const suffix = t("connect.agentLanguageSuffix", { language: langName, locale: canon }, "en");
  return `${t("connect.agentCloudHook", { url }, "en")} ${suffix}`;
}

export function localizeWorkerMessage(text: string): string {
  if (state.uiLocale === "en") return text;
  const exactKey = EXACT_WORKER_MESSAGES[text];
  if (exactKey) return t(exactKey);
  let m = text.match(
    /^All (\d+) world slots are full, so seed (-?\d+) didn't start a new world\. Delete one under worlds, then try again\.(.*)$/,
  );
  if (m) {
    const rest = m[3].trim();
    const base = t("worker.slotsFullSeed", { slots: m[1], seed: m[2] });
    return rest ? `${base} ${localizeWorkerMessage(rest)}` : base;
  }
  m = text.match(/^World slot (\d+) wasn't opened: (.*) This island won't be saved\.$/);
  if (m) return t("worker.slotNotOpened", { slot: m[1], why: m[2] });
  m = text.match(/^All (\d+) slots are full\. Delete one first\.$/);
  if (m) return t("worker.allSlotsFull", { slots: m[1] });
  return text;
}

export function applyDocumentLocale(): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = state.uiLocale;
  document.documentElement.dir = state.dir;
  document.title = t("meta.title");
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.setAttribute("content", t("meta.description"));

  for (const el of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = el.dataset.i18n as MessageKey | undefined;
    if (key && key in packs.get("en")!.messages) {
      el.textContent = t(key);
    }
  }
}
