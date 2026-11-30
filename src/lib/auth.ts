// Contraseña del admin. Se configura con la variable de entorno ADMIN_PASSWORD (en Vercel).
// - Con ADMIN_PASSWORD: hay que iniciar sesión.
// - Sin ADMIN_PASSWORD en Vercel: el admin queda CERRADO (nunca abierto por error).
// - Sin ADMIN_PASSWORD en local: abierto, para probar cómodo.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_COOKIE = "rc_admin";
export const SESSION_DAYS = 7;

export type AdminMode = { mode: "open" } | { mode: "locked" } | { mode: "password"; password: string };

export function adminMode(): AdminMode {
  const password = process.env.ADMIN_PASSWORD;
  if (password) return { mode: "password", password };
  if (process.env.VERCEL) return { mode: "locked" };
  return { mode: "open" };
}

const sha = (s: string) => createHash("sha256").update(s).digest();
// la firma depende de la contraseña: si se cambia, todas las sesiones caducan
const sign = (password: string, msg: string) =>
  createHmac("sha256", sha(`refu_cam:${password}`)).update(msg).digest("hex");

export function checkPassword(expected: string, given: string): boolean {
  return timingSafeEqual(sha(expected), sha(given));
}

export function makeSessionToken(password: string): string {
  const exp = String(Date.now() + SESSION_DAYS * 86400_000);
  return `${exp}.${sign(password, exp)}`;
}

function validToken(password: string, token: string | undefined): boolean {
  if (!token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  const good = Buffer.from(sign(password, exp));
  const got = Buffer.from(sig);
  return good.length === got.length && timingSafeEqual(good, got);
}

type WithCookies = { cookies: { get(name: string): { value: string } | undefined } };

/** ¿La petición viene de alguien con sesión de admin? */
export function isAdmin(req: WithCookies): boolean {
  const m = adminMode();
  if (m.mode === "open") return true;
  if (m.mode === "locked") return false;
  return validToken(m.password, req.cookies.get(ADMIN_COOKIE)?.value);
}

export const LOCKED_MESSAGE =
  "El admin está cerrado: falta configurar la variable ADMIN_PASSWORD en Vercel y volver a publicar.";

export function unauthorized(): Response {
  return Response.json({ error: "Hace falta iniciar sesión en el admin" }, { status: 401 });
}
