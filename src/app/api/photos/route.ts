import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { isAdmin } from "@/lib/auth";
import { addPhoto, clientIp, getEvent, getVersion, listPhotos, rateLimit } from "@/lib/db";
import { errorResponse, getFiles } from "@/lib/store";
import type { Contact, Photo } from "@/lib/types";
import { cleanEmail, cleanFilter, cleanName, parseEvent, sniffImage } from "@/lib/validate";

const MAX_PHOTO = 4 * 1024 * 1024; // Vercel corta las peticiones de más de 4,5 MB

// Fotos de un evento.
// - Público (player): solo las visibles, con los ajustes del player.
// - Álbum (?k=llave): solo las visibles, si la llave es la del evento.
// - Admin con sesión y ?all=1: todas (el player nunca pide all, aunque esté en el ordenador del admin).
// Con ?v=<versión> y sin cambios desde entonces responde solo { unchanged: true }:
// 1 comando de la base de datos y unos bytes en vez de la lista entera.
export async function GET(req: NextRequest) {
  await connection();
  const q = req.nextUrl.searchParams;
  const event = parseEvent(q.get("event"));
  if (!event) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    const ver = await getVersion(event);
    const headers = { "Cache-Control": "no-store" };
    if (q.get("v") !== null && q.get("k") === null && q.get("v") === String(ver)) {
      return Response.json({ unchanged: true, ver }, { headers });
    }
    const ev = await getEvent(event);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    const key = q.get("k");
    if (key !== null && key !== ev.albumKey) {
      return Response.json({ error: "El enlace del álbum no es válido" }, { status: 403 });
    }
    const all = await listPhotos(event);
    const items = q.get("all") === "1" && isAdmin(req) ? all : all.filter((p) => p.status === "visible");
    return Response.json({ event: { id: ev.id, name: ev.name, player: ev.player, logo: ev.logo, colors: ev.colors }, items, ver }, { headers });
  } catch (e) {
    return errorResponse(e);
  }
}

// Subir una foto (multipart: event, name, email, device, filter, w, h, photo). Ya viene con filtro y logo.
// Se guarda un solo archivo por foto (sin miniatura aparte): la mitad de operaciones del almacenamiento gratuito.
export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Envío no válido" }, { status: 400 });
  }
  const event = parseEvent(form.get("event"));
  if (!event) return Response.json({ error: "Evento no válido" }, { status: 400 });
  const name = cleanName(form.get("name"));
  const email = cleanEmail(form.get("email"));
  const device = String(form.get("device") ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 24) || "sin-id";
  const filter = cleanFilter(form.get("filter")) ?? "natural";
  const w = Math.round(Number(form.get("w")));
  const h = Math.round(Number(form.get("h")));
  const photo = form.get("photo");
  if (!(photo instanceof Blob)) return Response.json({ error: "Falta la foto" }, { status: 400 });
  if (photo.size > MAX_PHOTO) return Response.json({ error: "La foto pesa demasiado" }, { status: 413 });
  if (!(w > 0 && h > 0 && w <= 8000 && h <= 8000)) {
    return Response.json({ error: "Tamaño de foto no válido" }, { status: 400 });
  }
  const photoBuf = new Uint8Array(await photo.arrayBuffer());
  if (sniffImage(photoBuf) !== "image/jpeg") {
    return Response.json({ error: "La foto tiene que ser JPEG" }, { status: 400 });
  }

  try {
    const ev = await getEvent(event);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    if (!ev.open) return Response.json({ error: "Este evento ya no acepta fotos" }, { status: 403 });
    // En un salón todos los invitados salen a internet por la misma IP del wifi: el límite por IP
    // es muy alto y el que frena de verdad es el de cada móvil.
    const [perDevice, perIp] = await Promise.all([
      rateLimit(`post:${event}:dev:${device}`, 30, 600),
      rateLimit(`post:${event}:ip:${clientIp(req)}`, 1500, 600),
    ]);
    if (!perDevice || !perIp) {
      return Response.json({ error: "Demasiadas fotos seguidas, espera un poco" }, { status: 429 });
    }
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const url = await getFiles().put(`events/${event}/${id}.jpg`, photoBuf, "image/jpeg");
    const createdAt = Date.now();
    const p: Photo = {
      id,
      event,
      name,
      createdAt,
      status: "visible", // post-moderación: sale directo y el admin la puede ocultar
      filter,
      w,
      h,
      url,
      thumbUrl: url,
    };
    // el email solo se guarda aparte, para el sorteo: nunca va en la lista pública de fotos
    const contact: Contact | undefined = email ? { id, name, email, createdAt } : undefined;
    await addPhoto(p, contact);
    return Response.json({ item: p }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
