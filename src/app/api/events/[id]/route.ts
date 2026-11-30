import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { deleteEvent, getEvent, saveEvent } from "@/lib/db";
import { errorResponse } from "@/lib/store";
import { parseEvent, patchEvent, randomKey } from "@/lib/validate";

// Configuración del evento. El público la recibe sin la llave del álbum.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  await connection();
  const id = parseEvent((await ctx.params).id);
  if (!id) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    const ev = await getEvent(id);
    if (!ev) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { albumKey, ...pub } = ev;
    return Response.json({ event: isAdmin(req) ? ev : pub }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const id = parseEvent((await ctx.params).id);
  if (!id) return Response.json({ error: "Evento no válido" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  try {
    const cur = await getEvent(id);
    if (!cur) return Response.json({ error: "Este evento no existe" }, { status: 404 });
    const next = patchEvent(cur, body);
    if (body.newAlbumKey === true) next.albumKey = randomKey(12);
    await saveEvent(next);
    return Response.json({ event: next });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const id = parseEvent((await ctx.params).id);
  if (!id) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    await deleteEvent(id);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
