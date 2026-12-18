// Tipos compartidos entre servidor y navegador.

export type FilterId = "sol" | "invertir" | "cine" | "arcoiris" | "natural";
export type RatioId = "orig" | "4:3" | "16:9" | "9:16" | "1:1";
export type Status = "visible" | "hidden";
export type PlayerMode = "single" | "mosaic" | "fall" | "fly" | "tv";
export const PLAYER_MODES: PlayerMode[] = ["single", "mosaic", "fall", "fly", "tv"];
export type LogoPos = "br" | "bl" | "tr" | "tl" | "bc";

/** Orden en que se ofrecen los filtros: Natural siempre primero, después los de color. */
export const FILTERS: { id: FilterId; label: string }[] = [
  { id: "natural", label: "Natural" },
  { id: "sol", label: "Amarillo" },
  { id: "invertir", label: "Invertir" },
  { id: "cine", label: "Cine" },
  { id: "arcoiris", label: "Arcoíris" },
];

export const RATIOS: { id: RatioId; label: string }[] = [
  { id: "orig", label: "Cámara" },
  { id: "4:3", label: "4:3" },
  { id: "16:9", label: "16:9" },
  { id: "9:16", label: "9:16" },
  { id: "1:1", label: "1:1" },
];

export type PlayerSettings = {
  mode: PlayerMode;
  /** segundos que se ve cada foto (o cada cambio en mosaico / cada foto que cae) */
  seconds: number;
  /** mostrar el nombre de quien hizo la foto */
  names: boolean;
  /** las fotos nuevas pasan delante del repaso */
  newFirst: boolean;
  /** velocidad de movimiento en los modos Cayendo y Vuelo (1 = normal) */
  fallSpeed: number;
  /** en el modo Vuelo, que pase el logo del evento de vez en cuando */
  showLogo: boolean;
  /** en el modo Vuelo, el logo pasa una vez cada tantas fotos */
  logoEvery: number;
};

export type LogoSettings = {
  url: string | null;
  pos: LogoPos;
  /** ancho del logo en % del lado corto de la foto */
  size: number;
  /** quemar el logo dentro de la foto */
  inPhoto: boolean;
  /** logo arriba en la web de los invitados (cámara), independiente del de la foto */
  camera: CameraLogo;
};

export type CameraLogoPos = "tl" | "tc" | "tr";
export type CameraLogo = { show: boolean; pos: CameraLogoPos; size: number /* alto en píxeles */ };

export type EventConfig = {
  id: string;
  name: string;
  createdAt: number;
  /** se pueden enviar fotos */
  open: boolean;
  filters: FilterId[];
  logo: LogoSettings;
  player: PlayerSettings;
  /** llave del enlace del álbum para el cliente */
  albumKey: string;
  /** dirección corta: refu-cam.vercel.app/<slug> */
  slug: string | null;
  /** filtro Arcoíris: vueltas por segundo a todos los colores en la vista previa (0 = quieto) */
  rainbowSpeed: number;
  /** colores de fondo (#rrggbb) de cada pantalla */
  colors: EventColors;
};

export type EventColors = { player: string; camera: string; admin: string };

/** Lo que ve cualquiera que tenga el enlace del evento (sin la llave del álbum). */
export type PublicEvent = Omit<EventConfig, "albumKey">;

export type Photo = {
  id: string;
  event: string;
  name: string;
  createdAt: number;
  status: Status;
  filter: FilterId;
  w: number;
  h: number;
  url: string;
  thumbUrl: string;
};

/** Datos para el sorteo: solo los ve el admin, nunca el player ni el álbum. */
export type Contact = { id: string; name: string; email: string; createdAt: number };

export const DEFAULT_PLAYER: PlayerSettings = {
  mode: "single",
  seconds: 6,
  names: true,
  newFirst: true,
  fallSpeed: 1,
  showLogo: true,
  logoEvery: 25,
};
export const DEFAULT_CAMERA_LOGO: CameraLogo = { show: true, pos: "tc", size: 44 };
export const DEFAULT_LOGO: LogoSettings = { url: null, pos: "br", size: 22, inPhoto: true, camera: DEFAULT_CAMERA_LOGO };
export const DEFAULT_FILTERS: FilterId[] = ["natural", "sol", "invertir", "cine", "arcoiris"];
export const DEFAULT_RAINBOW_SPEED = 0.25;
export const DEFAULT_COLORS: EventColors = { player: "#000000", camera: "#000000", admin: "#000000" };

export const EVENT_RE = /^[a-z0-9-]{1,48}$/;
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** Direcciones que ya usa la app: no pueden ser el nombre de un evento. */
export const RESERVED_SLUGS = ["admin", "api", "player", "album", "prueba-filtros", "_next", "favicon-ico", "sw-js"];
