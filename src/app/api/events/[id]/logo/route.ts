import type { NextRequest } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { getEvent, saveEvent } from "@/lib/db";
import { errorResponse, getFiles } from "@/lib/store";
import { parseEvent, sniffImage } from "@/lib/validate";

const MAX = 3 * 1024 * 1024;

// El logo servido desde nuestro dominio: así el navegador puede quemarlo en la foto sin
// problemas de CORS (la URL lleva ?v= y cambia cuando se sube otro logo).
export async function GET(req: NextRequest, ctx: RouteContext<"/api/events/[id]/logo">) {
  const id = parseEvent((await ctx.params).id);
  if (!id) return new Response("Evento no válido", { status: 400 });
  try {
    const ev = await getEvent(id);
    if (!ev?.logo.url) return new Response("Sin logo", { status: 404 });
    const up = await fetch(new URL(ev.logo.url, req.url));
    if (!up.ok) return new Response("Sin logo", { status: 404 });
    return new Response(up.body, {
      headers: {
        "Content-Type": up.headers.get("Content-Type") ?? "image/png",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}

// Subir el logo del cliente (PNG/JPEG/WebP en el cuerpo de la petición).
export async function PUT(req: NextRequest, ctx: RouteContext<"/api/events/[id]/logo">) {
  if (!isAdmin(req)) return unauthorized();
  const id = parseEvent((await ctx.params).id);
  if (!id) return Response.json({ error: "Evento no válido" }, { status: 400 });
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length > MAX) return Response.json({ error: "El logo pesa demasiado (máx. 3 MB)" }, { status: 413 });
  const type = sniffImage(buf);
  if (!type) return Response.json({ error: "El logo tiene que ser PNG, JPEG o WebP" }, { status: 400 });
  try {
    const ev = await getEvent(id);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    const files = getFiles();
    const ext = type.split("/")[1].replace("jpeg", "jpg");
    const url = await files.put(`events/${id}/logo.${ext}`, buf, type);
    if (ev.logo.url) await files.remove([ev.logo.url]);
    const next = { ...ev, logo: { ...ev.logo, url } };
    await saveEvent(next);
    return Response.json({ event: next });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/events/[id]/logo">) {
  if (!isAdmin(req)) return unauthorized();
  const id = parseEvent((await ctx.params).id);
  if (!id) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    const ev = await getEvent(id);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    if (ev.logo.url) await getFiles().remove([ev.logo.url]);
    const next = { ...ev, logo: { ...ev.logo, url: null } };
    await saveEvent(next);
    return Response.json({ event: next });
  } catch (e) {
    return errorResponse(e);
  }
}
