import { connection, type NextRequest } from "next/server";
import { LOCKED_MESSAGE, adminMode, isAdmin } from "@/lib/auth";

// ¿Cómo está el admin y tengo sesión? Lo usa la pantalla de login.
export async function GET(req: NextRequest) {
  await connection(); // siempre en el momento de la petición, nunca en el build
  const { mode } = adminMode();
  return Response.json(
    { mode, authed: isAdmin(req), message: mode === "locked" ? LOCKED_MESSAGE : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
