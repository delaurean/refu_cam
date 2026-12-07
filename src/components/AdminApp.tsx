"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  createEvent,
  deleteEvent,
  deletePhoto,
  fetchEvent,
  fetchContacts,
  pollPhotos,
  HttpError,
  listEvents,
  logoSrc,
  removeLogo,
  setPhotoStatus,
  timeAgo,
  updateEvent,
  uploadLogo,
  type AdminEvent,
} from "@/lib/client";
import { prepareLogo, type LogoBg } from "@/lib/logo";
import { applyBackground } from "@/lib/theme";
import { FILTERS, type Contact, type EventColors, type EventConfig, type FilterId, type LogoPos, type Photo, type PlayerMode, type ScreenPos } from "@/lib/types";
import { downloadZip } from "@/lib/zip";
import s from "./AdminApp.module.css";

const goLogin = () => window.location.replace(`/admin/login${window.location.search}`);
const logout = () => fetch("/api/admin/logout", { method: "POST" }).finally(goLogin);

function handle(e: unknown, setError: (m: string) => void) {
  if (e instanceof HttpError && e.status === 401) return goLogin();
  setError(e instanceof Error ? e.message : String(e));
}

export default function AdminApp() {
  const [eventId] = useState(() => new URLSearchParams(window.location.search).get("e"));
  return eventId ? <EventAdmin id={eventId} /> : <EventList />;
}

// ======================= Paneles plegables =======================

type PanelsState = { open: Record<string, boolean>; toggle: (id: string) => void };
const PanelsCtx = createContext<PanelsState>({ open: {}, toggle: () => {} });
const PANELS = ["enlaces", "player", "colores", "fotos", "album", "sorteo", "evento"];
const PANELS_KEY = "rc:admin:paneles";

/** Sección del admin que se abre y se cierra pulsando su título (el contenido no se pierde al cerrarla). */
function Panel({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const { open, toggle } = useContext(PanelsCtx);
  const isOpen = open[id] !== false;
  return (
    <section className={isOpen ? s.panel : `${s.panel} ${s.panelClosed}`}>
      <button type="button" className={s.panelHead} onClick={() => toggle(id)} aria-expanded={isOpen} aria-controls={`panel-${id}`}>
        <h2>{title}</h2>
        <svg className={isOpen ? s.chevOpen : s.chev} viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div id={`panel-${id}`} className={s.panelBody} hidden={!isOpen}>
        {children}
      </div>
    </section>
  );
}

function usePanels(): PanelsState & { setAll: (v: boolean) => void } {
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(PANELS_KEY) ?? "{}");
    } catch {
      return {};
    }
  });
  const store = (next: Record<string, boolean>) => {
    try {
      localStorage.setItem(PANELS_KEY, JSON.stringify(next));
    } catch {}
    return next;
  };
  return {
    open,
    toggle: (id) => setOpen((cur) => store({ ...cur, [id]: cur[id] === false })),
    setAll: (v) => setOpen(store(Object.fromEntries(PANELS.map((id) => [id, v])))),
  };
}

// ======================= Lista de eventos =======================

