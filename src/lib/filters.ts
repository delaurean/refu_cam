"use client";
// Filtros de color en WebGL: el mismo shader pinta la vista previa en directo (vídeo de la cámara)
// y la foto final a resolución completa.
import type { FilterId } from "./types";

const MODE: Record<FilterId, number> = { natural: 0, sol: 1, invertir: 2, cine: 3, arcoiris: 4 };

/** Recorte dentro de la imagen de origen, en fracciones 0..1. */
export type Crop = { x: number; y: number; w: number; h: number };

/** Niveles medidos de la imagen (luminancia 0..1), para que el filtro se adapte a la luz del sitio. */
export type Levels = { lo: number; hi: number; p90: number };
export const DEFAULT_LEVELS: Levels = { lo: 0.04, hi: 0.96, p90: 0.8 };

const VERT = `
attribute vec2 a_pos;
uniform vec4 u_crop;
uniform float u_mirror;
varying vec2 v_uv;
varying vec2 v_pos;
void main() {
  v_pos = a_pos;
  float x = u_mirror > 0.5 ? 1.0 - a_pos.x : a_pos.x;
  // la textura se sube sin voltear: y=0 es la parte de arriba de la imagen
  v_uv = vec2(u_crop.x + x * u_crop.z, u_crop.y + (1.0 - a_pos.y) * u_crop.w);
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec2 v_uv;
varying vec2 v_pos;
uniform sampler2D u_tex;
uniform int u_mode;
uniform vec2 u_res;
uniform float u_seed;
uniform vec3 u_levels; // lo, hi, p90
uniform vec2 u_blur;
uniform float u_hue; // desplazamiento del arcoíris (0..1 = una vuelta a todos los colores)

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + u_seed);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}

void main() {
  vec3 c = texture2D(u_tex, v_uv).rgb;
  float lo = u_levels.x;
  float hi = max(u_levels.y, lo + 0.1);

  if (u_mode == 1) {
    // AMARILLO: blanco y negro claro y lavado; las luces más altas (y los objetos amarillos)
    // pasan a amarillo plano.
    float l = clamp((luma(c) - lo) / (hi - lo), 0.0, 1.0);
    vec3 base = vec3(0.40 + 0.56 * pow(l, 0.75));
    // la máscara del amarillo se calcula sobre una versión algo desenfocada: bordes limpios, sin puntitos
    vec3 cb = vec3(0.0);
    for (int i = -1; i <= 1; i++)
      for (int j = -1; j <= 1; j++)
        cb += texture2D(u_tex, v_uv + vec2(float(i), float(j)) * u_blur).rgb;
    cb /= 9.0;
    float lb = clamp((luma(cb) - lo) / (hi - lo), 0.0, 1.0);
    float thr = clamp((u_levels.z - lo) / (hi - lo), 0.6, 0.9);
    float m = smoothstep(thr - 0.04, thr + 0.04, lb);
    vec3 hsv = rgb2hsv(cb);
    float warm = smoothstep(0.38, 0.5, hsv.y) * smoothstep(0.35, 0.45, hsv.z)
               * smoothstep(0.105, 0.125, hsv.x) * (1.0 - smoothstep(0.19, 0.22, hsv.x));
    m = max(m, warm);
    vec3 yel = mix(vec3(0.98, 1.0, 0.22), vec3(1.0, 1.0, 0.62), l);
    c = mix(base, yel, m);
  } else if (u_mode == 2) {
    // INVERTIR
    c = 1.0 - c;
  } else if (u_mode == 3) {
    // CINE: niveles automáticos suaves, curva en S, color contrastado con sombras frías y
    // luces cálidas, negros un poco levantados, viñeta y grano fino.
    vec3 x = clamp((c - lo * 0.85) / (hi * 1.03 - lo * 0.85), 0.0, 1.0);
    x = mix(x, x * x * (3.0 - 2.0 * x), 0.6);
    float l = luma(x);
    x = mix(vec3(l), x, 0.9); // la curva en S ya satura: aquí se compensa un poco
    float sh = 1.0 - smoothstep(0.0, 0.55, l);
    float hl = smoothstep(0.45, 1.0, l);
    x += vec3(-0.025, 0.008, 0.035) * sh + vec3(0.03, 0.008, -0.025) * hl;
    x = clamp(x, 0.0, 1.0);
    x = 0.03 + x * 0.95;
    vec2 q = v_pos - 0.5;
    q.x *= u_res.x / u_res.y;
    float r = length(q) / length(vec2(0.5 * u_res.x / u_res.y, 0.5));
    x *= 1.0 - 0.38 * smoothstep(0.35, 1.05, r);
    float cell = max(1.0, u_res.y / 1600.0);
    vec2 g = floor(gl_FragCoord.xy / cell);
    float n = hash(g) + hash(g + 17.3) - 1.0;
    x += n * 0.055 * (1.0 - 0.7 * abs(luma(x) - 0.45));
    c = x;
  } else if (u_mode == 4) {
    // ARCOÍRIS: cada nivel de luz se pinta con un color del círculo cromático (como una cámara
    // térmica); u_hue hace girar los colores, así en la vista previa van pasando por todos.
    vec3 cb = vec3(0.0);
    for (int i = -1; i <= 1; i++)
      for (int j = -1; j <= 1; j++)
        cb += texture2D(u_tex, v_uv + vec2(float(i), float(j)) * u_blur * 0.5).rgb;
    cb /= 9.0;
    float l = clamp((mix(luma(c), luma(cb), 0.6) - lo) / (hi - lo), 0.0, 1.0);
    c = hsv2rgb(vec3(fract(u_hue + 0.62 - l * 0.95), 0.95, 0.82 + 0.18 * l));
  }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

export class FilterRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private tex: WebGLTexture;
  private loc: Record<string, WebGLUniformLocation | null> = {};

  constructor(canvas?: HTMLCanvasElement) {
    this.canvas = canvas ?? document.createElement("canvas");
    const gl = this.canvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) throw new Error("Este navegador no soporta WebGL");
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "program");
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    for (const n of ["u_tex", "u_mode", "u_res", "u_seed", "u_levels", "u_crop", "u_mirror", "u_blur", "u_hue"]) {
      this.loc[n] = gl.getUniformLocation(prog, n);
    }
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(this.loc.u_tex, 0);
  }

  /** Sube una imagen nueva (un fotograma del vídeo o la foto congelada). */
  setSource(src: TexImageSource) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
  }

  render(o: { filter: FilterId; width: number; height: number; crop?: Crop; mirror?: boolean; seed?: number; levels?: Levels; hue?: number }) {
    const gl = this.gl;
    if (this.canvas.width !== o.width) this.canvas.width = o.width;
    if (this.canvas.height !== o.height) this.canvas.height = o.height;
    gl.viewport(0, 0, o.width, o.height);
    gl.useProgram(this.prog);
    const c = o.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const lv = o.levels ?? DEFAULT_LEVELS;
    gl.uniform4f(this.loc.u_crop, c.x, c.y, c.w, c.h);
    gl.uniform1f(this.loc.u_mirror, o.mirror ? 1 : 0);
    gl.uniform1i(this.loc.u_mode, MODE[o.filter]);
    gl.uniform2f(this.loc.u_res, o.width, o.height);
    gl.uniform1f(this.loc.u_seed, o.seed ?? 0.5);
    gl.uniform3f(this.loc.u_levels, lv.lo, lv.hi, lv.p90);
    gl.uniform1f(this.loc.u_hue, o.hue ?? 0);
    // radio del desenfoque de la máscara: 0,5 % del alto de la foto, igual en la vista previa y en la final
    const rad = 0.005 * o.height;
    gl.uniform2f(this.loc.u_blur, (rad / o.width) * c.w, (rad / o.height) * c.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/** Mide los niveles de luz de la zona recortada con una copia pequeña (64 px). */
export function measureLevels(src: CanvasImageSource, sw: number, sh: number, crop: Crop): Levels {
  const N = 64;
  const cv = document.createElement("canvas");
  cv.width = N;
  cv.height = N;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) return DEFAULT_LEVELS;
  ctx.drawImage(src, crop.x * sw, crop.y * sh, crop.w * sw, crop.h * sh, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) hist[Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])]++;
  const total = N * N;
  const pct = (p: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= total * p) return v / 255;
    }
    return 1;
  };
  const lo = Math.min(pct(0.02), 0.25);
  const hi = Math.max(pct(0.985), 0.45);
  return { lo, hi, p90: pct(0.9) };
}

/** Recorte centrado para una proporción (ancho/alto). */
export function centerCrop(sw: number, sh: number, ratio: number): Crop {
  const src = sw / sh;
  if (src > ratio) {
    const w = ratio / src;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = src / ratio;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}
