import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { listContacts } from "@/lib/db";
import { errorResponse } from "@/lib/store";
import { parseEvent } from "@/lib/validate";

// Participantes del sorteo (nombre y email). Solo para el admin.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/events/[id]/contacts">) {
  await connection();
  if (!isAdmin(req)) return unauthorized();
  const id = parseEvent((await ctx.params).id);
  if (!id) return Response.json({ error: "Evento no válido" }, { status: 400 });
  try {
    return Response.json({ contacts: await listContacts(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
