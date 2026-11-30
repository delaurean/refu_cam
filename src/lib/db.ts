// Operaciones de la app sobre el almacenamiento.
import { getFiles, getKV } from "./store";
import type { EventConfig, Photo, Status } from "./types";
import { normalizeEvent } from "./validate";

const EVENTS = "rc:events";
const photosKey = (event: string) => `rc:${event}:photos`;

export async function listEvents(): Promise<EventConfig[]> {
  const all = await getKV().hgetall<EventConfig>(EVENTS);
  return Object.values(all)
    .map(normalizeEvent)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getEvent(id: string): Promise<EventConfig | null> {
  const e = await getKV().hget<EventConfig>(EVENTS, id);
  return e ? normalizeEvent(e) : null;
}

export async function saveEvent(e: EventConfig): Promise<void> {
  await getKV().hset(EVENTS, e.id, e);
}

/** Borra el evento, todas sus fotos y sus archivos. */
export async function deleteEvent(id: string): Promise<void> {
  const [e, photos] = await Promise.all([getEvent(id), listPhotos(id)]);
  const urls = photos.flatMap((p) => [p.url, p.thumbUrl]);
  if (e?.logo.url) urls.push(e.logo.url);
  await getFiles().remove(urls);
  const kv = getKV();
  await kv.del(photosKey(id));
  await kv.hdel(EVENTS, id);
}

export async function listPhotos(event: string): Promise<Photo[]> {
  const all = await getKV().hgetall<Photo>(photosKey(event));
  return Object.values(all).sort((a, b) => a.createdAt - b.createdAt);
}

export async function addPhoto(p: Photo): Promise<void> {
  await getKV().hset(photosKey(p.event), p.id, p);
}

export async function setPhotoStatus(event: string, id: string, status: Status): Promise<Photo | null> {
  const kv = getKV();
  const p = await kv.hget<Photo>(photosKey(event), id);
  if (!p) return null;
  const next = { ...p, status };
  await kv.hset(photosKey(event), id, next);
  return next;
}

export async function removePhoto(event: string, id: string): Promise<boolean> {
  const kv = getKV();
  const p = await kv.hget<Photo>(photosKey(event), id);
  if (!p) return false;
  await getFiles().remove([p.url, p.thumbUrl]);
  await kv.hdel(photosKey(event), id);
  return true;
}

/** true si se permite la acción (máx `max` por ventana de `windowSec`). */
export async function rateLimit(key: string, max: number, windowSec: number): Promise<boolean> {
  return (await getKV().incr(`rc:rl:${key}`, windowSec)) <= max;
}

export const clientIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
