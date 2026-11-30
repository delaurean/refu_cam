"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPhotos, readEvent, type PhotoList } from "@/lib/client";
import { DEFAULT_PLAYER, type Photo, type PlayerSettings } from "@/lib/types";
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
  const [settings, setSettings] = useState<PlayerSettings>(DEFAULT_PLAYER);
  const [name, setName] = useState("");
  const [items, setItems] = useState<Photo[]>([]);
  const [hud, setHud] = useState<Hud>({ online: true, count: 0, paused: false });
  const [showHud, setShowHud] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idle, setIdle] = useState(false);
  const [playlist] = useState(() => new Playlist());
  const [version, setVersion] = useState(0); // sube cuando cambia la lista
  const [skipTick, setSkipTick] = useState(0); // tecla N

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
    const tick = async () => {
      try {
        apply(await fetchPhotos(eventId, { player: true }), true);
        setError(null);
      } catch (e) {
        const cached = (e as { cached?: PhotoList }).cached;
        if (cached) apply(cached, false);
        else setHud((h) => ({ ...h, online: false }));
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

  const common = { playlist, settings, version, paused: hud.paused, skipTick };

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
      ) : (
        <Single {...common} />
      )}

      {!hud.online && <span className={s.offline}>sin conexión · sigue con las fotos guardadas</span>}
      {showHud && (
        <div className={s.hud}>
          <strong>{name}</strong>
          <span>{hud.count} fotos visibles · modo {settings.mode === "single" ? "una a una" : settings.mode === "mosaic" ? "mosaico" : "cayendo"} · {settings.seconds} s</span>
          <span>{hud.online ? "conectado" : "sin conexión"}{hud.paused ? " · PAUSA" : ""}</span>
          <span className={s.keys}>F pantalla completa · Espacio pausa · N siguiente · H ocultar</span>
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

type ModeProps = { playlist: Playlist; settings: PlayerSettings; version: number; paused: boolean; skipTick: number };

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

// ======================= Mosaico =======================

function gridFor(n: number, landscape: boolean): [number, number] {
  // nunca más casillas que fotos: las que sobran van entrando por turnos
  const g: [number, number] = n >= 15 ? [5, 3] : n >= 12 ? [4, 3] : n >= 9 ? [3, 3] : n >= 6 ? [3, 2] : n >= 4 ? [2, 2] : n >= 2 ? [2, 1] : [1, 1];
  return landscape ? g : [g[1], g[0]];
}

type Tile = { photo: Photo; key: number };

function Mosaic({ playlist, settings, version, paused, skipTick }: ModeProps) {
  const [landscape, setLandscape] = useState(() => window.innerWidth >= window.innerHeight);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const keyRef = useRef(0);
  const lastSlot = useRef(-1);
  const lastSwap = useRef(0);
  const busy = useRef(false);
  const count = playlist.items.length;
  const [cols, rows] = gridFor(count, landscape);
  const slots = cols * rows;

  useEffect(() => {
    lastSwap.current = Date.now(); // el primer cambio, pasado el tiempo normal
  }, []);

  useEffect(() => {
    const r = () => setLandscape(window.innerWidth >= window.innerHeight);
    window.addEventListener("resize", r);
    return () => window.removeEventListener("resize", r);
  }, []);

  // rellenar huecos y quitar las fotos ocultadas
  useEffect(() => {
    setTiles((cur) => {
      let next = cur.filter((t) => playlist.has(t.photo.id)).slice(0, slots);
      if (next.length < slots) {
        const used = new Set(next.map((t) => t.photo.id));
        const add: Tile[] = [];
        for (let i = 0; i < count && next.length + add.length < slots; i++) {
          const p = playlist.next(false, used);
          if (!p || used.has(p.id)) break;
          used.add(p.id);
          add.push({ photo: p, key: ++keyRef.current });
        }
        next = [...next, ...add];
      }
      return next;
    });
  }, [version, slots, count, playlist]);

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
      setTiles((cur) => cur.map((t, i) => (i === slot ? { photo: p, key: ++keyRef.current } : t)));
    } finally {
      busy.current = false;
    }
  }, [tiles, playlist, settings.newFirst, count, slots]);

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

  return (
    <div className={s.mosaic} style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
      {tiles.map((t, i) => (
        <div key={i} className={s.tile}>
          <div key={t.key} className={s.tileIn}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={t.photo.url} alt={t.photo.name} />
            {settings.names && t.photo.name && <span className={s.tileName}>{t.photo.name}</span>}
          </div>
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
const MIN_GAP_S = 2; // nunca más de una foto cada 2 s, aunque el admin ponga menos

type Card = {
  photo: Photo;
  key: number;
  x0: number;
  x1: number;
  r0: number;
  r1: number;
  w: number;
  dur: number;
  layer: number;
};

const between = ([a, b]: number[]) => a + Math.random() * (b - a);

function Fall({ playlist, settings, version, paused, skipTick }: ModeProps) {
  const [cards, setCards] = useState<Card[]>([]);
  const keyRef = useRef(0);
  const busy = useRef(false);
  const nextAt = useRef(0); // cuándo puede caer la siguiente
  const lastSpawn = useRef(0);
  const recentX = useRef<number[]>([]);
  const lastLayer = useRef(-1);
  const live = useRef({ settings, paused });
  useEffect(() => {
    live.current = { settings, paused };
  });

  const spawn = useCallback(async () => {
    if (busy.current) return;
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
      let x0 = Math.random();
      for (let i = 0; i < 12 && recentX.current.some((x) => Math.abs(x - x0) < 0.22); i++) x0 = Math.random();
      recentX.current = [x0, ...recentX.current].slice(0, 2);
      const L = LAYERS[layer];
      const card: Card = {
        photo: p,
        key: ++keyRef.current,
        x0,
        x1: Math.min(1, Math.max(0, x0 + (Math.random() - 0.5) * 0.3)),
        r0: (Math.random() - 0.5) * 20,
        r1: (Math.random() - 0.5) * 36,
        w: between(L.w),
        dur: between(L.dur),
        layer,
      };
      setCards((cur) => [...cur.slice(-30), card]);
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
    }, 200);
    return () => clearInterval(t);
  }, [spawn, playlist]);

  // quitar las que se ocultan desde el admin
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la lista viene de fuera (sondeo)
    setCards((cur) => (cur.some((c) => !playlist.has(c.photo.id)) ? cur.filter((c) => playlist.has(c.photo.id)) : cur));
  }, [version, playlist]);

  useEffect(() => {
    if (skipTick) spawn();
  }, [skipTick]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={paused ? `${s.fall} ${s.fallPaused}` : s.fall}>
      {cards.map((c) => {
        const L = LAYERS[c.layer];
        return (
          <div
            key={c.key}
            className={`${s.card} ${c.layer === 2 ? s.cardFront : c.layer === 0 ? s.cardBack : ""}`}
            onAnimationEnd={() => setCards((cur) => cur.filter((x) => x.key !== c.key))}
            style={
              {
                "--x0": c.x0,
                "--x1": c.x1,
                "--r0": `${c.r0}deg`,
                "--r1": `${c.r1}deg`,
                "--w": `${c.w}vmin`,
                "--dur": `${c.dur}s`,
                zIndex: L.z,
                filter: `brightness(${L.light})${L.blur ? ` blur(${L.blur}px)` : ""}`,
              } as React.CSSProperties
            }
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={c.photo.url} alt={c.photo.name} />
            {settings.names && c.photo.name ? <span>{c.photo.name}</span> : <span>&nbsp;</span>}
          </div>
        );
      })}
    </div>
  );
}
