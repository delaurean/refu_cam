import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { isAdmin } from "@/lib/auth";
import { addPhoto, clientIp, getEvent, listPhotos, rateLimit } from "@/lib/db";
import { errorResponse, getFiles } from "@/lib/store";
import type { Photo } from "@/lib/types";
import { cleanFilter, cleanName, parseEvent, sniffImage } from "@/lib/validate";

const MAX_PHOTO = 4 * 1024 * 1024; // Vercel corta las peticiones de más de 4,5 MB
const MAX_THUMB = 600 * 1024;

// Fotos de un evento.
// - Público (player): solo las visibles, con los ajustes del player.
// - Álbum (?k=llave): solo las visibles, si la llave es la del evento.
// - Admin con sesión y ?all=1: todas (el player nunca pide all, aunque esté en el ordenador del admin).
export async function GET(req: NextRequest) {
  await connection();
  const q = req.nextUrl.searchParams;
  const event = parseEvent(q.get("event"));
  if (!event) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    const ev = await getEvent(event);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    const key = q.get("k");
    if (key !== null && key !== ev.albumKey) {
      return Response.json({ error: "El enlace del álbum no es válido" }, { status: 403 });
    }
    const all = await listPhotos(event);
    const items = q.get("all") === "1" && isAdmin(req) ? all : all.filter((p) => p.status === "visible");
    return Response.json(
      { event: { id: ev.id, name: ev.name, player: ev.player, logo: ev.logo }, items },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}

// Subir una foto (multipart: event, name, filter, w, h, photo, thumb). Ya viene con filtro y logo.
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
  const filter = cleanFilter(form.get("filter")) ?? "natural";
  const w = Math.round(Number(form.get("w")));
  const h = Math.round(Number(form.get("h")));
  const photo = form.get("photo");
  const thumb = form.get("thumb");
  if (!(photo instanceof Blob) || !(thumb instanceof Blob)) {
    return Response.json({ error: "Falta la foto" }, { status: 400 });
  }
  if (photo.size > MAX_PHOTO || thumb.size > MAX_THUMB) {
    return Response.json({ error: "La foto pesa demasiado" }, { status: 413 });
  }
  if (!(w > 0 && h > 0 && w <= 8000 && h <= 8000)) {
    return Response.json({ error: "Tamaño de foto no válido" }, { status: 400 });
  }
  const photoBuf = new Uint8Array(await photo.arrayBuffer());
  const thumbBuf = new Uint8Array(await thumb.arrayBuffer());
  if (sniffImage(photoBuf) !== "image/jpeg" || sniffImage(thumbBuf) !== "image/jpeg") {
    return Response.json({ error: "La foto tiene que ser JPEG" }, { status: 400 });
  }

  try {
    const ev = await getEvent(event);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    if (!ev.open) return Response.json({ error: "Este evento ya no acepta fotos" }, { status: 403 });
    // una red de salón puede tener a muchos invitados detrás de la misma IP: límite generoso
    if (!(await rateLimit(`post:${event}:${clientIp(req)}`, 120, 600))) {
      return Response.json({ error: "Demasiadas fotos seguidas, espera un poco" }, { status: 429 });
    }
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const files = getFiles();
    const [url, thumbUrl] = await Promise.all([
      files.put(`events/${event}/${id}.jpg`, photoBuf, "image/jpeg"),
      files.put(`events/${event}/${id}-t.jpg`, thumbBuf, "image/jpeg"),
    ]);
    const p: Photo = {
      id,
      event,
      name,
      createdAt: Date.now(),
      status: "visible", // post-moderación: sale directo y el admin la puede ocultar
      filter,
      w,
      h,
      url,
      thumbUrl,
    };
    await addPhoto(p);
    return Response.json({ item: p }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
