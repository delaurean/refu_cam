"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { logoSrc, pollPhotos, readEvent, type PhotoList } from "@/lib/client";
import { applyBackground } from "@/lib/theme";
import { DEFAULT_PLAYER, PLAYER_MODES, type LogoSettings, type Photo, type PlayerMode, type PlayerSettings } from "@/lib/types";
import s from "./PlayerApp.module.css";

const POLL_MS = 4000;
const FADE_MS = 1200;

/** Carga una imagen (sin CORS: aquí solo se muestra). Resuelve false si falla. */
function preload(src: string, timeout = 15000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const t = setTimeout(() => resolve(false), timeout);
    img.onload = () => {
      clearTimeout(t);
      img
        .decode()
        .catch(() => {})
        .finally(() => resolve(true));
    };
    img.onerror = () => {
      clearTimeout(t);
      resolve(false);
    };
    img.src = src;
  });
}

function readModeParam(): PlayerMode | null {
  if (typeof window === "undefined") return null;
  const m = new URLSearchParams(window.location.search).get("mode");
  return PLAYER_MODES.includes(m as PlayerMode) ? (m as PlayerMode) : null;
}

/** Tamaño natural de una imagen (para saber la proporción del logo). */
const sizes = new Map<string, { w: number; h: number }>();
function imageSize(src: string): Promise<{ w: number; h: number } | null> {
  const hit = sizes.get(src);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const size = { w: img.naturalWidth || 1, h: img.naturalHeight || 1 };
      sizes.set(src, size);
      resolve(size);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Orden de reproducción: repasa todas las visibles en bucle y, si `newFirst`,
 * las que llegan nuevas pasan delante (en orden de llegada).
 */
class Playlist {
  items: Photo[] = [];
  private fresh: string[] = [];
  private known = new Set<string>();
  private cursor = -1;
  private loaded = false;

  update(items: Photo[]) {
    for (const p of items) {
      if (!this.known.has(p.id)) {
        this.known.add(p.id);
        if (this.loaded) this.fresh.push(p.id);
      }
    }
    const ids = new Set(items.map((p) => p.id));
    this.fresh = this.fresh.filter((id) => ids.has(id));
    // mantener el cursor sobre la misma foto aunque cambie la lista
    const cur = this.items[this.cursor]?.id;
    this.items = items;
    this.cursor = cur ? Math.max(-1, items.findIndex((p) => p.id === cur)) : this.cursor;
    if (this.cursor >= items.length) this.cursor = -1;
    this.loaded = true;
  }

  has(id: string) {
    return this.items.some((p) => p.id === id);
  }

  next(newFirst: boolean, skip: Set<string> = new Set()): Photo | null {
    if (!this.items.length) return null;
    if (newFirst) {
      while (this.fresh.length) {
        const id = this.fresh.shift()!;
        const idx = this.items.findIndex((p) => p.id === id);
        if (idx >= 0) {
          this.cursor = idx;
          return this.items[idx];
        }
      }
    }
    for (let i = 0; i < this.items.length; i++) {
      this.cursor = (this.cursor + 1) % this.items.length;
      const p = this.items[this.cursor];
      if (!skip.has(p.id) || i === this.items.length - 1) return p;
    }
    return this.items[this.cursor];
  }

  hasFresh() {
    return this.fresh.length > 0;
  }
}

type Hud = { online: boolean; count: number; paused: boolean };

export default function PlayerApp() {
  const [eventId] = useState(readEvent);
  const [rawSettings, setSettings] = useState<PlayerSettings>(DEFAULT_PLAYER);
  // ?mode=tv en la dirección (o un mensaje { refuCamMode } desde una web que lo incrusta)
  // cambia el modo solo en esta pantalla, sin tocar lo que dice el admin
  const [modeOverride, setModeOverride] = useState<PlayerMode | null>(readModeParam);
  const settings = useMemo(() => (modeOverride ? { ...rawSettings, mode: modeOverride } : rawSettings), [rawSettings, modeOverride]);
  const [name, setName] = useState("");
  const [logo, setLogo] = useState<LogoSettings | null>(null);
  const [items, setItems] = useState<Photo[]>([]);
  const [hud, setHud] = useState<Hud>({ online: true, count: 0, paused: false });
  const [showHud, setShowHud] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idle, setIdle] = useState(false);
  const [playlist] = useState(() => new Playlist());
  const [version, setVersion] = useState(0); // sube cuando cambia la lista
  const [skipTick, setSkipTick] = useState(0); // tecla N
  // velocidad de caída: la del admin; las flechas la cambian solo en esta pantalla
  const [speedOverride, setSpeedOverride] = useState<{ base: number; value: number } | null>(null);
  const [speedToast, setSpeedToast] = useState<string | null>(null);
  const fallSpeed = speedOverride && speedOverride.base === settings.fallSpeed ? speedOverride.value : settings.fallSpeed;
  const speedRef = useRef({ fallSpeed, base: settings.fallSpeed, mode: settings.mode });
  useEffect(() => {
    speedRef.current = { fallSpeed, base: settings.fallSpeed, mode: settings.mode };
  });

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const m = (e.data as { refuCamMode?: unknown } | null)?.refuCamMode;
      if (PLAYER_MODES.includes(m as PlayerMode)) setModeOverride(m as PlayerMode);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  // Service Worker: el player sigue funcionando sin wifi con lo que ya descargó
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    // en desarrollo los archivos de la app no cambian de nombre al editarlos: sin caché
    if (process.env.NODE_ENV !== "production") {
      navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
      return;
    }
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  // ---------- Lista de fotos ----------
  useEffect(() => {
    if (!eventId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- estado inicial según la URL
      setError("Falta el evento en la dirección (?e=…). Abre el player desde el admin.");
      return;
    }
    let stop = false;
    const warmed = new Set<string>();
    let signature = "";
    const apply = (d: PhotoList, online: boolean) => {
      setSettings((cur) => (JSON.stringify(cur) === JSON.stringify(d.event.player) ? cur : d.event.player));
      setName(d.event.name);
      setLogo((cur) => (JSON.stringify(cur) === JSON.stringify(d.event.logo) ? cur : d.event.logo));
      if (d.event.colors) applyBackground(d.event.colors.player);
      const sig = d.items.map((p) => p.id).join(",");
      if (sig !== signature) {
        signature = sig;
        playlist.update(d.items);
        setItems(d.items);
        setVersion((v) => v + 1);
      }
      setHud((h) => ({ ...h, online, count: d.items.length }));
      // guardar en caché todas las fotos poco a poco, para seguir sin wifi
      for (const p of d.items) {
        if (warmed.has(p.id)) continue;
        warmed.add(p.id);
        warm(p.url);
      }
    };
    // solo se descarga la lista entera cuando cambió algo (versión); si no, unos pocos bytes
    let ver: number | null = null;
    const tick = async () => {
      try {
        const r = await pollPhotos(eventId, { player: true, ver });
        if (r.unchanged) setHud((h) => (h.online === !r.offline ? h : { ...h, online: !r.offline }));
        else {
          if (!r.offline) ver = r.ver;
          apply(r, !r.offline);
        }
        setError(null);
      } catch (e) {
        setHud((h) => ({ ...h, online: false }));
        if ((e as { status?: number }).status === 404) setError("Este evento no existe.");
      }
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    let timer = setTimeout(tick, 0);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [eventId]);

  // ---------- Teclas ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "f" || e.key === "F") {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
      } else if (e.key === " ") {
        e.preventDefault();
        setHud((h) => ({ ...h, paused: !h.paused }));
      } else if (e.key === "n" || e.key === "N") setSkipTick((t) => t + 1);
      else if (e.key === "h" || e.key === "H") setShowHud((v) => !v);
      else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && (speedRef.current.mode === "fall" || speedRef.current.mode === "fly")) {
        e.preventDefault();
        const { fallSpeed: cur, base } = speedRef.current;
        const next = Math.round(Math.min(6, Math.max(0.2, cur * (e.key === "ArrowRight" ? 1.25 : 0.8))) * 100) / 100;
        speedRef.current.fallSpeed = next; // al momento: varias pulsaciones seguidas suman
        setSpeedOverride({ base, value: next });
        setSpeedToast(`Velocidad ×${next.toLocaleString("es")}`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // esconder el cursor si no se mueve
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const move = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 2500);
    };
    move();
    window.addEventListener("mousemove", move);
    return () => {
      clearTimeout(t);
      window.removeEventListener("mousemove", move);
    };
  }, []);

  // el aviso de velocidad desaparece solo
  useEffect(() => {
    if (!speedToast) return;
    const t = setTimeout(() => setSpeedToast(null), 1400);
    return () => clearTimeout(t);
  }, [speedToast]);

  const common = { playlist, settings, version, paused: hud.paused, skipTick, fallSpeed };

  return (
    <main className={idle ? `${s.player} ${s.idle}` : s.player} onDoubleClick={() => document.documentElement.requestFullscreen().catch(() => {})}>
      {error ? (
        <p className={s.message}>{error}</p>
      ) : items.length === 0 ? (
        <p className={s.message}>
          {name ? <strong>{name}</strong> : null}
          <br />
          Esperando las primeras fotos…
        </p>
      ) : settings.mode === "mosaic" ? (
        <Mosaic {...common} />
      ) : settings.mode === "fall" ? (
        <Fall {...common} />
      ) : settings.mode === "tv" ? (
        <Tv {...common} />
      ) : settings.mode === "fly" ? (
        <Fly {...common} logoUrl={settings.showLogo && logo && eventId ? logoSrc(eventId, logo) : null} />
      ) : (
        <Single {...common} />
      )}

      {speedToast && <span className={s.toast}>{speedToast}</span>}
      {!hud.online && <span className={s.offline}>sin conexión · sigue con las fotos guardadas</span>}
      {showHud && (
        <div className={s.hud}>
          <strong>{name}</strong>
          <span>{hud.count} fotos visibles · modo {{ single: "una a una", mosaic: "mosaico", fall: "cayendo", fly: "vuelo", tv: "TV" }[settings.mode]} · {settings.mode === "fly" ? `velocidad ×${fallSpeed}` : `${settings.seconds} s`}</span>
          <span>{hud.online ? "conectado" : "sin conexión"}{hud.paused ? " · PAUSA" : ""}</span>
          <span className={s.keys}>F pantalla completa · Espacio pausa · N siguiente · ← → velocidad (Cayendo y Vuelo) · H ocultar</span>
        </div>
      )}
    </main>
  );
}

