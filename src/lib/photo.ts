"use client";
// De la foto congelada al JPEG que se sube: filtro + logo.
import { canvasToBlob, deviceId, drawLogo } from "./client";
import { FilterRenderer, type Levels } from "./filters";
import type { FilterId, LogoSettings } from "./types";

let exporter: FilterRenderer | null = null;

export type ExportedPhoto = { photo: Blob; w: number; h: number };

export async function exportPhoto(
  still: HTMLCanvasElement,
  filter: FilterId,
  levels: Levels,
  logo: LogoSettings,
  logoImg: HTMLImageElement | null,
  hue = 0, // filtro Arcoíris: los colores del momento en que se hizo la foto
): Promise<ExportedPhoto> {
  exporter ??= new FilterRenderer();
  exporter.setSource(still);
  exporter.render({ filter, width: still.width, height: still.height, seed: 0.37, levels, hue });
  const out = document.createElement("canvas");
  out.width = still.width;
  out.height = still.height;
  const ctx = out.getContext("2d")!;
  ctx.drawImage(exporter.canvas, 0, 0);
  if (logo.inPhoto && logoImg) drawLogo(ctx, logoImg, out.width, out.height, logo);
  let photo = await canvasToBlob(out, "image/jpeg", 0.9);
  if (photo.size > 3.8 * 1024 * 1024) photo = await canvasToBlob(out, "image/jpeg", 0.78);
  return { photo, w: out.width, h: out.height };
}

export async function uploadPhoto(
  event: string,
  who: { name: string; email: string },
  filter: FilterId,
  r: ExportedPhoto,
) {
  const fd = new FormData();
  fd.set("event", event);
  fd.set("name", who.name);
  fd.set("email", who.email);
  fd.set("device", deviceId());
  fd.set("filter", filter);
  fd.set("w", String(r.w));
  fd.set("h", String(r.h));
  fd.set("photo", r.photo, "foto.jpg");
  const res = await fetch("/api/photos", { method: "POST", body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data.item;
}
