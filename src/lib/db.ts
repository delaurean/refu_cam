// Operaciones de la app sobre el almacenamiento.
import { getFiles, getKV } from "./store";
import { RESERVED_SLUGS, type Contact, type EventConfig, type Photo, type Status } from "./types";
import { cleanSlug, normalizeEvent, slugify } from "./validate";

const EVENTS = "rc:events";
const SLUGS = "rc:slugs"; // dirección corta → id del evento
const photosKey = (event: string) => `rc:${event}:photos`;
const contactsKey = (event: string) => `rc:${event}:contacts`;
const verKey = (event: string) => `rc:${event}:ver`;

// ---------- Versión ----------
// Cada cambio (foto nueva, oculta, borrada o ajustes) sube un número. El player y el admin
// preguntan "¿sigue siendo la versión N?" y solo descargan la lista cuando cambia:
// así cada consulta cuesta 1 comando pequeño en vez de la lista entera.

export async function getVersion(event: string): Promise<number> {
  return Number(await getKV().get<number>(verKey(event))) || 0;
}

const bump = (event: string) => getKV().bump(verKey(event));

// ---------- Eventos ----------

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

/** Busca un evento por su id o por su dirección corta (/refu). */
export async function resolveEvent(ref: string): Promise<EventConfig | null> {
  const byId = await getEvent(ref);
  if (byId) return byId;
  const id = await getKV().hget<string>(SLUGS, ref);
  if (id) return getEvent(String(id));
  // eventos creados antes de las direcciones cortas: la dirección sale de su nombre
  const legacy = (await listEvents()).find((e) => !e.slug && slugify(e.name) === ref);
  return legacy ? ensureSlug(legacy) : null;
}

/** Le da una dirección corta libre a un evento que no la tiene (a partir de su nombre). */
export async function ensureSlug(e: EventConfig): Promise<EventConfig> {
  if (e.slug) return e;
  const base = cleanSlug(e.name) ?? "evento";
  for (let i = 1; i < 50; i++) {
    const candidate = i === 1 ? base : `${base}-${i}`;
    if (RESERVED_SLUGS.includes(candidate)) continue;
    const owner = await getKV().hget<string>(SLUGS, candidate);
    if (!owner || String(owner) === e.id) {
      const next = { ...e, slug: candidate };
      await getKV().hset(SLUGS, candidate, e.id);
      await saveEvent(next);
      return next;
    }
  }
  return e;
}

/** Cambia la dirección corta. Devuelve false si ya la usa otro evento. */
export async function setSlug(e: EventConfig, slug: string): Promise<boolean> {
  if (slug === e.slug) return true;
  const kv = getKV();
  const owner = await kv.hget<string>(SLUGS, slug);
  if (owner && String(owner) !== e.id) return false;
  await kv.hset(SLUGS, slug, e.id);
  if (e.slug) await kv.hdel(SLUGS, e.slug);
  e.slug = slug;
  return true;
}

export async function saveEvent(e: EventConfig): Promise<void> {
  await getKV().hset(EVENTS, e.id, e);
  await bump(e.id);
}

/** Borra el evento, todas sus fotos, los contactos del sorteo y sus archivos. */
export async function deleteEvent(id: string): Promise<void> {
  const [e, photos] = await Promise.all([getEvent(id), listPhotos(id)]);
  const urls = new Set(photos.flatMap((p) => [p.url, p.thumbUrl]));
  if (e?.logo.url) urls.add(e.logo.url);
  await getFiles().remove([...urls]);
  const kv = getKV();
  await kv.del(photosKey(id));
  await kv.del(contactsKey(id));
  await kv.del(verKey(id));
  if (e?.slug) await kv.hdel(SLUGS, e.slug);
  await kv.hdel(EVENTS, id);
}

// ---------- Fotos ----------

export async function listPhotos(event: string): Promise<Photo[]> {
  const all = await getKV().hgetall<Photo>(photosKey(event));
  return Object.values(all).sort((a, b) => a.createdAt - b.createdAt);
}

export async function addPhoto(p: Photo, contact?: Contact): Promise<void> {
  await getKV().hset(photosKey(p.event), p.id, p);
  if (contact) await getKV().hset(contactsKey(p.event), contact.id, contact);
  await bump(p.event);
}

export async function setPhotoStatus(event: string, id: string, status: Status): Promise<Photo | null> {
  const kv = getKV();
  const p = await kv.hget<Photo>(photosKey(event), id);
  if (!p) return null;
  const next = { ...p, status };
  await kv.hset(photosKey(event), id, next);
  await bump(event);
  return next;
}

export async function removePhoto(event: string, id: string): Promise<boolean> {
  const kv = getKV();
  const p = await kv.hget<Photo>(photosKey(event), id);
  if (!p) return false;
  await getFiles().remove([...new Set([p.url, p.thumbUrl])]);
  await kv.hdel(photosKey(event), id);
  await kv.hdel(contactsKey(event), id); // una foto borrada tampoco participa en el sorteo
  await bump(event);
  return true;
}

// ---------- Sorteo ----------

export async function listContacts(event: string): Promise<Contact[]> {
  const all = await getKV().hgetall<Contact>(contactsKey(event));
  return Object.values(all).sort((a, b) => a.createdAt - b.createdAt);
}

// ---------- Varios ----------

/** true si se permite la acción (máx `max` por ventana de `windowSec`). */
export async function rateLimit(key: string, max: number, windowSec: number): Promise<boolean> {
  return (await getKV().incr(`rc:rl:${key}`, windowSec)) <= max;
}

export const clientIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
