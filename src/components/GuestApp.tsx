"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchEvent, loadImage, logoSrc, read, readGuestEvent, write } from "@/lib/client";
import { centerCrop, DEFAULT_LEVELS, FilterRenderer, measureLevels, type Levels } from "@/lib/filters";
import { FILTERS, RATIOS, type FilterId, type PublicEvent, type RatioId } from "@/lib/types";
import { exportPhoto, uploadPhoto } from "@/lib/photo";
import { applyBackground, isLight, isLightImage } from "@/lib/theme";
import s from "./GuestApp.module.css";

type Stage = "loading" | "pick" | "error" | "consent" | "camera" | "review" | "sending" | "done";

const MAX_SIDE = 2048; // lado largo de la foto final

/**
 * Proporción ancho/alto según la opción elegida.
 * 16:9 es siempre horizontal y 9:16 siempre vertical; 4:3 sigue la orientación de la cámara.
 */
function ratioValue(id: RatioId, vw: number, vh: number): number {
  if (id === "orig") return vw / vh;
  if (id === "1:1") return 1;
  if (id === "16:9") return 16 / 9;
  if (id === "9:16") return 9 / 16;
  return vh > vw ? 3 / 4 : 4 / 3;
}

function cameraErrorMessage(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (!window.isSecureContext) return "La cámara solo funciona en una página segura (https).";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "No tenemos permiso para usar la cámara. Actívalo en los ajustes del navegador para esta web y vuelve a intentarlo.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No encontramos ninguna cámara en este dispositivo.";
  if (name === "NotReadableError") return "La cámara está ocupada por otra app. Ciérrala y vuelve a intentarlo.";
  return "No se pudo abrir la cámara.";
}

const isTouch = () => window.matchMedia("(pointer: coarse)").matches;

/** Iconos pequeños en línea (sin dependencias). */
const IconGallery = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <circle cx="9" cy="10" r="2" />
    <path d="m21 16-5-5-9 9" />
  </svg>
);
const IconFlip = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 9a8 8 0 0 1 14-3l2 2" />
    <path d="M20 4v4h-4" />
    <path d="M20 15a8 8 0 0 1-14 3l-2-2" />
    <path d="M4 20v-4h4" />
  </svg>
);

