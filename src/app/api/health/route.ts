import { connection } from "next/server";
import { listEvents } from "@/lib/db";
import { detectBlob, detectStorage, getFiles } from "@/lib/store";

// Diagnóstico: abre /api/health en el navegador. Solo muestra NOMBRES de variables, nunca sus valores.
export async function GET() {
  await connection();
  const cfg = detectStorage();
  const blob = detectBlob();
  const envVarsFound = Object.keys(process.env)
    .filter((k) => /KV|REDIS|UPSTASH|BLOB/i.test(k))
    .sort();

  let database: string;
  let dbOk = false;
  try {
    const events = await listEvents();
    dbOk = true;
    database = `ok · ${events.length} eventos`;
  } catch (e) {
    database = `error: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`;
  }

  let photos: string;
  let filesOk = false;
  try {
    photos = getFiles().kind === "blob" ? `Vercel Blob (${blob?.var})` : "carpeta local .data/files";
    filesOk = true;
  } catch (e) {
    photos = `error: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`;
  }

  return Response.json(
    {
      ok: dbOk && filesOk,
      storage: cfg.kind,
      usingVars: cfg.vars,
      database,
      photos,
      adminPassword: Boolean(process.env.ADMIN_PASSWORD),
      onVercel: Boolean(process.env.VERCEL),
      envVarsFound,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
