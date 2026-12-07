"use client";
// Color de fondo elegido en el admin. A partir de él se calculan los paneles, las líneas y el
// texto: con un fondo claro, el texto pasa a oscuro para que se siga leyendo.

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
const mix = (a: string, b: string, t: number) => {
  const A = hex(a), B = hex(b);
  return toHex(A.map((v, i) => v + (B[i] - v) * t));
};

/** ¿Es un color claro? (luminancia relativa) */
export function isLight(c: string): boolean {
  const [r, g, b] = hex(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

/** Aplica el fondo a toda la página (variables de globals.css). */
export function applyBackground(bg: string) {
  if (!/^#[0-9a-f]{6}$/i.test(bg)) return;
  const light = isLight(bg);
  const ink = light ? "#000000" : "#ffffff";
  const root = document.documentElement.style;
  root.setProperty("--bg", bg);
  root.setProperty("--panel", mix(bg, ink, 0.05));
  root.setProperty("--panel-2", mix(bg, ink, 0.09));
  root.setProperty("--line", mix(bg, ink, 0.17));
  root.setProperty("--text", light ? "#111111" : "#f2f2f2");
  root.setProperty("--muted", mix(bg, ink, 0.55));
  // el amarillo como texto no se lee sobre fondo claro: ahí el texto destacado va en oscuro
  root.setProperty("--accent-text", light ? "#111111" : "#faff00");
  root.colorScheme = light ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
}
