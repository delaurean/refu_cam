import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth";

// Quien entra en /admin sin sesión va a la pantalla de login.
// (Las acciones de moderar se comprueban además en cada ruta de la API.)
export function proxy(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/admin/login") || isAdmin(req)) return NextResponse.next();
  const url = new URL("/admin/login", req.url);
  url.search = req.nextUrl.search; // conserva ?e=evento
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/admin", "/admin/:path*"],
};
