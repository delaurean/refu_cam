"use client";
// Preparar el logo del cliente antes de subirlo: quitar el fondo (negro o blanco),
// recortar los bordes vacíos y limitar el tamaño. Siempre sale un PNG con transparencia.
import { canvasToBlob, loadImage } from "./client";

export type LogoBg = "auto" | "keep" | "black" | "white";

/**
 * Modo automático: si la imagen ya tiene transparencia se deja como está; si no, se mira el borde:
 * casi todo negro → se quita el negro; casi todo blanco → se quita el blanco.
 * (Un PNG puede tener fondo negro sólido aunque sea PNG: por eso no basta con la extensión.)
 */
function detectBg(d: Uint8ClampedArray, w: number, h: number): Exclude<LogoBg, "auto"> {
  let transparent = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) transparent++;
  if (transparent > (w * h) / 100) return "keep";
  let dark = 0,
    light = 0,
    n = 0;
  const look = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]);
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx < 40) dark++;
    if (mn > 215) light++;
    n++;
  };
  for (let x = 0; x < w; x += 2) {
    look(x, 0);
    look(x, h - 1);
  }
  for (let y = 0; y < h; y += 2) {
    look(0, y);
    look(w - 1, y);
  }
  if (dark > n * 0.9) return "black";
  if (light > n * 0.9) return "white";
  return "keep";
}

export type PreparedLogo = { blob: Blob; used: Exclude<LogoBg, "auto"> };

export async function prepareLogo(file: File, bg: LogoBg): Promise<PreparedLogo> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k);
    const h = Math.round(img.naturalHeight * k);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    const used = bg === "auto" ? detectBg(d, w, h) : bg;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255,
        g = d[i + 1] / 255,
        b = d[i + 2] / 255,
        a0 = d[i + 3] / 255;
      let a = a0;
      let rr = r,
        gg = g,
        bb = b;
      if (used === "black") {
        // lo negro se vuelve transparente; el color se recupera dividiendo por la opacidad
        a = Math.max(r, g, b);
        if (a > 0) [rr, gg, bb] = [r / a, g / a, b / a];
        a *= a0;
      } else if (used === "white") {
        a = 1 - Math.min(r, g, b);
        if (a > 0) [rr, gg, bb] = [(r - (1 - a)) / a, (g - (1 - a)) / a, (b - (1 - a)) / a];
        a *= a0;
      }
      d[i] = Math.round(rr * 255);
      d[i + 1] = Math.round(gg * 255);
      d[i + 2] = Math.round(bb * 255);
      d[i + 3] = Math.round(a * 255);
    }

    // recortar el borde transparente
    let x0 = w,
      y0 = h,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (d[(y * w + x) * 4 + 3] > 10) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    ctx.putImageData(id, 0, 0);
    if (x1 < 0) throw new Error("El logo ha quedado vacío: prueba con otra opción de fondo");
    const pad = 2;
    x0 = Math.max(0, x0 - pad);
    y0 = Math.max(0, y0 - pad);
    x1 = Math.min(w - 1, x1 + pad);
    y1 = Math.min(h - 1, y1 + pad);
    const out = document.createElement("canvas");
    out.width = x1 - x0 + 1;
    out.height = y1 - y0 + 1;
    out.getContext("2d")!.drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return { blob: await canvasToBlob(out, "image/png"), used };
  } finally {
    URL.revokeObjectURL(url);
  }
}
