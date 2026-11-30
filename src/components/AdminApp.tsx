"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  createEvent,
  deleteEvent,
  deletePhoto,
  fetchEvent,
  fetchPhotos,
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
import { FILTERS, type EventConfig, type FilterId, type LogoPos, type Photo, type PlayerMode } from "@/lib/types";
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

type Tab = "all" | "visible" | "hidden";

function EventAdmin({ id }: { id: string }) {
  const [ev, setEv] = useState<EventConfig | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [tab, setTab] = useState<Tab>("all");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [zoom, setZoom] = useState<Photo | null>(null);

  useEffect(() => {
    fetchEvent<EventConfig>(id)
      .then((e) => {
        if (!("albumKey" in e)) return goLogin();
        setEv(e);
      })
      .catch((e) => handle(e, setError));
  }, [id]);

  const refresh = useCallback(() => {
    fetchPhotos(id, { all: true })
      .then((d) => {
        setPhotos(d.items);
        setNow(Date.now());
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

  const save = async (patch: Record<string, unknown>) => {
    try {
      setEv(await updateEvent(id, patch));
      setError(null);
    } catch (e) {
      handle(e, setError);
    }
  };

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

  if (!ev)
    return (
      <main className={s.page}>
        <p className={error ? s.error : s.muted}>{error ?? "Cargando…"}</p>
        {error && <a href="/admin">← Volver a los eventos</a>}
      </main>
    );

  const visible = photos.filter((p) => p.status === "visible").length;
  const shown = [...photos].reverse().filter((p) => tab === "all" || p.status === tab);

  return (
    <main className={s.page}>
      <header className={s.top}>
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
          <LinksPanel ev={ev} onNewKey={() => confirm("El enlace de álbum anterior dejará de funcionar. ¿Seguro?") && save({ newAlbumKey: true })} />
          <PlayerPanel ev={ev} save={save} />
          <PhotoPanel ev={ev} setEv={setEv} save={save} setError={setError} />
          <DownloadPanel ev={ev} photos={photos} />
          <DangerPanel ev={ev} save={save} setError={setError} />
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
  const guest = `${origin}/?e=${ev.id}`;
  const player = `${origin}/player?e=${ev.id}`;
  const album = `${origin}/album?e=${ev.id}&k=${ev.albumKey}`;
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(guest, { width: 1024, margin: 2, errorCorrectionLevel: "M" }).then(setQr);
  }, [guest]);
  return (
    <div className={s.panel}>
      <h2>Enlaces</h2>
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
    </div>
  );
}

// ---------- Player ----------

const MODES: { id: PlayerMode; label: string }[] = [
  { id: "single", label: "Una a una" },
  { id: "mosaic", label: "Mosaico" },
  { id: "fall", label: "Cayendo" },
];

function PlayerPanel({ ev, save }: { ev: EventConfig; save: (p: Record<string, unknown>) => void }) {
  const [seconds, setSeconds] = useState(ev.player.seconds);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const setPlayer = (p: Partial<EventConfig["player"]>) => save({ player: { ...ev.player, ...p } });
  const onSeconds = (v: number) => {
    setSeconds(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPlayer({ seconds: v }), 400);
  };
  return (
    <div className={s.panel}>
      <h2>Player</h2>
      <div className={s.segment}>
        {MODES.map((m) => (
          <button key={m.id} className={ev.player.mode === m.id ? s.segOn : s.seg} onClick={() => setPlayer({ mode: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      <label className={s.field}>
        <span>
          {ev.player.mode === "mosaic" ? "Cambio cada" : ev.player.mode === "fall" ? "Una foto nueva cada" : "Cada foto se ve"}{" "}
          <strong>{seconds} s</strong>
        </span>
        <input type="range" min={1} max={30} step={0.5} value={seconds} onChange={(e) => onSeconds(Number(e.target.value))} />
      </label>
      <label className={s.check}>
        <input type="checkbox" checked={ev.player.names} onChange={(e) => setPlayer({ names: e.target.checked })} />
        Mostrar el nombre
      </label>
      <label className={s.check}>
        <input type="checkbox" checked={ev.player.newFirst} onChange={(e) => setPlayer({ newFirst: e.target.checked })} />
        Las fotos nuevas pasan delante
      </label>
      <p className={s.muted}>Los cambios llegan al player en unos segundos.</p>
    </div>
  );
}

// ---------- Foto: filtros, logo, abierto/cerrado ----------

const POSITIONS: { id: LogoPos; label: string }[] = [
  { id: "br", label: "Abajo derecha" },
  { id: "bl", label: "Abajo izquierda" },
  { id: "bc", label: "Abajo centro" },
  { id: "tr", label: "Arriba derecha" },
  { id: "tl", label: "Arriba izquierda" },
];

function PhotoPanel({
  ev,
  setEv,
  save,
  setError,
}: {
  ev: EventConfig;
  setEv: (e: EventConfig) => void;
  save: (p: Record<string, unknown>) => void;
  setError: (m: string) => void;
}) {
  const [bg, setBg] = useState<LogoBg>("keep");
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState(ev.logo.size);
  const fileRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const setLogo = (p: Partial<EventConfig["logo"]>) => save({ logo: { ...ev.logo, ...p } });

  const toggleFilter = (f: FilterId) => {
    const next = ev.filters.includes(f) ? ev.filters.filter((x) => x !== f) : [...ev.filters, f];
    if (next.length) save({ filters: next });
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      setEv(await uploadLogo(ev.id, await prepareLogo(file, bg)));
    } catch (e) {
      handle(e, setError);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const src = logoSrc(ev.id, ev.logo);
  return (
    <div className={s.panel}>
      <h2>Fotos</h2>
      <label className={s.check}>
        <input type="checkbox" checked={ev.open} onChange={(e) => save({ open: e.target.checked })} />
        Aceptar fotos nuevas
      </label>

      <span className={s.label}>Filtros que se ofrecen (el primero sale por defecto)</span>
      <div className={s.checks}>
        {FILTERS.map((f) => (
          <label key={f.id} className={s.check}>
            <input type="checkbox" checked={ev.filters.includes(f.id)} onChange={() => toggleFilter(f.id)} />
            {f.label}
          </label>
        ))}
      </div>

      <span className={s.label}>Logo del cliente</span>
      <div className={s.logoBox}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {src ? <img src={src} alt="Logo" /> : <span className={s.muted}>Sin logo</span>}
      </div>
      <label className={s.field}>
        <span>Fondo del archivo</span>
        <select value={bg} onChange={(e) => setBg(e.target.value as LogoBg)}>
          <option value="keep">Ya es transparente (PNG)</option>
          <option value="black">Fondo negro → quitarlo</option>
          <option value="white">Fondo blanco → quitarlo</option>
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
                setEv(await removeLogo(ev.id));
              } catch (e) {
                handle(e, setError);
              }
            }}
          >
            Quitar
          </button>
        )}
      </div>
      <label className={s.check}>
        <input type="checkbox" checked={ev.logo.inPhoto} onChange={(e) => setLogo({ inPhoto: e.target.checked })} />
        Poner el logo dentro de la foto
      </label>
      <label className={s.field}>
        <span>Posición</span>
        <select value={ev.logo.pos} onChange={(e) => setLogo({ pos: e.target.value as LogoPos })}>
          {POSITIONS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className={s.field}>
        <span>
          Tamaño <strong>{size}%</strong>
        </span>
        <input
          type="range"
          min={5}
          max={60}
          value={size}
          onChange={(e) => {
            const v = Number(e.target.value);
            setSize(v);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setLogo({ size: v }), 400);
          }}
        />
      </label>
      <p className={s.muted}>El logo y los filtros se aplican a las fotos nuevas, no a las que ya se hicieron.</p>
    </div>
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
    <div className={s.panel}>
      <h2>Álbum</h2>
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
    </div>
  );
}

// ---------- Nombre y borrar ----------

function DangerPanel({ ev, save, setError }: { ev: EventConfig; save: (p: Record<string, unknown>) => void; setError: (m: string) => void }) {
  const [name, setName] = useState(ev.name);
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
    <div className={s.panel}>
      <h2>Evento</h2>
      <div className={s.row}>
        <input type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        <button disabled={!name.trim() || name.trim() === ev.name} onClick={() => save({ name })}>
          Renombrar
        </button>
      </div>
      <button className="danger" onClick={del}>
        Borrar evento y fotos
      </button>
    </div>
  );
}
