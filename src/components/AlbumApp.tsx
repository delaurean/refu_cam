"use client";

import { useEffect, useState } from "react";
import { fetchPhotos, logoSrc, readEvent, type PhotoList } from "@/lib/client";
import type { Photo } from "@/lib/types";
import { downloadZip } from "@/lib/zip";
import s from "./AlbumApp.module.css";

/** Descarga una foto suelta (el atributo download no sirve con otro dominio: se baja como blob). */
async function saveOne(p: Photo, index: number) {
  try {
    const res = await fetch(p.url, { mode: "cors" });
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `foto-${String(index + 1).padStart(4, "0")}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  } catch {
    window.open(p.url, "_blank");
  }
}

export default function AlbumApp() {
  const [eventId] = useState(readEvent);
  const [key] = useState(() => new URLSearchParams(window.location.search).get("k") ?? "");
  const [data, setData] = useState<PhotoList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  useEffect(() => {
    if (!eventId || !key) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- estado inicial según la URL
      setError("Este enlace de álbum no está completo.");
      return;
    }
    fetchPhotos(eventId, { key, timeout: 15000 })
      .then(setData)
      .catch((e) => setError(e?.status === 403 || e?.status === 404 ? "Este enlace de álbum no es válido o ha caducado." : "No se pudo cargar el álbum. Recarga la página."));
  }, [eventId, key]);

  // teclado en la vista grande
  useEffect(() => {
    if (open === null || !data) return;
    const n = data.items.length;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : (i + 1) % n));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : (i - 1 + n) % n));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, data]);

  if (error) return <main className={s.center}>{error}</main>;
  if (!data) return <main className={s.center}>Cargando el álbum…</main>;

  const { event, items } = data;
  const logo = logoSrc(event.id, event.logo);
  const zip = async () => {
    setProgress(`0 / ${items.length}`);
    try {
      const { failed } = await downloadZip(items, event.name, (d, t) => setProgress(`${d} / ${t}`));
      setProgress(failed ? `Listo, pero ${failed} fotos no se pudieron bajar` : null);
    } catch {
      setProgress("No se pudo crear el ZIP");
    }
  };
  const p = open !== null ? items[open] : null;

  return (
    <main className={s.page}>
      <header className={s.header}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {logo && <img src={logo} alt="" className={s.logo} />}
        <h1>{event.name}</h1>
        <p className={s.muted}>{items.length} fotos</p>
        <button className="primary" onClick={zip} disabled={!items.length || !!progress?.includes("/")}>
          {progress?.includes("/") ? `Preparando… ${progress}` : "Descargar todas (ZIP)"}
        </button>
        {progress && !progress.includes("/") && <p className={s.muted}>{progress}</p>}
      </header>

      <div className={s.grid}>
        {items.map((ph, i) => (
          <button key={ph.id} className={s.item} onClick={() => setOpen(i)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={ph.thumbUrl} alt={ph.name} loading="lazy" style={{ aspectRatio: `${ph.w} / ${ph.h}` }} />
          </button>
        ))}
      </div>

      {p && open !== null && (
        <div className={s.viewer} onClick={() => setOpen(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt={p.name} />
          <div className={s.bar} onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setOpen((open - 1 + items.length) % items.length)} aria-label="Anterior">
              ←
            </button>
            <span className={s.grow}>{p.name}</span>
            <button onClick={() => saveOne(p, open)}>Descargar</button>
            <button onClick={() => setOpen(null)}>Cerrar</button>
            <button onClick={() => setOpen((open + 1) % items.length)} aria-label="Siguiente">
              →
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
