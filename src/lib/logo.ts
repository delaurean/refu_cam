"use client";
// Preparar el logo del cliente antes de subirlo: quitar el fondo (negro o blanco),
// recortar los bordes vacíos y limitar el tamaño. Siempre sale un PNG con transparencia.
import { canvasToBlob, loadImage } from "./client";

export type LogoBg = "keep" | "black" | "white";

export async function prepareLogo(file: File, bg: LogoBg): Promise<Blob> {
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

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255,
        g = d[i + 1] / 255,
        b = d[i + 2] / 255,
        a0 = d[i + 3] / 255;
      let a = a0;
      let rr = r,
        gg = g,
        bb = b;
      if (bg === "black") {
        // lo negro se vuelve transparente; el color se recupera dividiendo por la opacidad
        a = Math.max(r, g, b);
        if (a > 0) [rr, gg, bb] = [r / a, g / a, b / a];
        a *= a0;
      } else if (bg === "white") {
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
    return await canvasToBlob(out, "image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
