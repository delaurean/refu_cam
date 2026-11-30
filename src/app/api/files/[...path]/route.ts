import { promises as fs } from "fs";
import type { NextRequest } from "next/server";
import { localFilePath } from "@/lib/store";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

// Solo en local (sin Vercel Blob): sirve las fotos guardadas en .data/files.
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/files/[...path]">) {
  const { path } = await ctx.params;
  const full = localFilePath(path.join("/"));
  if (!full) return new Response("No existe", { status: 404 });
  try {
    const buf = await fs.readFile(full);
    const ext = full.split(".").pop() ?? "";
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": TYPES[ext] ?? "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new Response("No existe", { status: 404 });
  }
}
