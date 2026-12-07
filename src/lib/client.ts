"use client";
import type { Contact, EventColors, EventConfig, LogoSettings, Photo, PlayerSettings, PublicEvent, Status } from "./types";
import { EVENT_RE, RESERVED_SLUGS } from "./types";

/** Error de una petición con su código HTTP y el mensaje del servidor. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message?: string) {
    super(message || `Error ${status}`);
    this.status = status;
  }
}

async function json<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, data.error);
  return data as T;
}

export function readEvent(): string | null {
  const e = new URLSearchParams(window.location.search).get("e");
  return e && EVENT_RE.test(e) ? e : null;
}

/** Evento de la web del invitado: ?e=<id> o la dirección corta /<nombre>. */
export function readGuestEvent(): string | null {
  const fromQuery = readEvent();
  if (fromQuery) return fromQuery;
  const first = decodeURIComponent(window.location.pathname.split("/")[1] ?? "").toLowerCase();
  return first && EVENT_RE.test(first) && !RESERVED_SLUGS.includes(first) ? first : null;
}

/** Identificador al azar de este móvil u ordenador (para el límite de fotos por dispositivo). */
export function deviceId(): string {
  let id = read<string>("rc:device", "");
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 18);
    write("rc:device", id);
  }
  return id;
}

export const fetchEvent = <T extends PublicEvent = PublicEvent>(id: string) =>
  fetch(`/api/events/${id}`, { cache: "no-store" })
    .then((r) => json<{ event: T }>(r))
    .then((d) => d.event);

export type PhotoList = {
  event: { id: string; name: string; player: PlayerSettings; logo: LogoSettings; colors?: EventColors };
  items: Photo[];
};

export type PhotoPoll =
  | ({ unchanged?: false; ver: number } & PhotoList & { offline: boolean })
  | { unchanged: true; ver: number; offline: boolean };

/**
 * Pide la lista de fotos. Con `ver` (la versión que ya se tiene) el servidor responde
 * { unchanged: true } si no hubo cambios, sin mandar la lista otra vez.
 */
export async function pollPhotos(
  event: string,
  opts: { key?: string; timeout?: number; player?: boolean; all?: boolean; ver?: number | null } = {},
): Promise<PhotoPoll> {
  const q = new URLSearchParams({ event });
  if (opts.key) q.set("k", opts.key);
  if (opts.player) q.set("src", "player"); // el Service Worker solo guarda esta lista para ir sin wifi
  if (opts.all) q.set("all", "1"); // solo el admin: incluye las ocultas
  if (opts.ver !== null && opts.ver !== undefined) q.set("v", String(opts.ver));
  const res = await fetch(`/api/photos?${q}`, { cache: "no-store", signal: AbortSignal.timeout(opts.timeout ?? 8000) });
  // respuesta servida por el Service Worker desde caché = sin conexión
  const offline = !!res.headers.get("X-RC-Offline");
  const data = await json<PhotoPoll>(res);
  return { ...data, offline } as PhotoPoll;
}

/** La lista completa (álbum). */
export async function fetchPhotos(event: string, opts: { key?: string; timeout?: number } = {}): Promise<PhotoList> {
  const r = await pollPhotos(event, opts);
  if (r.unchanged) throw new Error("respuesta inesperada");
  return r;
}

export const fetchContacts = (event: string) =>
  fetch(`/api/events/${event}/contacts`, { cache: "no-store" })
    .then((r) => json<{ contacts: Contact[] }>(r))
    .then((d) => d.contacts);

// ---------- Admin ----------

export type AdminEvent = EventConfig & { photoCount?: number };

export const listEvents = () =>
  fetch("/api/events", { cache: "no-store" })
    .then((r) => json<{ events: AdminEvent[] }>(r))
    .then((d) => d.events);

export const createEvent = (name: string) =>
  fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) })
    .then((r) => json<{ event: EventConfig }>(r))
    .then((d) => d.event);

export const updateEvent = (id: string, patch: Record<string, unknown>) =>
  fetch(`/api/events/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) })
    .then((r) => json<{ event: EventConfig }>(r))
    .then((d) => d.event);

export const deleteEvent = (id: string) => fetch(`/api/events/${id}`, { method: "DELETE" }).then((r) => json(r));

export const uploadLogo = (id: string, file: Blob) =>
  fetch(`/api/events/${id}/logo`, { method: "PUT", body: file })
    .then((r) => json<{ event: EventConfig }>(r))
    .then((d) => d.event);

export const removeLogo = (id: string) =>
  fetch(`/api/events/${id}/logo`, { method: "DELETE" })
    .then((r) => json<{ event: EventConfig }>(r))
    .then((d) => d.event);

export const setPhotoStatus = (event: string, id: string, status: Status) =>
  fetch(`/api/photos/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, status }),
  }).then((r) => json<{ item: Photo }>(r));

export const deletePhoto = (event: string, id: string) =>
  fetch(`/api/photos/${id}?event=${event}`, { method: "DELETE" }).then((r) => json(r));

// ---------- Utilidades ----------

/** URL del logo servida desde nuestro dominio (sin problemas de CORS al quemarlo en la foto). */
export const logoSrc = (event: string, logo: LogoSettings) =>
  logo.url ? `/api/events/${event}/logo?v=${encodeURIComponent(logo.url.slice(-24))}` : null;

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar la imagen"));
    img.src = src;
  });
}

export const canvasToBlob = (cv: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo generar la imagen"))), type, quality),
  );

export function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `hace ${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(ts).toLocaleDateString("es");
}

/** Dibuja el logo en una esquina de la foto, con una sombra suave para que se lea sobre cualquier fondo. */
export function drawLogo(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, logo: LogoSettings) {
  const short = Math.min(w, h);
  const lw = (short * logo.size) / 100;
  const lh = (lw * img.naturalHeight) / img.naturalWidth;
  const m = short * 0.045;
  let x = w - m - lw;
  let y = h - m - lh;
  if (logo.pos === "bl" || logo.pos === "tl") x = m;
  if (logo.pos === "bc") x = (w - lw) / 2;
  if (logo.pos === "tr" || logo.pos === "tl") y = m;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = short * 0.012;
  ctx.drawImage(img, x, y, lw, lh);
  ctx.restore();
}