export default function GuestApp() {
  const [eventId] = useState(readGuestEvent);
  const [ev, setEv] = useState<PublicEvent | null>(null);
  const [stage, setStage] = useState<Stage>("loading");
  const [error, setError] = useState<string | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterId>("sol");
  const [ratio, setRatio] = useState<RatioId>("orig");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [canFlip, setCanFlip] = useState(false);
  const [timer, setTimer] = useState(() => !window.matchMedia("(pointer: coarse)").matches);
  const [count, setCount] = useState(0);
  const [flash, setFlash] = useState(false);
  const [name, setName] = useState(() => read("rc:name", ""));
  const [email, setEmail] = useState(() => read("rc:email", ""));
  const [sentWithEmail, setSentWithEmail] = useState(false);
  const [touch] = useState(isTouch);
  const fileRef = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  // un logo claro (p. ej. blanco) sobre un fondo claro se muestra en negro para que se vea
  const [logoLight, setLogoLight] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<FilterRenderer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mirrorRef = useRef(true);
  const stillRef = useRef<HTMLCanvasElement | null>(null);
  const stillLevels = useRef<Levels>(DEFAULT_LEVELS);
  // Arcoíris: en la vista previa los colores giran (vueltas por segundo del admin); al disparar se congelan
  const rainbowSpeed = useRef(0);
  const stillHue = useRef(0);
  const hueNow = () => ((performance.now() / 1000) * rainbowSpeed.current) % 1;
  const logoImg = useRef<HTMLImageElement | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 }); // tamaño disponible para la vista previa
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });
  const [stillAspect, setStillAspect] = useState(1);

  // ---------- Evento ----------
  useEffect(() => {
    // sin evento en la dirección (la portada): se pregunta el nombre del evento
    if (!eventId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- estado inicial según la URL
      setStage("pick");
      return;
    }
    Promise.resolve(eventId).then((found) => {
      return fetchEvent(found)
      .then((e) => {
        setEv(e);
        rainbowSpeed.current = e.rainbowSpeed ?? 0;
        if (e.colors) applyBackground(e.colors.camera);
        setFilter(e.filters[0]);
        // la dirección queda siempre como /<nombre-del-evento> (también si se entró por / o por ?e=)
        if (e.slug && window.location.pathname !== `/${e.slug}`) window.history.replaceState(null, "", `/${e.slug}`);
        if (!e.open) {
          setError("Este evento ya no acepta fotos. ¡Gracias por participar!");
          setStage("error");
          return;
        }
        const src = logoSrc(e.id, e.logo);
        if (src) {
          setLogoUrl(src);
          loadImage(src)
            .then((img) => {
              logoImg.current = img;
              setLogoLight(isLightImage(img));
            })
            .catch(() => {});
        }
        setStage(read(`rc:consent:${e.id}`, false) ? "camera" : "consent");
      })
      .catch((err) => {
        setError(err?.status === 404 ? "Este evento no existe. Revisa el enlace o el QR." : "No se pudo cargar el evento. Revisa la conexión y recarga.");
        setStage("error");
      });
    });
  }, [eventId]);

  // ---------- Cámara ----------
  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const startStream = useCallback(async () => {
    stopStream();
    setCamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1920 } },
        audio: false,
      });
      streamRef.current = stream;
      const settings = stream.getVideoTracks()[0]?.getSettings() ?? {};
      mirrorRef.current = settings.facingMode !== "environment";
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play().catch(() => {});
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      setCanFlip(devices.filter((d) => d.kind === "videoinput").length > 1);
    } catch (e) {
      setCamError(cameraErrorMessage(e));
    }
  }, [facing]);

  const needCamera = stage === "camera" || stage === "review";
  useEffect(() => {
    if (!needCamera) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- abrir la cámara es un efecto externo
    startStream();
  }, [needCamera, startStream]);

  useEffect(() => () => stopStream(), []);
  useEffect(() => {
    if (stage === "done") stopStream();
  }, [stage]);

  // tamaño disponible para la vista previa
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setView({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage]);

  const getRenderer = () => {
    const cv = canvasRef.current;
    if (!cv) return null;
    // el canvas se vuelve a crear al volver a la cámara: el renderer tiene que ir con él
    if (rendererRef.current?.canvas !== cv) {
      rendererRef.current?.dispose();
      rendererRef.current = new FilterRenderer(cv);
    }
    return rendererRef.current;
  };
  useEffect(
    () => () => {
      rendererRef.current?.dispose();
    },
    [],
  );

  // proporción actual (de la foto congelada en la revisión)
  const aspect =
    stage === "review" || stage === "sending"
      ? stillAspect
      : videoSize.w
        ? ratioValue(ratio, videoSize.w, videoSize.h)
        : 3 / 4;
  const fit = view.w && view.h ? (view.w / view.h > aspect ? { w: view.h * aspect, h: view.h } : { w: view.w, h: view.w / aspect }) : null;

  const fitW = fit?.w ?? 0;
  const fitH = fit?.h ?? 0;
  const pixelSize = useCallback(() => {
    if (!fitW || !fitH) return { w: 2, h: 2 };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const k = Math.min(dpr, 1280 / Math.max(fitW, fitH));
    return { w: Math.max(2, Math.round(fitW * k)), h: Math.max(2, Math.round(fitH * k)) };
  }, [fitW, fitH]);

  // vista previa en directo
  useEffect(() => {
    if (stage !== "camera") return;
    let raf = 0;
    let levels = DEFAULT_LEVELS;
    let lastMeasure = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const v = videoRef.current;
      const r = getRenderer();
      if (!v || !r || v.readyState < 2 || !v.videoWidth) return;
      if (v.videoWidth !== videoSize.w || v.videoHeight !== videoSize.h) setVideoSize({ w: v.videoWidth, h: v.videoHeight });
      const crop = centerCrop(v.videoWidth, v.videoHeight, ratioValue(ratio, v.videoWidth, v.videoHeight));
      if (t - lastMeasure > 400) {
        levels = measureLevels(v, v.videoWidth, v.videoHeight, crop);
        lastMeasure = t;
      }
      const px = pixelSize();
      r.setSource(v);
      r.render({ filter, width: px.w, height: px.h, crop, mirror: mirrorRef.current, seed: Math.random(), levels, hue: hueNow() });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [stage, filter, ratio, pixelSize, videoSize]);

  // revisión: la foto congelada con el filtro elegido
  useEffect(() => {
    if (stage !== "review" || !stillRef.current) return;
    const r = getRenderer();
    if (!r) return;
    const px = pixelSize();
    r.setSource(stillRef.current);
    r.render({ filter, width: px.w, height: px.h, seed: 0.37, levels: stillLevels.current, hue: stillHue.current });
  }, [stage, filter, pixelSize]);

  // ---------- Disparo ----------
  const applyStill = (cv: HTMLCanvasElement) => {
    stillRef.current = cv;
    setStillAspect(cv.width / cv.height);
    stillLevels.current = measureLevels(cv, cv.width, cv.height, { x: 0, y: 0, w: 1, h: 1 });
    stillHue.current = hueNow();
    setError(null);
    setStage("review");
  };

  // foto de la galería del móvil o del ordenador: se recorta al formato elegido ("Cámara" = la suya)
  const pickFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      const crop = centerCrop(iw, ih, ratio === "orig" ? iw / ih : ratioValue(ratio, iw, ih));
      const sw = crop.w * iw;
      const sh = crop.h * ih;
      const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
      const cv = document.createElement("canvas");
      cv.width = Math.round(sw * k);
      cv.height = Math.round(sh * k);
      cv.getContext("2d")!.drawImage(img, crop.x * iw, crop.y * ih, sw, sh, 0, 0, cv.width, cv.height);
      applyStill(cv);
    } catch {
      setCamError("No se pudo abrir esa imagen. Prueba con otra (JPG o PNG).");
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    const crop = centerCrop(vw, vh, ratioValue(ratio, vw, vh));
    const sw = crop.w * vw;
    const sh = crop.h * vh;
    const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
    const cv = document.createElement("canvas");
    cv.width = Math.round(sw * k);
    cv.height = Math.round(sh * k);
    const ctx = cv.getContext("2d")!;
    // la foto se guarda tal como se ve en la pantalla (en espejo con la cámara frontal)
    if (mirrorRef.current) {
      ctx.translate(cv.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, crop.x * vw, crop.y * vh, sw, sh, 0, 0, cv.width, cv.height);
    setFlash(true);
    setTimeout(() => setFlash(false), 280);
    applyStill(cv);
  };

  const shoot = () => {
    if (count > 0) return;
    if (!timer) return capture();
    let n = 3;
    setCount(n);
    const id = setInterval(() => {
      n--;
      if (n <= 0) {
        clearInterval(id);
        setCount(0);
        capture();
      } else setCount(n);
    }, 1000);
  };

  const send = async () => {
    const st = stillRef.current;
    if (!st || !ev) return;
    setStage("sending");
    setError(null);
    try {
      // el admin puede haber cambiado el logo mientras esta página estaba abierta: se comprueba antes de quemarlo
      let cur = ev;
      try {
        cur = await fetchEvent(ev.id);
        if (cur.logo.url !== ev.logo.url) {
          const src = logoSrc(cur.id, cur.logo);
          logoImg.current = src ? await loadImage(src).catch(() => null) : null;
          setLogoLight(logoImg.current ? isLightImage(logoImg.current) : false);
          setLogoUrl(src);
        }
        setEv(cur);
        rainbowSpeed.current = cur.rainbowSpeed ?? 0;
        if (cur.colors) applyBackground(cur.colors.camera);
      } catch {
        // sin conexión con el servidor: se usa lo que ya teníamos
      }
      const mail = email.trim();
      if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) throw new Error("Revisa el email (o déjalo vacío).");
      const out = await exportPhoto(st, filter, stillLevels.current, cur.logo, logoImg.current, stillHue.current);
      await uploadPhoto(ev.id, { name: name.trim(), email: mail }, filter, out);
      write("rc:name", name.trim());
      write("rc:email", mail);
      setSentWithEmail(!!mail);
      setResult((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(out.photo);
      });
      setStage("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo enviar la foto");
      setStage("review");
    }
  };

  const accept = () => {
    if (ev) write(`rc:consent:${ev.id}`, true);
    setStage("camera");
  };

  // ---------- Pantallas ----------
  const header = (
    <header className={s.header}>
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className={s.logo}
          src={logoUrl}
          alt={ev?.name ?? ""}
          style={logoLight && ev?.colors && isLight(ev.colors.camera) ? { filter: "invert(1)" } : undefined}
        />
      ) : <span className={s.brand}>{ev?.name ?? "refu_cam"}</span>}
    </header>
  );

  if (stage === "pick") return <EventPicker />;

  if (stage === "loading") return <main className={s.center}><p className={s.muted}>Cargando…</p></main>;

  if (stage === "error")
    return (
      <main className={s.center}>
        {header}
        <p className={s.message}>{error}</p>
      </main>
    );

  if (stage === "consent")
    return (
      <main className={s.center}>
        {header}
        <div className={s.card}>
          <h1>{ev?.name}</h1>
          <p>Hazte una foto, elige un filtro y saldrá en la pantalla del evento.</p>
          <p className={s.small}>
            Al continuar aceptas que tu foto se muestre en la pantalla del evento y se entregue a los organizadores en el
            álbum de recuerdo. Si quieres que la retiren, pídeselo a la organización. Si dejas tu email (es opcional), solo
            se usa para el sorteo.
          </p>
          <button className="primary" onClick={accept}>
            Acepto · abrir la cámara
          </button>
        </div>
      </main>
    );

  if (stage === "done")
    return (
      <main className={s.center}>
        {header}
        <div className={s.card}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {result && <img className={s.result} src={result} alt="Tu foto" />}
          <h1>¡Foto enviada!</h1>
          <p>Aparecerá en la pantalla en unos segundos.</p>
          {sentWithEmail && <p className={s.small}>Ya participas en el sorteo. ¡Suerte!</p>}
          <button className="primary" onClick={() => setStage("camera")}>
            Hacer otra
          </button>
        </div>
      </main>
    );

  const reviewing = stage === "review" || stage === "sending";
  return (
    <main className={s.app}>
      {header}
      <div className={s.stage} ref={boxRef}>
        <video ref={videoRef} className={s.video} playsInline muted />
        <canvas
          ref={canvasRef}
          className={s.preview}
          style={fit ? { width: fit.w, height: fit.h } : { visibility: "hidden" }}
        />
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
        {camError && (
          <div className={s.overlay}>
            <p>{camError}</p>
            <div className={s.row}>
              <button onClick={startStream}>Reintentar</button>
              <button className="primary" onClick={() => fileRef.current?.click()}>
                Subir de la galería
              </button>
            </div>
          </div>
        )}
        {count > 0 && <div className={s.count}>{count}</div>}
        {flash && <div className={s.flash} />}
      </div>

      <div className={s.controls}>
        {ev && ev.filters.length > 1 && (
          <div className={s.chips}>
            {ev.filters.map((id) => (
              <button key={id} className={id === filter ? s.chipOn : s.chip} onClick={() => setFilter(id)} disabled={stage === "sending"}>
                {FILTERS.find((f) => f.id === id)?.label}
              </button>
            ))}
          </div>
        )}

        {reviewing ? (
          <>
            <div className={s.form}>
              <input
                type="text"
                className={s.name}
                placeholder="Tu nombre"
                autoComplete="name"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={stage === "sending"}
              />
              <input
                type="email"
                className={s.name}
                placeholder="Tu email"
                autoComplete="email"
                inputMode="email"
                maxLength={120}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={stage === "sending"}
              />
              <p className={s.hint}>
                Los dos son <strong>opcionales</strong>. Si dejas tu email participas en el sorteo; solo lo verá la
                organización.
              </p>
            </div>
            {error && <p className={s.error}>{error}</p>}
            <div className={s.row}>
              <button onClick={() => setStage("camera")} disabled={stage === "sending"}>
                Otra
              </button>
              <button className="primary" onClick={send} disabled={stage === "sending"}>
                {stage === "sending" ? "Enviando…" : "Enviar a la pantalla"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className={s.chips}>
              {RATIOS.map((r) => (
                <button key={r.id} className={r.id === ratio ? s.chipOn : s.chip} onClick={() => setRatio(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            <div className={s.shutterRow}>
              <div className={s.sideLeft}>
                <button className={s.side} onClick={() => fileRef.current?.click()} aria-label="Subir una foto de la galería" title="Subir una foto de la galería">
                  <IconGallery />
                </button>
                <button
                  className={timer ? s.sideOn : s.side}
                  onClick={() => setTimer((t) => !t)}
                  aria-label="Temporizador de 3 segundos"
                  title="Temporizador de 3 segundos"
                >
                  3s
                </button>
              </div>
              <button className={s.shutter} onClick={shoot} disabled={!!camError || count > 0} aria-label="Hacer foto" />
              <div className={s.sideRight}>
                {/* cambiar de cámara solo en móviles y tabletas: en el ordenador no hace nada */}
                {touch && canFlip && (
                  <button
                    className={s.side}
                    onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
                    aria-label="Cambiar de cámara"
                    title="Cambiar de cámara"
                  >
                    <IconFlip />
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

/** Portada: el invitado escribe el nombre del evento y entra en /<nombre>. */
function EventPicker() {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!slug) return;
    setBusy(true);
    setError(null);
    try {
      const ev = await fetchEvent(slug);
      window.location.href = `/${ev.slug ?? slug}`;
    } catch (err) {
      setError(
        (err as { status?: number })?.status === 404
          ? "No encontramos ese evento. Revisa el nombre (o escanea el QR del evento)."
          : "No se pudo comprobar. Revisa la conexión e inténtalo otra vez.",
      );
      setBusy(false);
    }
  };
  return (
    <main className={s.center}>
      <header className={s.header}>
        <span className={s.brand}>refu_cam</span>
      </header>
      <form className={s.card} onSubmit={submit}>
        <h1>¿A qué evento vienes?</h1>
        <p>Escribe el nombre del evento para hacerte una foto.</p>
        <input
          type="text"
          className={s.name}
          placeholder="Nombre del evento"
          autoFocus
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={60}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={busy}
        />
        {error && <p className={s.error}>{error}</p>}
        <button type="submit" className="primary" disabled={!value.trim() || busy}>
          {busy ? "Buscando…" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