const warmQueue: string[] = [];
let warming = 0;
function warm(url: string) {
  warmQueue.push(url);
  const run = () => {
    while (warming < 2 && warmQueue.length) {
      const u = warmQueue.shift()!;
      warming++;
      fetch(u, { mode: "no-cors" })
        .catch(() => {})
        .finally(() => {
          warming--;
          run();
        });
    }
  };
  run();
}

type ModeProps = {
  playlist: Playlist;
  settings: PlayerSettings;
  version: number;
  paused: boolean;
  skipTick: number;
  fallSpeed: number;
};

// ======================= Una a una =======================

type Slide = { photo: Photo; key: number };

function Single({ playlist, settings, version, paused, skipTick }: ModeProps) {
  const [slides, setSlides] = useState<Slide[]>([]);
  const current = slides[slides.length - 1]?.photo ?? null;
  const busy = useRef(false);
  const keyRef = useRef(0);

  const advance = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let tries = 0; tries < 5; tries++) {
        const p = playlist.next(settings.newFirst);
        if (!p) return;
        if (p.id === current?.id && playlist.items.length > 1) continue;
        if (await preload(p.url)) {
          const key = ++keyRef.current;
          setSlides((list) => [...list.slice(-1), { photo: p, key }]);
          return;
        }
      }
    } finally {
      busy.current = false;
    }
  }, [playlist, settings.newFirst, current?.id]);

  // primera foto
  useEffect(() => {
    if (!current) advance();
  }, [current, advance, version]);

  // temporizador: al cumplirse, siguiente foto
  useEffect(() => {
    if (!current || paused) return;
    const t = setTimeout(advance, settings.seconds * 1000);
    return () => clearTimeout(t);
  }, [current, paused, settings.seconds, advance]);

  // una foto nueva con "nuevas primero" no espera a que acabe el tiempo entero: espera 1,5 s mínimo
  useEffect(() => {
    if (!settings.newFirst || !playlist.hasFresh() || paused) return;
    const t = setTimeout(advance, 1500);
    return () => clearTimeout(t);
  }, [version, settings.newFirst, playlist, paused, advance]);

  // si la foto en pantalla se oculta desde el admin, se quita ya
  useEffect(() => {
    if (current && !playlist.has(current.id)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- la lista viene de fuera (sondeo)
      setSlides([]);
    }
  }, [version, current, playlist]);

  useEffect(() => {
    if (skipTick) advance();
  }, [skipTick]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={s.single}>
      {slides.map((sl, i) => (
        <div key={sl.key} className={i === slides.length - 1 ? s.slideIn : s.slideOut} style={{ "--fade": `${FADE_MS}ms`, "--dur": `${settings.seconds + FADE_MS / 1000}s` } as React.CSSProperties}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={s.slideBg} src={sl.photo.url} alt="" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={s.slideImg} src={sl.photo.url} alt={sl.photo.name} />
          {settings.names && sl.photo.name && <span className={s.name}>{sl.photo.name}</span>}
        </div>
      ))}
    </div>
  );
}