function EventList() {
  const [events, setEvents] = useState<AdminEvent[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listEvents()
      .then(setEvents)
      .catch((e) => handle(e, setError));
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const ev = await createEvent(name.trim());
      window.location.href = `/admin?e=${ev.id}`;
    } catch (err) {
      handle(err, setError);
      setBusy(false);
    }
  };

  return (
    <main className={s.page}>
      <header className={s.top}>
        <span className={s.brand}>refu_cam</span>
        <h1>Eventos</h1>
        <span className={s.grow} />
        <button onClick={logout}>Salir</button>
      </header>

      <form className={s.newEvent} onSubmit={create}>
        <input type="text" placeholder="Nombre del evento (p. ej. Boda Ana y Leo)" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <button className="primary" disabled={!name.trim() || busy}>
          Crear evento
        </button>
      </form>
      {error && <p className={s.error}>{error}</p>}

      {events === null ? (
        <p className={s.muted}>Cargando…</p>
      ) : events.length === 0 ? (
        <p className={s.muted}>Todavía no hay eventos. Crea el primero arriba.</p>
      ) : (
        <div className={s.eventGrid}>
          {events.map((ev) => (
            <a key={ev.id} className={s.eventCard} href={`/admin?e=${ev.id}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {ev.logo.url ? <img src={logoSrc(ev.id, ev.logo)!} alt="" className={s.eventLogo} /> : <span className={s.eventLogo} />}
              <strong>{ev.name}</strong>
              <span className={s.muted}>
                {ev.photoCount ?? 0} fotos · {new Date(ev.createdAt).toLocaleDateString("es")}
              </span>
              <span className={ev.open ? s.badgeOn : s.badge}>{ev.open ? "Abierto" : "Cerrado"}</span>
            </a>
          ))}
        </div>
      )}
    </main>
  );
}

// ======================= Un evento =======================

/** Lo que se cambia con el botón Guardar. */
const editable = (e: EventConfig) => ({
  name: e.name.trim(),
  open: e.open,
  filters: e.filters,
  logo: { pos: e.logo.pos, size: e.logo.size, inPhoto: e.logo.inPhoto, screen: e.logo.screen },
  player: e.player,
  slug: (e.slug ?? "").trim(),
  rainbowSpeed: e.rainbowSpeed,
  colors: e.colors,
});

type Tab = "all" | "visible" | "hidden";

function EventAdmin({ id }: { id: string }) {
  const [ev, setEv] = useState<EventConfig | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [tab, setTab] = useState<Tab>("all");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [zoom, setZoom] = useState<Photo | null>(null);
  // los ajustes se editan en un borrador y solo se aplican al pulsar Guardar
  const [draft, setDraft] = useState<EventConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);
  const panels = usePanels();
  // el fondo del admin se ve al momento al tocar el color (aunque no se haya guardado)
  const adminBg = draft?.colors.admin ?? ev?.colors.admin;
  useEffect(() => {
    if (adminBg) applyBackground(adminBg);
  }, [adminBg]);

  useEffect(() => {
    fetchEvent<EventConfig>(id)
      .then((e) => {
        if (!("albumKey" in e)) return goLogin();
        setEv(e);
        setDraft(e);
      })
      .catch((e) => handle(e, setError));
  }, [id]);

  // solo se descarga la lista cuando cambia (versión); si no, la respuesta son unos pocos bytes
  const ver = useRef<number | null>(null);
  const refresh = useCallback(() => {
    pollPhotos(id, { all: true, ver: ver.current })
      .then((d) => {
        setNow(Date.now());
        if (d.unchanged) return;
        ver.current = d.ver;
        setPhotos(d.items);
      })
      .catch((e) => {
        if (e instanceof HttpError && e.status === 401) goLogin();
      });
  }, [id]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const dirty = !!ev && !!draft && JSON.stringify(editable(ev)) !== JSON.stringify(editable(draft));

  const change: Change = (patch) => {
    setDraft((d) => (d ? { ...d, ...(typeof patch === "function" ? patch(d) : patch) } : d));
    setSavedMsg(false);
  };

  const saveDraft = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const next = await updateEvent(id, editable(draft));
      setEv(next);
      setDraft(next);
      setError(null);
      setSavedMsg(true);
    } catch (e) {
      handle(e, setError);
    } finally {
      setSaving(false);
    }
  };

  // el logo se sube o se quita al momento: se actualiza también en el borrador sin tocar lo demás
  const onLogoChange = (next: EventConfig) => {
    setEv(next);
    setDraft((d) => (d ? { ...d, logo: { ...d.logo, url: next.logo.url } } : next));
  };

  const newAlbumKey = async () => {
    if (!confirm("El enlace de álbum anterior dejará de funcionar. ¿Seguro?")) return;
    try {
      const next = await updateEvent(id, { newAlbumKey: true });
      setEv((cur) => (cur ? { ...cur, albumKey: next.albumKey } : next));
    } catch (e) {
      handle(e, setError);
    }
  };

  // avisar si se cierra la página con cambios sin guardar
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const toggle = async (p: Photo) => {
    const status = p.status === "visible" ? "hidden" : "visible";
    setPhotos((list) => list.map((x) => (x.id === p.id ? { ...x, status } : x)));
    try {
      await setPhotoStatus(id, p.id, status);
    } catch (e) {
      handle(e, setError);
      refresh();
    }
  };

  const remove = async (p: Photo) => {
    if (!confirm("¿Borrar esta foto para siempre? No se puede deshacer.")) return;
    setPhotos((list) => list.filter((x) => x.id !== p.id));
    setZoom(null);
    try {
      await deletePhoto(id, p.id);
    } catch (e) {
      handle(e, setError);
      refresh();
    }
  };

  if (!ev || !draft)
    return (
      <main className={s.page}>
        <p className={error ? s.error : s.muted}>{error ?? "Cargando…"}</p>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- recarga a propósito: /admin sin ?e= */}
        {error && <a href="/admin">← Volver a los eventos</a>}
      </main>
    );

  const visible = photos.filter((p) => p.status === "visible").length;
  const shown = [...photos].reverse().filter((p) => tab === "all" || p.status === tab);

  return (
    <main className={s.page}>
      <header className={s.top}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- recarga a propósito: /admin sin ?e= */}
        <a href="/admin" className={s.back}>
          ← Eventos
        </a>
        <h1>{ev.name}</h1>
        <span className={ev.open ? s.badgeOn : s.badge}>{ev.open ? "Abierto" : "Cerrado"}</span>
        <span className={s.grow} />
        <button onClick={logout}>Salir</button>
      </header>
      {error && <p className={s.error}>{error}</p>}

      <div className={s.layout}>
        <section className={s.photos}>
          <div className={s.tabs}>
            {(
              [
                ["all", `Todas (${photos.length})`],
                ["visible", `Visibles (${visible})`],
                ["hidden", `Ocultas (${photos.length - visible})`],
              ] as [Tab, string][]
            ).map(([t, label]) => (
              <button key={t} className={tab === t ? s.tabOn : s.tab} onClick={() => setTab(t)}>
                {label}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className={s.muted}>{photos.length ? "No hay fotos en esta vista." : "Todavía no hay fotos. Comparte el enlace o el QR."}</p>
          ) : (
            <div className={s.grid}>
              {shown.map((p) => (
                <figure key={p.id} className={p.status === "hidden" ? s.thumbHidden : s.thumb}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.thumbUrl} alt={p.name} loading="lazy" onClick={() => setZoom(p)} />
                  <figcaption>
                    <span className={s.thumbName}>{p.name || "—"}</span>
                    <span className={s.muted}>{timeAgo(p.createdAt, now)}</span>
                  </figcaption>
                  <div className={s.thumbActions}>
                    <button onClick={() => toggle(p)}>{p.status === "visible" ? "Ocultar" : "Mostrar"}</button>
                    <button className="danger" onClick={() => remove(p)} aria-label="Borrar">
                      ✕
                    </button>
                  </div>
                </figure>
              ))}
            </div>
          )}
        </section>

        <aside className={s.side}>
          <div className={dirty ? s.saveBarDirty : s.saveBar}>
            <span>{dirty ? "Hay cambios sin guardar" : savedMsg ? "Cambios guardados ✓" : "Todo guardado"}</span>
            <span className={s.grow} />
            <button onClick={() => setDraft(ev)} disabled={!dirty || saving}>
              Descartar
            </button>
            <button className="primary" onClick={saveDraft} disabled={!dirty || saving || !draft.name.trim()}>
              {saving ? "Guardando…" : "Guardar"}
            </button>
          </div>
          <div className={s.panelTools}>
            <button type="button" className={s.linkish} onClick={() => panels.setAll(true)}>
              Abrir todo
            </button>
            <button type="button" className={s.linkish} onClick={() => panels.setAll(false)}>
              Cerrar todo
            </button>
          </div>
          <PanelsCtx.Provider value={panels}>
          <LinksPanel ev={ev} onNewKey={newAlbumKey} />
          <PlayerPanel cfg={draft} change={change} />
          <ColorsPanel cfg={draft} change={change} />
          <PhotoPanel ev={ev} cfg={draft} change={change} onLogoChange={onLogoChange} setError={setError} />
          <DownloadPanel ev={ev} photos={photos} />
          <RafflePanel ev={ev} photoCount={photos.length} setError={setError} />
          <DangerPanel ev={ev} cfg={draft} change={change} setError={setError} />
          </PanelsCtx.Provider>
        </aside>
      </div>

      {zoom && (
        <div className={s.zoom} onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom.url} alt={zoom.name} />
          <div className={s.zoomBar} onClick={(e) => e.stopPropagation()}>
            <span>
              {zoom.name || "Sin nombre"} · {FILTERS.find((f) => f.id === zoom.filter)?.label} · {timeAgo(zoom.createdAt, now)}
            </span>
            <span className={s.grow} />
            <button
              onClick={() => {
                toggle(zoom);
                setZoom(null);
              }}
            >
              {zoom.status === "visible" ? "Ocultar" : "Mostrar"}
            </button>
            <button className="danger" onClick={() => remove(zoom)}>
              Borrar
            </button>
            <button onClick={() => setZoom(null)}>Cerrar</button>
          </div>
        </div>
      )}
    </main>
  );
}

// ---------- Enlaces y QR ----------

function CopyRow({ label, url }: { label: string; url: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className={s.linkRow}>
      <span className={s.linkLabel}>{label}</span>
      <code className={s.url}>{url.replace(/^https?:\/\//, "")}</code>
      <div className={s.linkBtns}>
        <button
          onClick={() =>
            navigator.clipboard.writeText(url).then(() => {
              setDone(true);
              setTimeout(() => setDone(false), 1500);
            })
          }
        >
          {done ? "Copiado" : "Copiar"}
        </button>
        <a className={s.btnLink} href={url} target="_blank" rel="noreferrer">
          Abrir
        </a>
      </div>
    </div>
  );
}

function LinksPanel({ ev, onNewKey }: { ev: EventConfig; onNewKey: () => void }) {
  const origin = window.location.origin;
  const guest = ev.slug ? `${origin}/${ev.slug}` : `${origin}/?e=${ev.id}`;
  const player = `${origin}/player?e=${ev.id}`;
  const album = `${origin}/album?e=${ev.id}&k=${ev.albumKey}`;
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(guest, { width: 1024, margin: 2, errorCorrectionLevel: "M" }).then(setQr);
  }, [guest]);
  return (
    <Panel id="enlaces" title="Enlaces">
      <div className={s.qrRow}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {qr && <img src={qr} alt="QR para los invitados" className={s.qr} />}
        <div className={s.qrText}>
          <p className={s.muted}>QR para que los invitados se hagan la foto.</p>
          {qr && (
            <a className={s.btnLink} href={qr} download={`qr-${ev.id}.png`}>
              Descargar QR
            </a>
          )}
        </div>
      </div>
      <CopyRow label="Invitados" url={guest} />
      <CopyRow label="Player" url={player} />
      <CopyRow label="Álbum del cliente" url={album} />
      <button className={s.linkish} onClick={onNewKey}>
        Cambiar el enlace del álbum
      </button>
    </Panel>
  );
}

// ---------- Player ----------

const MODES: { id: PlayerMode; label: string }[] = [
  { id: "single", label: "Una a una" },
  { id: "mosaic", label: "Mosaico" },
  { id: "fall", label: "Cayendo" },
  { id: "fly", label: "Vuelo" },
];

/** Cambio en el borrador: un trozo de configuración, o una función que lo calcula a partir del borrador actual. */
type Change = (patch: Partial<EventConfig> | ((d: EventConfig) => Partial<EventConfig>)) => void;

function PlayerPanel({ cfg, change }: { cfg: EventConfig; change: Change }) {
  const setPlayer = (p: Partial<EventConfig["player"]>) => change({ player: { ...cfg.player, ...p } });
  return (
    <Panel id="player" title="Player">
      <div className={s.segment}>
        {MODES.map((m) => (
          <button key={m.id} className={cfg.player.mode === m.id ? s.segOn : s.seg} onClick={() => setPlayer({ mode: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      {cfg.player.mode !== "fly" && (
        <label className={s.field}>
          <span>
            {cfg.player.mode === "mosaic" ? "Cambio cada" : cfg.player.mode === "fall" ? "Una foto nueva cada" : "Cada foto se ve"}{" "}
            <strong>{cfg.player.seconds.toLocaleString("es")} s</strong>
          </span>
          <div className={s.row}>
            <input
              type="range"
              min={0.1}
              max={30}
              step={0.1}
              value={cfg.player.seconds}
              onChange={(e) => setPlayer({ seconds: Number(e.target.value) })}
              style={{ flex: 1 }}
            />
            <input
              type="number"
              className={s.num}
              min={0.1}
              max={30}
              step={0.1}
              value={cfg.player.seconds}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v >= 0.1 && v <= 30) setPlayer({ seconds: Math.round(v * 10) / 10 });
              }}
              aria-label="Segundos"
            />
          </div>
        </label>
      )}
      {(cfg.player.mode === "fall" || cfg.player.mode === "fly") && (
        <label className={s.field}>
          <span>
            Velocidad {cfg.player.mode === "fall" ? "de caída" : "del vuelo"} <strong>×{cfg.player.fallSpeed}</strong>
          </span>
          <input
            type="range"
            min={0.25}
            max={4}
            step={0.25}
            value={cfg.player.fallSpeed}
            onChange={(e) => setPlayer({ fallSpeed: Number(e.target.value) })}
          />
        </label>
      )}
      <label className={s.check}>
        <input type="checkbox" checked={cfg.player.names} onChange={(e) => setPlayer({ names: e.target.checked })} />
        Mostrar el nombre
      </label>
      <label className={s.check}>
        <input type="checkbox" checked={cfg.player.newFirst} onChange={(e) => setPlayer({ newFirst: e.target.checked })} />
        Las fotos nuevas pasan delante
      </label>
      {cfg.player.mode === "fly" && (
        <>
          <label className={s.check}>
            <input type="checkbox" checked={cfg.player.showLogo} onChange={(e) => setPlayer({ showLogo: e.target.checked })} />
            Que pase el logo del evento de vez en cuando
          </label>
          {cfg.player.showLogo && (
            <label className={s.field}>
              <span>
                El logo pasa una vez cada <strong>{cfg.player.logoEvery} fotos</strong>
              </span>
              <input
                type="range"
                min={3}
                max={100}
                step={1}
                value={Math.min(100, cfg.player.logoEvery)}
                onChange={(e) => setPlayer({ logoEvery: Number(e.target.value) })}
              />
            </label>
          )}
        </>
      )}
      <p className={s.muted}>Al guardar, los cambios llegan al player en unos segundos.</p>
      <p className={s.muted}>
        Atajos en el player: → más rápido · ← más lento (en Cayendo y Vuelo; vuelve a la velocidad guardada al cambiarla
        aquí) · Espacio pausa · N siguiente · F pantalla completa · H info. En Cayendo las fotos se pueden coger con el ratón
        o el dedo y lanzar hacia un lado.
      </p>
    </Panel>
  );
}

// ---------- Colores de fondo ----------

const SWATCHES = ["#000000", "#ffffff", "#111827", "#faff00", "#193cff", "#ff3d7f"];

function ColorField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (c: string) => void }) {
  // mientras se escribe el código se muestra lo escrito; al salir del campo, el color guardado
  const [text, setText] = useState<string | null>(null);
  return (
    <div className={s.field}>
      <span>{label}</span>
      <div className={s.colorRow}>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={s.colorPick} />
        <input
          type="text"
          className={s.hex}
          value={text ?? value}
          onBlur={() => setText(null)}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => {
            const v = e.target.value.trim().toLowerCase();
            setText(v);
            const full = v.startsWith("#") ? v : `#${v}`;
            if (/^#[0-9a-f]{6}$/.test(full)) onChange(full);
          }}
          aria-label={`${label} (código)`}
        />
        <div className={s.swatches}>
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              className={c === value ? s.swatchOn : s.swatch}
              style={{ background: c }}
              onClick={() => onChange(c)}
              aria-label={c}
              title={c}
            />
          ))}
        </div>
      </div>
      <span className={s.muted}>{hint}</span>
    </div>
  );
}

function ColorsPanel({ cfg, change }: { cfg: EventConfig; change: Change }) {
  const set = (k: keyof EventColors) => (c: string) => change((d) => ({ colors: { ...d.colors, [k]: c } }));
  return (
    <Panel id="colores" title="Colores">
      <ColorField label="Fondo de la pantalla (player)" hint="Detrás de las fotos, en todos los modos." value={cfg.colors.player} onChange={set("player")} />
      <ColorField label="Fondo de la cámara" hint="La web de los invitados: cámara, revisión y foto enviada." value={cfg.colors.camera} onChange={set("camera")} />
      <ColorField label="Fondo de este admin" hint="Se ve al momento; se guarda con Guardar." value={cfg.colors.admin} onChange={set("admin")} />
      <p className={s.muted}>Con un fondo claro, el texto pasa a oscuro para que se siga leyendo.</p>
    </Panel>
  );
}

// ---------- Foto: filtros, logo, abierto/cerrado ----------

const SCREEN_POSITIONS: { id: ScreenPos; label: string }[] = [
  { id: "tl", label: "Arriba izquierda" },
  { id: "tc", label: "Arriba centro" },
  { id: "tr", label: "Arriba derecha" },
  { id: "c", label: "Centro" },
  { id: "bl", label: "Abajo izquierda" },
  { id: "bc", label: "Abajo centro" },
  { id: "br", label: "Abajo derecha" },
];

const POSITIONS: { id: LogoPos; label: string }[] = [
  { id: "br", label: "Abajo derecha" },
  { id: "bl", label: "Abajo izquierda" },
  { id: "bc", label: "Abajo centro" },
  { id: "tr", label: "Arriba derecha" },
  { id: "tl", label: "Arriba izquierda" },
];

function PhotoPanel({
  ev,
  cfg,
  change,
  onLogoChange,
  setError,
}: {
  ev: EventConfig;
  cfg: EventConfig;
  change: Change;
  onLogoChange: (e: EventConfig) => void;
  setError: (m: string) => void;
}) {
  const [bg, setBg] = useState<LogoBg>("auto");
  const [busy, setBusy] = useState(false);
  const [logoMsg, setLogoMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const setLogo = (p: Partial<EventConfig["logo"]>) => change({ logo: { ...cfg.logo, ...p } });

  const toggleFilter = (f: FilterId) => {
    const next = cfg.filters.includes(f) ? cfg.filters.filter((x) => x !== f) : [...cfg.filters, f];
    if (next.length) change({ filters: next });
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const { blob, used } = await prepareLogo(file, bg);
      onLogoChange(await uploadLogo(ev.id, blob));
      setLogoMsg(
        used === "black"
          ? "Se quitó el fondo negro del logo."
          : used === "white"
            ? "Se quitó el fondo blanco del logo."
            : bg === "auto"
              ? "El logo ya tenía transparencia: se subió tal cual."
              : "Se subió tal cual, sin quitar el fondo.",
      );
    } catch (e) {
      handle(e, setError);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const src = logoSrc(ev.id, ev.logo);
  return (
    <Panel id="fotos" title="Fotos">
      <label className={s.check}>
        <input type="checkbox" checked={cfg.open} onChange={(e) => change({ open: e.target.checked })} />
        Aceptar fotos nuevas
      </label>

      <span className={s.label}>Filtros que se ofrecen (en este orden; Natural va siempre primero y sale por defecto)</span>
      <div className={s.checks}>
        {FILTERS.map((f) => (
          <label key={f.id} className={s.check}>
            <input type="checkbox" checked={cfg.filters.includes(f.id)} onChange={() => toggleFilter(f.id)} />
            {f.label}
          </label>
        ))}
      </div>
      {cfg.filters.includes("arcoiris") && (
        <label className={s.field}>
          <span>
            Velocidad del arcoíris{" "}
            <strong>
              {cfg.rainbowSpeed === 0
                ? "quieto"
                : `${cfg.rainbowSpeed.toLocaleString("es")} vueltas/s (una vuelta cada ${(1 / cfg.rainbowSpeed).toLocaleString("es", { maximumFractionDigits: 1 })} s)`}
            </strong>
          </span>
          <input
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={cfg.rainbowSpeed}
            onChange={(e) => change({ rainbowSpeed: Number(e.target.value) })}
          />
          <span className={s.muted}>En la cámara los colores van girando; la foto se queda con los del momento del disparo.</span>
        </label>
      )}

      <span className={s.label}>Logo del cliente</span>
      <div className={s.logoBox}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {src ? <img src={src} alt="Logo" /> : <span className={s.muted}>Sin logo</span>}
      </div>
      <label className={s.field}>
        <span>Fondo del archivo</span>
        <select value={bg} onChange={(e) => setBg(e.target.value as LogoBg)}>
          <option value="auto">Automático (recomendado)</option>
          <option value="black">Quitar el fondo negro</option>
          <option value="white">Quitar el fondo blanco</option>
          <option value="keep">No tocar (tal cual)</option>
        </select>
      </label>
      <div className={s.row}>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        <button onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? "Subiendo…" : ev.logo.url ? "Cambiar logo" : "Subir logo"}
        </button>
        {ev.logo.url && (
          <button
            className="danger"
            onClick={async () => {
              try {
                onLogoChange(await removeLogo(ev.id));
              } catch (e) {
                handle(e, setError);
              }
            }}
          >
            Quitar
          </button>
        )}
      </div>
      {logoMsg && <p className={s.muted}>{logoMsg} Míralo arriba sobre el cuadriculado: lo gris es transparente.</p>}
      <div className={s.subgroup}>
        <label className={s.check}>
          <input type="checkbox" checked={cfg.logo.inPhoto} onChange={(e) => setLogo({ inPhoto: e.target.checked })} />
          Dentro de cada foto
        </label>
        {cfg.logo.inPhoto && (
          <>
            <label className={s.field}>
              <span>Posición en la foto</span>
              <select value={cfg.logo.pos} onChange={(e) => setLogo({ pos: e.target.value as LogoPos })}>
                {POSITIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={s.field}>
              <span>
                Tamaño en la foto <strong>{cfg.logo.size}%</strong>
              </span>
              <input type="range" min={5} max={60} value={cfg.logo.size} onChange={(e) => setLogo({ size: Number(e.target.value) })} />
            </label>
            <span className={s.muted}>Solo afecta a las fotos nuevas.</span>
          </>
        )}
      </div>
      <div className={s.subgroup}>
        <label className={s.check}>
          <input
            type="checkbox"
            checked={cfg.logo.screen.show}
            onChange={(e) => setLogo({ screen: { ...cfg.logo.screen, show: e.target.checked } })}
          />
          Fijo en la pantalla (player)
        </label>
        {cfg.logo.screen.show && (
          <>
            <label className={s.field}>
              <span>Posición en la pantalla</span>
              <select
                value={cfg.logo.screen.pos}
                onChange={(e) => setLogo({ screen: { ...cfg.logo.screen, pos: e.target.value as ScreenPos } })}
              >
                {SCREEN_POSITIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={s.field}>
              <span>
                Tamaño en la pantalla <strong>{cfg.logo.screen.size}% del ancho</strong>
              </span>
              <input
                type="range"
                min={3}
                max={70}
                value={cfg.logo.screen.size}
                onChange={(e) => setLogo({ screen: { ...cfg.logo.screen, size: Number(e.target.value) } })}
              />
            </label>
            <span className={s.muted}>Va por encima de las fotos, en todos los modos. Es independiente del logo de las fotos.</span>
          </>
        )}
      </div>
      <p className={s.muted}>El archivo del logo se sube o se quita al momento; lo demás se aplica al pulsar Guardar.</p>
    </Panel>
  );
}

// ---------- Descargas ----------

function DownloadPanel({ ev, photos }: { ev: EventConfig; photos: Photo[] }) {
  const [progress, setProgress] = useState<string | null>(null);
  const run = async (list: Photo[], suffix: string) => {
    if (!list.length) return;
    setProgress(`0 / ${list.length}`);
    try {
      const { failed } = await downloadZip(list, `${ev.name}${suffix}`, (d, t) => setProgress(`${d} / ${t}`));
      setProgress(failed ? `Listo, pero ${failed} fotos no se pudieron bajar` : null);
    } catch (e) {
      setProgress(e instanceof Error ? e.message : "No se pudo crear el ZIP");
    }
  };
  const visible = photos.filter((p) => p.status === "visible");
  return (
    <Panel id="album" title="Álbum">
      <div className={s.row}>
        <button className="primary" disabled={!visible.length || !!progress?.includes("/")} onClick={() => run(visible, "")}>
          ZIP visibles ({visible.length})
        </button>
        <button disabled={!photos.length || !!progress?.includes("/")} onClick={() => run(photos, " (todas)")}>
          ZIP todas ({photos.length})
        </button>
      </div>
      {progress && <p className={s.muted}>{progress.includes("/") ? `Preparando el ZIP… ${progress}` : progress}</p>}
      <p className={s.muted}>El cliente puede ver y descargar las fotos visibles con el enlace del álbum.</p>
    </Panel>
  );
}

// ---------- Sorteo ----------

function RafflePanel({ ev, photoCount, setError }: { ev: EventConfig; photoCount: number; setError: (m: string) => void }) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [winner, setWinner] = useState<Contact | null>(null);
  const [open, setOpen] = useState(false);

  // se recarga cuando cambia el número de fotos (llegan nuevas o se borran)
  useEffect(() => {
    fetchContacts(ev.id)
      .then(setContacts)
      .catch((e) => handle(e, setError));
  }, [ev.id, photoCount, setError]);

  // una persona = un email, aunque haya enviado varias fotos
  const people = contacts ? [...new Map(contacts.map((c) => [c.email, c])).values()] : [];

  const draw = () => {
    if (!people.length) return;
    const pick = people[crypto.getRandomValues(new Uint32Array(1))[0] % people.length];
    setWinner(pick);
  };

  const csv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [["nombre", "email", "fecha"], ...people.map((c) => [c.name, c.email, new Date(c.createdAt).toLocaleString("es")])];
    const blob = new Blob(["\ufeff" + rows.map((r) => r.map(esc).join(";")).join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `sorteo-${ev.slug ?? ev.id}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  };

  return (
    <Panel id="sorteo" title="Sorteo">
      <p className={s.muted}>
        {contacts === null ? "Cargando…" : `${people.length} ${people.length === 1 ? "persona dejó" : "personas dejaron"} su email (de ${contacts.length} fotos con email).`}
      </p>
      {winner && (
        <div className={s.winner}>
          <span className={s.muted}>Ganador/a</span>
          <strong>{winner.name || "Sin nombre"}</strong>
          <span>{winner.email}</span>
        </div>
      )}
      <div className={s.row}>
        <button className="primary" onClick={draw} disabled={!people.length}>
          {winner ? "Sortear otra vez" : "Sortear"}
        </button>
        <button onClick={csv} disabled={!people.length}>
          Descargar lista (CSV)
        </button>
        <button onClick={() => setOpen((o) => !o)} disabled={!people.length}>
          {open ? "Ocultar lista" : "Ver lista"}
        </button>
      </div>
      {open && (
        <ul className={s.contactList}>
          {people.map((c) => (
            <li key={c.email}>
              <span>{c.name || "—"}</span>
              <span className={s.muted}>{c.email}</span>
            </li>
          ))}
        </ul>
      )}
      <p className={s.muted}>Los emails solo se ven aquí: no salen en el player ni en el álbum. Si borras una foto, su email sale del sorteo.</p>
    </Panel>
  );
}

// ---------- Nombre y borrar ----------

function DangerPanel({ ev, cfg, change, setError }: { ev: EventConfig; cfg: EventConfig; change: Change; setError: (m: string) => void }) {
  const del = async () => {
    const typed = prompt(`Se borrarán el evento y TODAS sus fotos para siempre. No se puede deshacer.\n\nEscribe el nombre del evento para confirmar:\n${ev.name}`);
    if (typed === null) return;
    if (typed.trim() !== ev.name) return alert("El nombre no coincide. No se ha borrado nada.");
    try {
      await deleteEvent(ev.id);
      window.location.href = "/admin";
    } catch (e) {
      handle(e, setError);
    }
  };
  return (
    <Panel id="evento" title="Evento">
      <label className={s.field}>
        <span>Nombre</span>
        <input type="text" value={cfg.name} maxLength={60} onChange={(e) => change({ name: e.target.value })} />
      </label>
      <label className={s.field}>
        <span>Dirección para los invitados</span>
        <div className={s.slugRow}>
          <span className={s.slugPrefix}>{window.location.host}/</span>
          <input
            type="text"
            value={cfg.slug ?? ""}
            maxLength={40}
            placeholder="nombre-del-evento"
            onChange={(e) => change({ slug: e.target.value.toLowerCase().replace(/\s+/g, "-") })}
          />
        </div>
        <span className={s.muted}>Solo letras, números y guiones. Al cambiarla, el QR también cambia: vuelve a descargarlo.</span>
      </label>
      <button className="danger" onClick={del}>
        Borrar evento y fotos
      </button>
    </Panel>
  );
}
