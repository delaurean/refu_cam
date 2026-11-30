import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, LOCKED_MESSAGE, SESSION_DAYS, adminMode, checkPassword, makeSessionToken } from "@/lib/auth";
import { clientIp, rateLimit } from "@/lib/db";

export async function POST(req: NextRequest) {
  const m = adminMode();
  if (m.mode === "open") return NextResponse.json({ ok: true });
  if (m.mode === "locked") return NextResponse.json({ error: LOCKED_MESSAGE }, { status: 503 });

  // freno contra quien prueba contraseñas a lo loco: 10 intentos cada 10 minutos por IP
  try {
    if (!(await rateLimit(`login:${clientIp(req)}`, 10, 600))) {
      return NextResponse.json({ error: "Demasiados intentos. Espera 10 minutos." }, { status: 429 });
    }
  } catch {
    // sin base de datos no hay contador; seguimos igualmente
  }

  const body = await req.json().catch(() => ({}));
  const given = typeof body.password === "string" ? body.password : "";
  if (!given || !checkPassword(m.password, given)) {
    return NextResponse.json({ error: "Contraseña incorrecta" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, makeSessionToken(m.password), {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  return res;
}