// ======================= TV =======================
// Como "una a una", pero en una tele de tubo de los 80: líneas de barrido, viñeta,
// parpadeo, colores un poco separados y, de vez en cuando, un glitch. Al pasar de
// foto cambia de canal: la imagen se apaga en una raya, sale nieve con el número
// de canal y la foto nueva entra rodando, como al sintonizar.

const TV_OFF_MS = 200;
const TV_SNOW_MS = 450;
const TV_ON_MS = 600;
const TV_GLITCH_MS = 340;
const TV_OSD_MS = 2600;
type TvPhase = "idle" | "off" | "snow" | "on";

/** Nieve de la tele: ruido gris con rayas horizontales, hecho una vez y reutilizado. */
let noiseCache: string | null = null;
function tvNoise(): string {
  if (noiseCache) return noiseCache;
  const W = 320;
  const H = 180;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const row = Math.random() * 70 - 20; // cada línea un poco más clara u oscura
    for (let x = 0; x < W; x++) {
      const v = Math.max(0, Math.min(255, Math.random() * 230 + row));
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  noiseCache = c.toDataURL("image/png");
  return noiseCache;
}

// matrices que dejan pasar un solo canal (rojo, verde o azul); juntas con "screen" dan la foto original
const CHANNEL = {
  r: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",
  g: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",
  b: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0",
};

function Tv({ playlist, settings, version, paused, skipTick }: ModeProps) {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [phase, setPhase] = useState<TvPhase>("snow");
  const [channel, setChannel] = useState(3);
  const [osd, setOsd] = useState(false);
  const [glitching, setGlitching] = useState(false);
  const [noise, setNoise] = useState("");
  const photoRef = useRef<Photo | null>(null);
  const busy = useRef(false);
  const timers = useRef<number[]>([]);
  const osdTimer = useRef(0);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  useEffect(() => {
    const list = timers.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la nieve se dibuja en el navegador
    setNoise(tvNoise());
    return () => {
      list.forEach(clearTimeout);
      clearTimeout(osdTimer.current);
    };
  }, []);

  const advance = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    let next: Photo | null = null;
    try {
      for (let tries = 0; tries < 5; tries++) {
        const p = playlist.next(settings.newFirst);
        if (!p) break;
        if (p.id === photoRef.current?.id && playlist.items.length > 1) continue;
        if (await preload(p.url)) {
          next = p;
          break;
        }
      }
    } finally {
      if (!next) busy.current = false;
    }
    if (!next) return;
    const tune = () => {
      photoRef.current = next;
      setPhoto(next);
      setChannel((c) => (c >= 96 ? 2 : c + 1 + Math.floor(Math.random() * 3)));
      setOsd(true);
      clearTimeout(osdTimer.current);
      osdTimer.current = window.setTimeout(() => setOsd(false), TV_OSD_MS);
      setPhase("snow");
      later(() => setPhase("on"), TV_SNOW_MS);
      later(() => {
        setPhase("idle");
        busy.current = false;
      }, TV_SNOW_MS + TV_ON_MS);
    };
    if (photoRef.current) {
      setPhase("off");
      later(tune, TV_OFF_MS);
    } else tune();
  }, [playlist, settings.newFirst]);

  // primera foto (y cuando se queda sin foto)
  useEffect(() => {
    if (!photo) advance();
  }, [photo, advance, version]);

  // temporizador: cuando la foto ya está quieta, cuenta el tiempo y cambia de canal
  useEffect(() => {
    if (!photo || paused || phase !== "idle") return;
    const t = setTimeout(advance, settings.seconds * 1000);
    return () => clearTimeout(t);
  }, [photo, paused, phase, settings.seconds, advance]);

  // una foto nueva con "nuevas primero" no espera el tiempo entero: 1,5 s mínimo
  useEffect(() => {
    if (!settings.newFirst || !playlist.hasFresh() || paused || phase !== "idle") return;
    const t = setTimeout(advance, 1500);
    return () => clearTimeout(t);
  }, [version, settings.newFirst, playlist, paused, phase, advance]);

  // si la foto en pantalla se oculta desde el admin, se quita ya
  useEffect(() => {
    if (photo && !playlist.has(photo.id)) {
      photoRef.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- la lista viene de fuera (sondeo)
      setPhoto(null);
    }
  }, [version, photo, playlist]);

  useEffect(() => {
    if (skipTick) advance();
  }, [skipTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // glitch de vez en cuando (cada 3 a 9 s), solo con la foto quieta
  useEffect(() => {
    if (paused || phase !== "idle" || glitching) return;
    const t = setTimeout(() => setGlitching(true), 3000 + Math.random() * 6000);
    return () => clearTimeout(t);
  }, [paused, phase, glitching]);
  useEffect(() => {
    if (!glitching) return;
    const t = setTimeout(() => setGlitching(false), TV_GLITCH_MS);
    return () => clearTimeout(t);
  }, [glitching]);

  const screen = [s.tvScreen, s[`tv_${phase}`], glitching ? s.tvGlitch : ""].join(" ");
  return (
    <div className={s.tv} style={{ "--noise": noise ? `url(${noise})` : "none" } as React.CSSProperties}>
      <svg className={s.tvDefs} aria-hidden="true">
        {(["r", "g", "b"] as const).map((k) => (
          <filter key={k} id={`tv-${k}`} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={CHANNEL[k]} />
          </filter>
        ))}
      </svg>
      <div className={screen}>
        {photo && (
          <div className={s.tvPic}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={s.tvBg} src={photo.url} alt="" />
            <div className={s.tvRgb}>
              {(["r", "g", "b"] as const).map((k) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={k} className={`${s.tvImg} ${s[`tv${k.toUpperCase()}`]}`} src={photo.url} alt={k === "g" ? photo.name : ""} style={{ filter: `url(#tv-${k})` }} />
              ))}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={`${s.tvImg} ${s.tvSlice} ${s.tvSlice1}`} src={photo.url} alt="" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={`${s.tvImg} ${s.tvSlice} ${s.tvSlice2}`} src={photo.url} alt="" />
          </div>
        )}
        <div className={s.tvSnow} />
        <div className={s.tvLines} />
        <div className={s.tvRoll} />
        <div className={s.tvGlass} />
        {osd && <span className={s.tvOsd}>CH {String(channel).padStart(2, "0")}</span>}
        {settings.names && photo?.name && phase !== "snow" && <span className={s.tvName}>{photo.name}</span>}
      </div>
    </div>
  );
}

