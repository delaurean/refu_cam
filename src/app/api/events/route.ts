import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { ensureSlug, getEvent, listEvents, listPhotos, saveEvent } from "@/lib/db";
import { errorResponse } from "@/lib/store";
import { DEFAULT_COLORS, DEFAULT_FILTERS, DEFAULT_RAINBOW_SPEED, DEFAULT_LOGO, DEFAULT_PLAYER, type EventConfig } from "@/lib/types";
import { cleanName, randomKey, slugify } from "@/lib/validate";

// Lista de eventos con cuántas fotos tiene cada uno (solo admin).
export async function GET(req: NextRequest) {
  await connection();
  if (!isAdmin(req)) return unauthorized();
  try {
    const events = await listEvents();
    const counts = await Promise.all(events.map((e) => listPhotos(e.id).then((p) => p.length)));
    return Response.json(
      { events: events.map((e, i) => ({ ...e, photoCount: counts[i] })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}

// Crear evento. El id lleva una parte al azar para que no se pueda adivinar el enlace.
export async function POST(req: NextRequest) {
  if (!isAdmin(req)) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name, 60);
  if (!name) return Response.json({ error: "Falta el nombre del evento" }, { status: 400 });
  try {
    let id = "";
    for (let i = 0; i < 5; i++) {
      id = `${slugify(name)}-${randomKey(4)}`;
      if (!(await getEvent(id))) break;
    }
    const ev: EventConfig = {
      id,
      name,
      createdAt: Date.now(),
      open: true,
      filters: [...DEFAULT_FILTERS],
      logo: { ...DEFAULT_LOGO },
      player: { ...DEFAULT_PLAYER },
      albumKey: randomKey(12),
      slug: null,
      rainbowSpeed: DEFAULT_RAINBOW_SPEED,
      colors: { ...DEFAULT_COLORS },
    };
    await saveEvent(ev);
    return Response.json({ event: await ensureSlug(ev) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
