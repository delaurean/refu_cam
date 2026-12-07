import {
  DEFAULT_FILTERS,
  DEFAULT_LOGO,
  DEFAULT_PLAYER,
  DEFAULT_RAINBOW_SPEED,
  DEFAULT_CAMERA_LOGO,
  type CameraLogo,
  type CameraLogoPos,
  DEFAULT_COLORS,
  type EventColors,
  EVENT_RE,
  FILTERS,
  RESERVED_SLUGS,
  SLUG_RE,
  type EventConfig,
  type FilterId,
  type LogoPos,
  type LogoSettings,
  type PlayerMode,
  type PlayerSettings,
} from "./types";

const clamp = (v: unknown, min: number, max: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

export function parseEvent(v: unknown): string | null {
  return typeof v === "string" && EVENT_RE.test(v) ? v : null;
}

export function cleanName(v: unknown, max = 40): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function cleanFilter(v: unknown): FilterId | null {
  return FILTERS.some((f) => f.id === v) ? (v as FilterId) : null;
}

export function cleanFilters(v: unknown): FilterId[] {
  if (!Array.isArray(v)) return [...DEFAULT_FILTERS];
  const list = FILTERS.map((f) => f.id).filter((id) => v.includes(id));
  return list.length ? list : [...DEFAULT_FILTERS];
}

const MODES: PlayerMode[] = ["single", "mosaic", "fall", "fly"];
const POSITIONS: LogoPos[] = ["br", "bl", "tr", "tl", "bc"];

export function cleanPlayer(v: unknown, base: PlayerSettings = DEFAULT_PLAYER): PlayerSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    mode: MODES.includes(o.mode as PlayerMode) ? (o.mode as PlayerMode) : base.mode,
    seconds: Math.round(clamp(o.seconds, 0.1, 60, base.seconds) * 10) / 10,
    names: typeof o.names === "boolean" ? o.names : base.names,
    newFirst: typeof o.newFirst === "boolean" ? o.newFirst : base.newFirst,
    fallSpeed: Math.round(clamp(o.fallSpeed, 0.25, 4, base.fallSpeed ?? 1) * 100) / 100,
    showLogo: typeof o.showLogo === "boolean" ? o.showLogo : (base.showLogo ?? true),
    logoEvery: Math.round(clamp(o.logoEvery, 3, 200, base.logoEvery ?? 25)),
  };
}

export function cleanLogo(v: unknown, base: LogoSettings = DEFAULT_LOGO): LogoSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    url: base.url, // la URL solo cambia al subir o quitar el logo
    pos: POSITIONS.includes(o.pos as LogoPos) ? (o.pos as LogoPos) : base.pos,
    size: Math.round(clamp(o.size, 5, 60, base.size)),
    inPhoto: typeof o.inPhoto === "boolean" ? o.inPhoto : base.inPhoto,
    camera: cleanCameraLogo(o.camera, base.camera ?? DEFAULT_CAMERA_LOGO),
  };
}

const CAMERA_POSITIONS: CameraLogoPos[] = ["tl", "tc", "tr"];

export function cleanCameraLogo(v: unknown, base: CameraLogo = DEFAULT_CAMERA_LOGO): CameraLogo {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    show: typeof o.show === "boolean" ? o.show : base.show,
    pos: CAMERA_POSITIONS.includes(o.pos as CameraLogoPos) ? (o.pos as CameraLogoPos) : base.pos,
    size: Math.round(clamp(o.size, 20, 200, base.size)),
  };
}

/** Aplica un cambio parcial del admin sobre la configuración actual del evento. */
export function patchEvent(cur: EventConfig, body: Record<string, unknown>): EventConfig {
  const name = cleanName(body.name, 60);
  return {
    ...cur,
    name: name || cur.name,
    open: typeof body.open === "boolean" ? body.open : cur.open,
    filters: body.filters !== undefined ? cleanFilters(body.filters) : cur.filters,
    logo: body.logo !== undefined ? cleanLogo(body.logo, cur.logo) : cur.logo,
    player: body.player !== undefined ? cleanPlayer(body.player, cur.player) : cur.player,
    colors: body.colors !== undefined ? cleanColors(body.colors, cur.colors) : cur.colors,
    rainbowSpeed: body.rainbowSpeed !== undefined ? Math.round(clamp(body.rainbowSpeed, 0, 3, cur.rainbowSpeed) * 100) / 100 : cur.rainbowSpeed,
  };
}

/** Rellena campos que falten (eventos guardados con una versión anterior). */
export function normalizeEvent(e: EventConfig): EventConfig {
  return {
    ...e,
    open: e.open ?? true,
    filters: cleanFilters(e.filters),
    logo: { ...DEFAULT_LOGO, url: e.logo?.url ?? null, pos: e.logo?.pos ?? DEFAULT_LOGO.pos, size: e.logo?.size ?? DEFAULT_LOGO.size, inPhoto: e.logo?.inPhoto ?? DEFAULT_LOGO.inPhoto, camera: cleanCameraLogo(e.logo?.camera) },
    player: cleanPlayer(e.player),
    slug: e.slug ?? null,
    rainbowSpeed: Math.round(clamp(e.rainbowSpeed, 0, 3, DEFAULT_RAINBOW_SPEED) * 100) / 100,
    colors: cleanColors(e.colors),
  };
}

/** Dirección corta válida (en minúsculas, sin acentos) o null. */
export function cleanSlug(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = slugify(v).slice(0, 40).replace(/-+$/g, "");
  return SLUG_RE.test(s) && !RESERVED_SLUGS.includes(s) ? s : null;
}

export function cleanEmail(v: unknown): string {
  if (typeof v !== "string") return "";
  const e = v.trim().toLowerCase().slice(0, 120);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : "";
}

export function slugify(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "evento"
  );
}

export const randomKey = (len = 10) => {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
};

/** ¿Los bytes empiezan como un JPEG / PNG / WebP? */
export function sniffImage(buf: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45)
    return "image/webp";
  return null;
}

const HEX_RE = /^#[0-9a-f]{6}$/;

/** Colores de fondo: solo #rrggbb; lo que no valga se queda como estaba. */
export function cleanColors(v: unknown, base: EventColors = DEFAULT_COLORS): EventColors {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const pick = (k: keyof EventColors) => {
    const c = typeof o[k] === "string" ? (o[k] as string).trim().toLowerCase() : "";
    return HEX_RE.test(c) ? c : base[k];
  };
  return { player: pick("player"), camera: pick("camera"), admin: pick("admin") };
}
