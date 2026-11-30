"use client";
// De la foto congelada a los JPEG que se suben: filtro + logo + miniatura.
import { canvasToBlob, drawLogo } from "./client";
import { FilterRenderer, type Levels } from "./filters";
import type { FilterId, LogoSettings } from "./types";

const THUMB_SIDE = 480;
let exporter: FilterRenderer | null = null;

export async function exportPhoto(
  still: HTMLCanvasElement,
  filter: FilterId,
  levels: Levels,
  logo: LogoSettings,
  logoImg: HTMLImageElement | null,
): Promise<{ photo: Blob; thumb: Blob; w: number; h: number }> {
  exporter ??= new FilterRenderer();
  exporter.setSource(still);
  exporter.render({ filter, width: still.width, height: still.height, seed: 0.37, levels });
  const out = document.createElement("canvas");
  out.width = still.width;
  out.height = still.height;
  const ctx = out.getContext("2d")!;
  ctx.drawImage(exporter.canvas, 0, 0);
  if (logo.inPhoto && logoImg) drawLogo(ctx, logoImg, out.width, out.height, logo);
  let photo = await canvasToBlob(out, "image/jpeg", 0.9);
  if (photo.size > 3.8 * 1024 * 1024) photo = await canvasToBlob(out, "image/jpeg", 0.78);
  const k = THUMB_SIDE / Math.max(out.width, out.height);
  const tc = document.createElement("canvas");
  tc.width = Math.round(out.width * k);
  tc.height = Math.round(out.height * k);
  tc.getContext("2d")!.drawImage(out, 0, 0, tc.width, tc.height);
  const thumb = await canvasToBlob(tc, "image/jpeg", 0.8);
  return { photo, thumb, w: out.width, h: out.height };
}

export async function uploadPhoto(event: string, name: string, filter: FilterId, r: { photo: Blob; thumb: Blob; w: number; h: number }) {
  const fd = new FormData();
  fd.set("event", event);
  fd.set("name", name);
  fd.set("filter", filter);
  fd.set("w", String(r.w));
  fd.set("h", String(r.h));
  fd.set("photo", r.photo, "foto.jpg");
  fd.set("thumb", r.thumb, "mini.jpg");
  const res = await fetch("/api/photos", { method: "POST", body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data.item;
}
