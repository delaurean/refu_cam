import type { NextRequest } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { removePhoto, setPhotoStatus } from "@/lib/db";
import { errorResponse } from "@/lib/store";
import { parseEvent } from "@/lib/validate";

// Moderar (ocultar / mostrar / borrar) solo con sesión de admin
export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/photos/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const event = parseEvent(body.event);
  if (!event) return Response.json({ error: "Evento no válido" }, { status: 400 });
  if (body.status !== "visible" && body.status !== "hidden") {
    return Response.json({ error: "Estado inválido" }, { status: 400 });
  }
  try {
    const p = await setPhotoStatus(event, id, body.status);
    if (!p) return Response.json({ error: "No existe" }, { status: 404 });
    return Response.json({ item: p });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/photos/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const { id } = await ctx.params;
  const event = parseEvent(req.nextUrl.searchParams.get("event"));
  if (!event) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    await removePhoto(event, id);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
