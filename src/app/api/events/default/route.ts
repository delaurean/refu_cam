import { connection } from "next/server";
import { ensureSlug, listEvents } from "@/lib/db";
import { errorResponse } from "@/lib/store";
import { parseEvent } from "@/lib/validate";

// Evento que se abre al entrar en la portada sin ?e=…
// DEFAULT_EVENT (variable de Vercel) si existe; si no, el evento abierto más reciente.
export async function GET() {
  await connection();
  try {
    const events = await listEvents(); // ya vienen del más nuevo al más viejo
    const fixed = parseEvent(process.env.DEFAULT_EVENT);
    const ev = (fixed && events.find((e) => e.id === fixed)) || events.find((e) => e.open);
    if (!ev) return Response.json({ error: "No hay ningún evento abierto" }, { status: 404 });
    const withSlug = await ensureSlug(ev);
    return Response.json({ id: ev.id, slug: withSlug.slug }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
