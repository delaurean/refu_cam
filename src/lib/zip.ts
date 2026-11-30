"use client";
// Descargar todas las fotos en un ZIP, montado en el propio navegador
// (las fotos van directas del almacenamiento al navegador, sin pasar por el servidor).
import { Zip, ZipPassThrough } from "fflate";
import type { Photo } from "./types";

const safe = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);

export async function downloadZip(photos: Photo[], zipName: string, onProgress?: (done: number, total: number) => void) {
  const chunks: Uint8Array[] = [];
  let failed = 0;
  const zip = new Zip((err, data) => {
    if (err) throw err;
    chunks.push(data);
  });

  // se descargan de 4 en 4, pero se añaden al ZIP en orden
  const fetchOne = async (p: Photo) => {
    try {
      const res = await fetch(p.url, { mode: "cors" });
      if (!res.ok) throw new Error(String(res.status));
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      failed++;
      return null;
    }
  };
  const queue = photos.map((p) => ({ p, data: null as Promise<Uint8Array | null> | null }));
  const CONC = 4;
  for (let i = 0; i < Math.min(CONC, queue.length); i++) queue[i].data = fetchOne(queue[i].p);
  for (let i = 0; i < queue.length; i++) {
    const next = queue[i + CONC];
    if (next) next.data = fetchOne(next.p);
    const data = await queue[i].data!;
    onProgress?.(i + 1, queue.length);
    if (!data) continue;
    const p = queue[i].p;
    const d = new Date(p.createdAt);
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;
    const file = new ZipPassThrough(`${String(i + 1).padStart(4, "0")}_${stamp}${p.name ? "_" + safe(p.name) : ""}.jpg`);
    file.mtime = d;
    zip.add(file);
    file.push(data, true);
  }
  zip.end();

  const blob = new Blob(chunks as BlobPart[], { type: "application/zip" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${safe(zipName) || "album"}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return { failed };
}