// ======================= Mosaico =======================
// Columnas tipo "masonry": cada foto se ve entera con su formato original
// (vertical, horizontal o cuadrada). Se van añadiendo fotos a la columna más
// corta hasta llenar la pantalla; la última de cada columna puede quedar cortada
// por el borde de abajo, como en un muro de fotos.

const GAP = 6; // px, igual que el CSS

function colsFor(n: number, landscape: boolean): number {
  if (landscape) return n >= 14 ? 6 : n >= 9 ? 5 : n >= 5 ? 4 : n >= 3 ? 3 : Math.max(1, n);
  return n >= 6 ? 3 : n >= 2 ? 2 : 1;
}

/** Alto / ancho de la foto (con límites solo para panorámicas extremas). */
function ratio(p: Photo): number {
  const r = p.w > 0 && p.h > 0 ? p.h / p.w : 1;
  return Math.min(3, Math.max(0.33, r));
}

type Tile = { photo: Photo; key: number; col: number };

function Mosaic({ playlist, settings, version, paused, skipTick }: ModeProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [tiles, setTiles] = useState<Tile[]>([]);
  const keyRef = useRef(0);
  const lastSlot = useRef(-1);
  const lastSwap = useRef(0);
  const busy = useRef(false);
  const count = playlist.items.length;
  const innerH = size.h - GAP * 2;
  // con pocas fotos, menos columnas (más anchas) para que lleguen a llenar la pantalla
  const sumRatio = playlist.items.reduce((a, p) => a + ratio(p), 0);
  let cols = colsFor(count, size.w >= size.h);
  const widthFor = (c: number) => Math.max(1, (size.w - GAP * (c + 1)) / c);
  while (cols > 1 && widthFor(cols) * sumRatio + GAP * count < cols * innerH * 1.05) cols--;
  const colW = widthFor(cols);

  useEffect(() => {
    lastSwap.current = Date.now(); // el primer cambio, pasado el tiempo normal
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // rellenar: quitar las ocultadas, recolocar si cambia el número de columnas,
  // añadir fotos a la columna más corta mientras quede hueco y quitar las que ya no se ven
  useEffect(() => {
    setTiles((cur) => {
      let next = cur.filter((t) => playlist.has(t.photo.id) && t.col < cols);
      const heights = () => {
        const hs = new Array(cols).fill(0);
        const tops: number[] = [];
        for (const t of next) {
          tops.push(hs[t.col]);
          hs[t.col] += colW * ratio(t.photo) + GAP;
        }
        return { hs, tops };
      };
      // fuera las que empiezan por debajo del borde
      const { tops } = heights();
      next = next.filter((_, i) => tops[i] < innerH);
      const used = new Set(next.map((t) => t.photo.id));
      for (let guard = 0; guard < count; guard++) {
        const { hs } = heights();
        let col = 0;
        for (let c = 1; c < cols; c++) if (hs[c] < hs[col]) col = c;
        if (hs[col] >= innerH) break;
        const p = playlist.next(false, used);
        if (!p || used.has(p.id)) break;
        used.add(p.id);
        next = [...next, { photo: p, key: ++keyRef.current, col }];
      }
      const same = next.length === cur.length && next.every((t, i) => t === cur[i]);
      return same ? cur : next;
    });
  }, [version, cols, colW, innerH, count, playlist, tiles]);

  const swap = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const shown = new Set(tiles.map((t) => t.photo.id));
      const p = playlist.next(settings.newFirst, shown);
      if (!p || shown.has(p.id)) return; // ya está en pantalla: no repetir
      if (!(await preload(p.url))) return;
      lastSwap.current = Date.now();
      let slot = Math.floor(Math.random() * Math.max(1, tiles.length));
      if (slot === lastSlot.current && tiles.length > 1) slot = (slot + 1) % tiles.length;
      lastSlot.current = slot;
      setTiles((cur) => cur.map((t, i) => (i === slot ? { photo: p, key: ++keyRef.current, col: t.col } : t)));
    } finally {
      busy.current = false;
    }
  }, [tiles, playlist, settings.newFirst]);

  useEffect(() => {
    if (paused || !tiles.length) return;
    // cuenta desde el último cambio: que la lista se refresque no retrasa el siguiente
    const gap = settings.newFirst && playlist.hasFresh() ? 1500 : settings.seconds * 1000;
    const t = setTimeout(swap, Math.max(0, lastSwap.current + gap - Date.now()));
    return () => clearTimeout(t);
  }, [paused, tiles, settings.seconds, settings.newFirst, swap, version, playlist]);

  useEffect(() => {
    if (skipTick) swap();
  }, [skipTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns: Tile[][] = Array.from({ length: cols }, () => []);
  tiles.forEach((t) => columns[t.col]?.push(t));

  return (
    <div ref={boxRef} className={s.mosaic}>
      {columns.map((col, c) => (
        <div key={c} className={s.mosaicCol}>
          {col.map((t) => (
            <div key={t.key} className={s.tile} style={{ aspectRatio: `1 / ${ratio(t.photo)}` }}>
              <div className={s.tileIn}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={t.photo.url} alt={t.photo.name} />
                {settings.names && t.photo.name && <span className={s.tileName}>{t.photo.name}</span>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ======================= Cayendo =======================

// Tres planos: las de detrás son pequeñas, lentas, oscuras y algo desenfocadas;
// las de delante, grandes y más rápidas. Así se nota la profundidad.
const LAYERS = [
  { w: [16, 20], dur: [24, 28], light: 0.55, blur: 1.4, z: 10 }, // fondo
  { w: [24, 28], dur: [17, 20], light: 0.8, blur: 0, z: 20 }, // medio
  { w: [33, 39], dur: [12, 14], light: 1, blur: 0, z: 30 }, // delante
];
const MIN_GAP_S = 0.1; // como mucho 10 fotos por segundo
const MAX_CARDS = 160; // con muchas fotos en el aire no se suelta otra hasta que alguna salga (no se cortan de golpe)
const THROW_SPEED = 450; // px/s: soltarla más rápido que esto = lanzarla
const GRAVITY = 1400; // px/s² para las lanzadas

type Card = { photo: Photo; key: number; layer: number; w: number /* vmin */ };

/** Estado físico de una foto (se mueve fuera de React, cada fotograma). */
type Body = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  drift: number; // deriva lateral al caer (px/s)
  fall: number; // velocidad de caída a ×1 (px/s)
  wPx: number;
  hPx: number;
  state: "fall" | "held" | "thrown";
  grab: { dx: number; dy: number; lastX: number; lastY: number; lastT: number; svx: number; svy: number };
};

const between = ([a, b]: number[]) => a + Math.random() * (b - a);

function Fall({ playlist, settings, version, paused, skipTick, fallSpeed }: ModeProps) {
  const [cards, setCards] = useState<Card[]>([]);
  const keyRef = useRef(0);
  const busy = useRef(false);
  const nextAt = useRef(0); // cuándo puede caer la siguiente
  const lastSpawn = useRef(0);
  const recentX = useRef<number[]>([]);
  const lastLayer = useRef(-1);
  const bodies = useRef(new Map<number, Body>());
  const els = useRef(new Map<number, HTMLDivElement>());
  const live = useRef({ settings, paused, fallSpeed });
  useEffect(() => {
    live.current = { settings, paused, fallSpeed };
  });

  const removeCard = useCallback((key: number) => {
    bodies.current.delete(key);
    setCards((cur) => cur.filter((c) => c.key !== key));
  }, []);

  const spawn = useCallback(async () => {
    if (busy.current || bodies.current.size >= MAX_CARDS) return;
    busy.current = true;
    const now = Date.now();
    lastSpawn.current = now;
    // el turno se reserva ANTES de cargar la foto: aunque tarde, no se juntan varias
    nextAt.current = now + Math.max(MIN_GAP_S, live.current.settings.seconds) * 1000;
    try {
      const p = playlist.next(live.current.settings.newFirst);
      if (!p || !(await preload(p.url))) return;
      // plano distinto del anterior
      const options = [0, 1, 2].filter((l) => l !== lastLayer.current);
      const layer = options[Math.floor(Math.random() * options.length)];
      lastLayer.current = layer;
      // posición a lo ancho lejos de las dos últimas
      let fx = Math.random();
      for (let i = 0; i < 12 && recentX.current.some((x) => Math.abs(x - fx) < 0.22); i++) fx = Math.random();
      recentX.current = [fx, ...recentX.current].slice(0, 2);
      const L = LAYERS[layer];
      const W = window.innerWidth;
      const H = window.innerHeight;
      const w = between(L.w);
      const wPx = (w * Math.min(W, H)) / 100;
      // alto aproximado: marco + foto (máx. 1,3 veces el ancho) + pie con el nombre
      const hPx = wPx * 0.92 * Math.min(p.h / p.w, 1.3) + wPx * 0.2;
      const key = ++keyRef.current;
      bodies.current.set(key, {
        x: fx * (W - wPx * 1.1),
        y: -hPx - 30,
        vx: 0,
        vy: 0,
        rot: (Math.random() - 0.5) * 20,
        vrot: (Math.random() - 0.5) * 3,
        drift: (Math.random() - 0.5) * 30,
        fall: (H + hPx + 60) / between(L.dur),
        wPx,
        hPx,
        state: "fall",
        grab: { dx: 0, dy: 0, lastX: 0, lastY: 0, lastT: 0, svx: 0, svy: 0 },
      });
      setCards((cur) => [...cur, { photo: p, key, layer, w }]);
    } finally {
      busy.current = false;
    }
  }, [playlist]);

  // reloj: mira 5 veces por segundo si toca soltar otra foto
  useEffect(() => {
    nextAt.current = Date.now() + 300;
    const t = setInterval(() => {
      const { settings: st, paused: pz } = live.current;
      const now = Date.now();
      if (pz) {
        nextAt.current = Math.max(nextAt.current, now + 200);
        return;
      }
      // una foto nueva con "nuevas primero" no espera el turno entero (pero sí 1,5 s desde la anterior)
      const due = st.newFirst && playlist.hasFresh() ? Math.min(nextAt.current, lastSpawn.current + 1500) : nextAt.current;
      if (now >= due) spawn();
    }, 40);
    return () => clearInterval(t);
  }, [spawn, playlist]);

  // física: cada fotograma se mueven las fotos y se pinta su posición directamente en el DOM
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const { paused: pz, fallSpeed: speed } = live.current;
      const W = window.innerWidth;
      const H = window.innerHeight;
      for (const [key, b] of bodies.current) {
        if (!pz && b.state === "fall") {
          // vuelve con suavidad a su caída normal (también después de soltarla sin impulso)
          const k = Math.min(1, dt * 3);
          b.vy += (b.fall * speed - b.vy) * k;
          b.vx += (b.drift - b.vx) * k;
          b.vrot += ((b.drift / 30) * 2 - b.vrot) * k;
        } else if (b.state === "thrown") {
          // las lanzadas siguen volando aunque el player esté en pausa
          b.vy += GRAVITY * dt;
          b.vx *= 1 - 0.25 * dt;
        }
        if (b.state === "thrown" || (!pz && b.state === "fall")) {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.rot += b.vrot * dt;
        }
        const out =
          b.y > H + 40 || (b.state === "thrown" && (b.x + b.wPx < -40 || b.x > W + 40 || b.y > H + 40));
        if (out && b.state !== "held") {
          removeCard(key);
          continue;
        }
        const el = els.current.get(key);
        if (el) el.style.transform = `translate(${b.x}px, ${b.y}px) rotate(${b.rot}deg)${b.state === "held" ? " scale(1.06)" : ""}`;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [removeCard]);

  // ---------- coger y lanzar ----------
  const onDown = (key: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const b = bodies.current.get(key);
    if (!b) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId); // sigue al dedo aunque se salga de la foto
    } catch {}
    b.state = "held";
    b.grab = { dx: e.clientX - b.x, dy: e.clientY - b.y, lastX: e.clientX, lastY: e.clientY, lastT: e.timeStamp, svx: 0, svy: 0 };
    const el = els.current.get(key);
    if (el) {
      el.style.zIndex = "1000";
      el.style.filter = "none";
      el.classList.add(s.cardHeld);
    }
  };
  const onMove = (key: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const b = bodies.current.get(key);
    if (!b || b.state !== "held") return;
    const g = b.grab;
    const dt = Math.max(1, e.timeStamp - g.lastT) / 1000;
    // velocidad suavizada del puntero: es la que se usa al soltar
    g.svx = g.svx * 0.6 + ((e.clientX - g.lastX) / dt) * 0.4;
    g.svy = g.svy * 0.6 + ((e.clientY - g.lastY) / dt) * 0.4;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    g.lastT = e.timeStamp;
    b.x = e.clientX - g.dx;
    b.y = e.clientY - g.dy;
    b.rot += (Math.max(-25, Math.min(25, g.svx * 0.02)) - b.rot) * 0.2; // se inclina hacia donde la mueves
  };
  const onUp = (key: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const b = bodies.current.get(key);
    if (!b || b.state !== "held") return;
    const g = b.grab;
    // si el dedo se quedó quieto antes de soltar, no hay impulso
    const still = e.timeStamp - g.lastT > 90;
    const vx = still ? 0 : g.svx;
    const vy = still ? 0 : g.svy;
    if (Math.hypot(vx, vy) > THROW_SPEED) {
      b.state = "thrown";
      b.vx = vx;
      b.vy = vy;
      b.vrot = vx * 0.35;
    } else {
      b.state = "fall";
      b.vx = vx * 0.3;
      b.vy = vy * 0.3;
    }
    els.current.get(key)?.classList.remove(s.cardHeld);
  };

  // quitar las que se ocultan desde el admin
  useEffect(() => {
    setCards((cur) => {
      const gone = cur.filter((c) => !playlist.has(c.photo.id));
      if (!gone.length) return cur;
      for (const c of gone) bodies.current.delete(c.key);
      return cur.filter((c) => playlist.has(c.photo.id));
    });
  }, [version, playlist]);

  useEffect(() => {
    if (skipTick) spawn();
  }, [skipTick]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={s.fall} onDoubleClick={(e) => e.stopPropagation()}>
      {cards.map((c) => {
        const L = LAYERS[c.layer];
        return (
          <div
            key={c.key}
            ref={(el) => {
              if (el) {
                els.current.set(c.key, el);
                const b = bodies.current.get(c.key);
                if (b && !el.style.transform) el.style.transform = `translate(${b.x}px, ${b.y}px) rotate(${b.rot}deg)`;
              } else els.current.delete(c.key);
            }}
            className={`${s.card} ${c.layer === 2 ? s.cardFront : c.layer === 0 ? s.cardBack : ""}`}
            onPointerDown={onDown(c.key)}
            onPointerMove={onMove(c.key)}
            onPointerUp={onUp(c.key)}
            onPointerCancel={onUp(c.key)}
            style={
              {
                "--w": `${c.w}vmin`,
                zIndex: L.z,
                filter: `brightness(${L.light})${L.blur ? ` blur(${L.blur}px)` : ""}`,
              } as React.CSSProperties
            }
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={c.photo.url} alt={c.photo.name} draggable={false} />
            {settings.names && c.photo.name ? <span>{c.photo.name}</span> : <span>&nbsp;</span>}
          </div>
        );
      })}
    </div>
  );
}

// ======================= Vuelo =======================
// Las fotos vienen desde el fondo hacia la cámara, repartidas por la pantalla. Se ven nítidas;
// solo las del fondo del todo, un poco desenfocadas. Cada tantas fotos (ajuste del admin) pasa el
// logo del evento, volando como una foto más. Fotos y logo se pueden coger y lanzar.

const FLY = {
  far: 4200, // donde aparecen
  near: 220, // donde desaparecen (ya pasaron la cámara)
  focus: 1300, // distancia nítida: ahí una foto se ve a su tamaño real
  lens: 1100, // escala = lens / distancia
  travel: 13, // segundos de recorrido a ×1
  inFlight: 22, // fotos a la vez
  blurFrom: 2900, // solo las que están más lejos que esto se desenfocan
  blurFar: 4, // desenfoque máximo (px de pantalla) de las del fondo del todo
};

type Flyer = { key: number; kind: "photo" | "logo"; photo?: Photo; w: number; h: number; fresh: boolean };
type FlyBody = {
  x: number; // posición en el mundo (esquina de arriba a la izquierda)
  y: number;
  z: number; // distancia a la cámara
  w: number;
  h: number;
  blur: number;
  fresh: boolean;
  // coger y lanzar (como en Cayendo)
  state: "fly" | "held" | "thrown";
  vx: number; // velocidad lateral en unidades del mundo por segundo
  vy: number;
  rot: number;
  vrot: number;
  grab: { lastX: number; lastY: number; lastT: number; svx: number; svy: number };
};
const newGrab = () => ({ lastX: 0, lastY: 0, lastT: 0, svx: 0, svy: 0 });
const FLY_THROW = 450; // px/s en pantalla: soltarla más rápido que esto = lanzarla

function Fly({ playlist, settings, version, paused, skipTick, fallSpeed, logoUrl }: ModeProps & { logoUrl: string | null }) {
  const [flyers, setFlyers] = useState<Flyer[]>([]);
  const bodies = useRef(new Map<number, FlyBody>());
  const els = useRef(new Map<number, HTMLDivElement>());
  const keyRef = useRef(0);
  const busy = useRef(false);
  const sinceLogo = useRef(0);
  const live = useRef({ settings, paused, fallSpeed, logoUrl });
  useEffect(() => {
    live.current = { settings, paused, fallSpeed, logoUrl };
  });

  /** Lanza una foto (o el logo) desde el fondo; `z` permite empezar ya a medio camino. */
  const spawn = useCallback(
    async (z = FLY.far) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const { settings: st, logoUrl: lu } = live.current;
        const key = ++keyRef.current;
        // medio ancho de la pantalla, en unidades del mundo, a la distancia de enfoque
        const H = window.innerHeight;
        const W = window.innerWidth;
        const halfW = ((W / 2) * 1000) / H;
        const halfH = 500;
        // repartidas, dejando libre el centro para que no tapen la pantalla al acercarse
        // (al acercarse se abren hacia los lados y salen de la pantalla antes de llegar a la cámara)
        const spread = () => {
          let x: number;
          let y: number;
          do {
            x = (Math.random() * 2 - 1) * halfW * 2.3;
            y = (Math.random() * 2 - 1) * halfH * 2.1;
          } while (Math.abs(x) < halfW * 0.45 && Math.abs(y) < halfH * 0.5);
          return { x, y };
        };
        // el logo: una vez cada `logoEvery` fotos, y vuela como una foto más (desde cualquier sitio)
        if (lu && sinceLogo.current >= st.logoEvery && z === FLY.far) {
          sinceLogo.current = 0;
          const size = await imageSize(lu);
          if (!size) return;
          const w = 420 + Math.random() * 120;
          const h = w * Math.min(2, Math.max(0.15, size.h / size.w));
          const { x, y } = spread();
          bodies.current.set(key, {
            x: x - w / 2,
            y: y - h / 2,
            z,
            w,
            h,
            blur: -1,
            fresh: false,
            state: "fly",
            vx: 0,
            vy: 0,
            rot: 0,
            vrot: 0,
            grab: newGrab(),
          });
          setFlyers((cur) => [...cur, { key, kind: "logo", w, h, fresh: false }]);
          return;
        }
        const fresh = st.newFirst && playlist.hasFresh();
        const p = playlist.next(st.newFirst);
        if (!p || !(await preload(p.url))) return;
        sinceLogo.current++;
        const aspect = Math.min(1.8, Math.max(0.5, p.h / p.w));
        const w = fresh ? 560 : 300 + Math.random() * 190;
        const h = w * aspect;
        let x: number;
        let y: number;
        if (fresh) {
          // las nuevas vienen por el centro, más grandes
          x = (Math.random() - 0.5) * halfW * 0.5;
          y = (Math.random() - 0.5) * halfH * 0.4;
        } else ({ x, y } = spread());
        bodies.current.set(key, {
          x: x - w / 2,
          y: y - h / 2,
          z,
          w,
          h,
          blur: -1,
          fresh,
          state: "fly",
          vx: 0,
          vy: 0,
          rot: 0,
          vrot: 0,
          grab: newGrab(),
        });
        setFlyers((cur) => [...cur, { key, kind: "photo", photo: p, w, h, fresh }]);
      } finally {
        busy.current = false;
      }
    },
    [playlist],
  );

  // al empezar, la pantalla ya tiene fotos a distintas distancias (no arranca vacía)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (let i = 0; i < FLY.inFlight - 3 && !cancelled; i++) {
        await spawn(FLY.near + 300 + Math.random() * (FLY.far - FLY.near - 300));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [spawn]);

  // movimiento: cada fotograma acerca todas a la cámara y suelta una nueva cuando toca
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const { paused: pz, fallSpeed: speed } = live.current;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const u = H / 1000; // píxeles por unidad del mundo
      const v = ((FLY.far - FLY.near) / FLY.travel) * speed;
      if (!pz) {
        acc += dt;
        const every = FLY.travel / speed / FLY.inFlight;
        if (acc >= every) {
          acc = 0;
          spawn();
        }
      }
      for (const [key, b] of bodies.current) {
        // la que tienes cogida se queda a su distancia; las lanzadas siguen aunque esté en pausa
        if (b.state === "fly" && !pz) b.z -= v * dt;
        if (b.state === "thrown") {
          b.z -= v * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.vx *= 1 - 0.3 * dt;
          b.vy *= 1 - 0.3 * dt;
          b.rot += b.vrot * dt;
        } else if (b.state === "fly" && !pz && b.rot !== 0) {
          b.rot *= 1 - Math.min(1, dt * 2); // vuelve a ponerse recta poco a poco
        }
        const el = els.current.get(key);
        const sc = FLY.lens / b.z;
        const tx = W / 2 + b.x * u * sc;
        const ty = H / 2 + b.y * u * sc;
        const sw = b.w * u * sc;
        const sh = b.h * u * sc;
        const outside = tx > W + 80 || ty > H + 80 || tx + sw < -80 || ty + sh < -80;
        if (b.state !== "held" && (b.z <= FLY.near || (b.state === "thrown" && outside))) {
          bodies.current.delete(key);
          setFlyers((cur) => cur.filter((f) => f.key !== key));
          continue;
        }
        if (!el) continue;
        // aparece poco a poco en el fondo y se desvanece al pasar junto a la cámara
        const fadeIn = Math.min(1, (FLY.far - b.z) / (FLY.far * 0.2));
        const fadeOut = Math.min(1, (b.z - FLY.near) / 500);
        el.style.opacity = b.state === "held" ? "1" : String(Math.max(0, Math.min(fadeIn, fadeOut)));
        const lw = (b.w * u) / 2;
        const lh = (b.h * u) / 2;
        const turn = b.rot ? ` translate(${lw}px, ${lh}px) rotate(${b.rot}deg) translate(${-lw}px, ${-lh}px)` : "";
        el.style.transform = `translate(${tx}px, ${ty}px) scale(${sc * (b.state === "held" ? 1.05 : 1)})${turn}`;
        el.style.zIndex = b.state === "fly" ? String(Math.round(10000 - b.z)) : "20000";
        // (el filtro va antes de la escala: se divide para que el desenfoque se vea igual en pantalla)
        // casi todo nítido: solo las del fondo del todo se desenfocan (y se oscurecen) un poco
        const away = Math.max(0, (b.z - FLY.blurFrom) / (FLY.far - FLY.blurFrom));
        const screenBlur = Math.round(away * FLY.blurFar * 2) / 2;
        if (screenBlur !== b.blur) {
          b.blur = screenBlur;
          const dim = 1 - away * 0.25;
          el.style.filter = `blur(${(screenBlur / sc / u).toFixed(2)}px) brightness(${dim.toFixed(2)})`;
        }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [spawn]);

  // quitar las que se ocultan desde el admin
  useEffect(() => {
    setFlyers((cur) => {
      const gone = cur.filter((f) => f.kind === "photo" && f.photo && !playlist.has(f.photo.id));
      if (!gone.length) return cur;
      for (const f of gone) bodies.current.delete(f.key);
      return cur.filter((f) => !gone.includes(f));
    });
  }, [version, playlist]);

  useEffect(() => {
    if (skipTick) spawn();
  }, [skipTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- coger y lanzar ----------
  const onDown = (key: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const b = bodies.current.get(key);
    if (!b) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    b.state = "held";
    b.grab = { lastX: e.clientX, lastY: e.clientY, lastT: e.timeStamp, svx: 0, svy: 0 };
    e.currentTarget.classList.add(s.flyHeld);
    e.currentTarget.style.filter = "none";
    b.blur = -1;
  };
  const onMove = (key: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const b = bodies.current.get(key);
    if (!b || b.state !== "held") return;
    const g = b.grab;
    const dt = Math.max(1, e.timeStamp - g.lastT) / 1000;
    const dx = e.clientX - g.lastX;
    const dy = e.clientY - g.lastY;
    g.svx = g.svx * 0.6 + (dx / dt) * 0.4;
    g.svy = g.svy * 0.6 + (dy / dt) * 0.4;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    g.lastT = e.timeStamp;
    // de píxeles de pantalla a unidades del mundo a la distancia de la foto
    const k = (window.innerHeight / 1000) * (FLY.lens / b.z);
    b.x += dx / k;
    b.y += dy / k;
    b.rot += (Math.max(-25, Math.min(25, g.svx * 0.02)) - b.rot) * 0.2; // se inclina hacia donde la mueves
  };
  const onUp = (key: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const b = bodies.current.get(key);
    if (!b || b.state !== "held") return;
    const g = b.grab;
    const still = e.timeStamp - g.lastT > 90; // si se quedó quieta antes de soltar, no hay impulso
    const vx = still ? 0 : g.svx;
    const vy = still ? 0 : g.svy;
    const k = (window.innerHeight / 1000) * (FLY.lens / b.z);
    if (Math.hypot(vx, vy) > FLY_THROW) {
      b.state = "thrown";
      b.vx = (vx / k) * 1.6;
      b.vy = (vy / k) * 1.6;
      b.vrot = vx * 0.35;
    } else b.state = "fly";
    e.currentTarget.classList.remove(s.flyHeld);
  };

  const u = typeof window === "undefined" ? 1 : window.innerHeight / 1000;
  return (
    <div className={s.fly} onDoubleClick={(e) => e.stopPropagation()}>
      {flyers.map((f) => (
        <div
          key={f.key}
          ref={(el) => {
            if (el) {
              els.current.set(f.key, el);
              if (!el.style.transform) el.style.opacity = "0";
            } else els.current.delete(f.key);
          }}
          className={f.kind === "logo" ? s.flyLogo : s.flyCard}
          style={{ width: f.w * u, height: f.h * u }}
          onPointerDown={onDown(f.key)}
          onPointerMove={onMove(f.key)}
          onPointerUp={onUp(f.key)}
          onPointerCancel={onUp(f.key)}
        >
          {f.kind === "logo" && logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" draggable={false} />
          ) : f.photo ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.photo.url} alt={f.photo.name} draggable={false} />
              {settings.names && f.photo.name && <span className={s.flyName}>{f.photo.name}</span>}
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}
