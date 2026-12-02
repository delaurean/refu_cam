"use client";
// Página de pruebas (solo desarrollo): /prueba-filtros?img=/foto.jpg&e=evento
import { useEffect, useRef, useState } from "react";
import { fetchEvent, loadImage, logoSrc } from "@/lib/client";
import { FilterRenderer, measureLevels } from "@/lib/filters";
import { exportPhoto, uploadPhoto } from "@/lib/photo";
import { FILTERS, type FilterId, type PublicEvent } from "@/lib/types";

export default function FilterTest() {
  const q = new URLSearchParams(window.location.search);
  const [src] = useState(q.get("img") ?? "");
  const [eventId] = useState(q.get("e"));
  const refs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const still = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState("");
  const [ev, setEv] = useState<PublicEvent | null>(null);

  useEffect(() => {
    if (eventId) fetchEvent(eventId).then(setEv);
  }, [eventId]);

  useEffect(() => {
    if (!src) return;
    loadImage(src).then((img) => {
      const k = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.naturalWidth * k);
      cv.height = Math.round(img.naturalHeight * k);
      cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
      still.current = cv;
      const levels = measureLevels(cv, cv.width, cv.height, { x: 0, y: 0, w: 1, h: 1 });
      for (const f of FILTERS) {
        const c = refs.current[f.id];
        if (!c) continue;
        const r = new FilterRenderer(c);
        r.setSource(cv);
        const w = 520;
        r.render({ filter: f.id, width: w, height: Math.round((w * cv.height) / cv.width), levels, seed: 0.37 });
      }
      setStatus(`niveles ${JSON.stringify(levels)}`);
    });
  }, [src]);

  const send = async (filter: FilterId) => {
    if (!ev || !still.current) return;
    const cv = still.current;
    const levels = measureLevels(cv, cv.width, cv.height, { x: 0, y: 0, w: 1, h: 1 });
    const ls = logoSrc(ev.id, ev.logo);
    const logo = ls ? await loadImage(ls) : null;
    const out = await exportPhoto(cv, filter, levels, ev.logo, logo);
    await uploadPhoto(ev.id, { name: `Prueba ${filter}`, email: "" }, filter, out);
    setStatus(`subida ${filter}: ${out.w}x${out.h}, ${Math.round(out.photo.size / 1024)} KB`);
  };

  return (
    <main style={{ padding: 16 }}>
      <p>{status}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        {FILTERS.map((f) => (
          <figure key={f.id} style={{ margin: 0 }}>
            <canvas ref={(el) => void (refs.current[f.id] = el)} style={{ width: 260, display: "block" }} />
            <figcaption>
              {f.label} {ev && <button onClick={() => send(f.id)}>subir</button>}
            </figcaption>
          </figure>
        ))}
      </div>
    </main>
  );
}
