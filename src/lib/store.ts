// Almacenamiento.
// - Datos (eventos y metadatos de fotos): Upstash Redis (API REST) o Redis por TCP si hay variables
//   de entorno; si no, un archivo JSON en .data/ (desarrollo local).
// - Imágenes: Vercel Blob si hay BLOB_READ_WRITE_TOKEN; si no, archivos en .data/files/ (local).
import { Redis } from "@upstash/redis";
import { createClient } from "redis";
import { put, del } from "@vercel/blob";
import { promises as fs } from "fs";
import path from "path";

/** Error con un mensaje pensado para mostrárselo a la persona. */
export class StorageError extends Error {}

// ---------- KV mínimo (lo que necesitamos de Redis) ----------

export interface KV {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  hget<T>(key: string, field: string): Promise<T | null>;
  hset(key: string, field: string, value: unknown): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hgetall<T>(key: string): Promise<Record<string, T>>;
  /** suma 1 y devuelve el valor; la clave caduca a los `ttl` segundos de crearse */
  incr(key: string, ttl: number): Promise<number>;
  /** contador que no caduca (versión de la lista de fotos) */
  bump(key: string): Promise<number>;
}

function upstashKV(redis: Redis): KV {
  return {
    async get<T>(key: string) {
      return ((await redis.get<T>(key)) ?? null) as T | null;
    },
    async set(key, value) {
      await redis.set(key, value);
    },
    async del(key) {
      await redis.del(key);
    },
    async hget<T>(key: string, field: string) {
      return ((await redis.hget<T>(key, field)) ?? null) as T | null;
    },
    async hset(key, field, value) {
      await redis.hset(key, { [field]: value });
    },
    async hdel(key, field) {
      await redis.hdel(key, field);
    },
    async hgetall<T>(key: string) {
      return ((await redis.hgetall<Record<string, T>>(key)) ?? {}) as Record<string, T>;
    },
    async incr(key, ttl) {
      const n = await redis.incr(key);
      if (n === 1) await redis.expire(key, ttl);
      return n;
    },
    bump: (key) => redis.incr(key),
  };
}

// Redis "normal" por TCP (p. ej. la integración "Redis" de Vercel, que solo da REDIS_URL).
// Guarda JSON en texto, igual que Upstash, así que los datos son compatibles.
const newRedisClient = (url: string) => createClient({ url, socket: { connectTimeout: 5000 } });
type RedisClient = ReturnType<typeof newRedisClient>;

function tcpKV(url: string): KV {
  let conn: Promise<RedisClient> | null = null;
  const r = (): Promise<RedisClient> => {
    if (!conn) {
      const client = newRedisClient(url);
      client.on("error", (e) => console.error("[redis]", e?.message ?? e));
      conn = client.connect().then(
        () => client,
        (e) => {
          conn = null;
          throw e;
        },
      );
    }
    return conn;
  };
  const parse = <T>(v: unknown): T | null => (typeof v === "string" ? (JSON.parse(v) as T) : null);
  return {
    async get<T>(key: string) {
      return parse<T>(await (await r()).get(key));
    },
    async set(key, value) {
      await (await r()).set(key, JSON.stringify(value));
    },
    async del(key) {
      await (await r()).del(key);
    },
    async hget<T>(key: string, field: string) {
      return parse<T>(await (await r()).hGet(key, field));
    },
    async hset(key, field, value) {
      await (await r()).hSet(key, field, JSON.stringify(value));
    },
    async hdel(key, field) {
      await (await r()).hDel(key, field);
    },
    async hgetall<T>(key: string) {
      const all = (await (await r()).hGetAll(key)) as Record<string, string>;
      return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, JSON.parse(v) as T]));
    },
    async incr(key, ttl) {
      const c = await r();
      const n = await c.incr(key);
      if (n === 1) await c.expire(key, ttl);
      return n;
    },
    bump: async (key) => (await r()).incr(key),
  };
}

/** Todo en memoria y volcado a .data/kv.json (solo para desarrollo local). */
function fileKV(): KV {
  const file = path.join(process.cwd(), ".data", "kv.json");
  type Data = { str: Record<string, unknown>; hash: Record<string, Record<string, unknown>> };
  let data: Promise<Data> | null = null;
  const load = () =>
    (data ??= fs
      .readFile(file, "utf8")
      .then((t) => JSON.parse(t) as Data)
      .catch((): Data => ({ str: {}, hash: {} })));
  let queue: Promise<unknown> = Promise.resolve();
  const save = (d: Data) => {
    queue = queue.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(d));
    });
    return queue;
  };
  const hits = new Map<string, { n: number; until: number }>();
  const clone = <T>(v: unknown) => (v === undefined ? null : (structuredClone(v) as T));
  return {
    async get<T>(key: string) {
      return clone<T>((await load()).str[key]);
    },
    async set(key, value) {
      const d = await load();
      d.str[key] = structuredClone(value);
      await save(d);
    },
    async del(key) {
      const d = await load();
      delete d.str[key];
      delete d.hash[key];
      await save(d);
    },
    async hget<T>(key: string, field: string) {
      return clone<T>((await load()).hash[key]?.[field]);
    },
    async hset(key, field, value) {
      const d = await load();
      (d.hash[key] ??= {})[field] = structuredClone(value);
      await save(d);
    },
    async hdel(key, field) {
      const d = await load();
      if (d.hash[key]) delete d.hash[key][field];
      await save(d);
    },
    async hgetall<T>(key: string) {
      return (structuredClone((await load()).hash[key] ?? {}) as Record<string, T>);
    },
    async incr(key, ttl) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || h.until < now) {
        hits.set(key, { n: 1, until: now + ttl * 1000 });
        return 1;
      }
      return ++h.n;
    },
    async bump(key) {
      const d = await load();
      const n = (Number(d.str[key]) || 0) + 1;
      d.str[key] = n;
      await save(d);
      return n;
    },
  };
}

// ---------- Archivos (fotos y logos) ----------

export interface Files {
  kind: "blob" | "local";
  /** guarda y devuelve la URL pública */
  put(pathname: string, body: Uint8Array, contentType: string): Promise<string>;
  remove(urls: string[]): Promise<void>;
}

const LOCAL_DIR = () => path.join(process.cwd(), ".data", "files");
export const LOCAL_PREFIX = "/api/files/";

function blobFiles(token: string): Files {
  return {
    kind: "blob",
    async put(pathname, body, contentType) {
      const res = await put(pathname, Buffer.from(body), {
        access: "public",
        contentType,
        addRandomSuffix: true,
        cacheControlMaxAge: 31536000,
        token,
      });
      return res.url;
    },
    async remove(urls) {
      const list = urls.filter((u) => u.startsWith("https://"));
      for (let i = 0; i < list.length; i += 500) await del(list.slice(i, i + 500), { token });
    },
  };
}

function localFiles(): Files {
  return {
    kind: "local",
    async put(pathname, body) {
      const name = pathname.replace(/(\.[a-z]+)$/, `-${Math.random().toString(36).slice(2, 8)}$1`);
      const full = path.join(LOCAL_DIR(), name);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, body);
      return LOCAL_PREFIX + name;
    },
    async remove(urls) {
      for (const u of urls) {
        if (!u.startsWith(LOCAL_PREFIX)) continue;
        await fs.rm(localFilePath(u.slice(LOCAL_PREFIX.length)) ?? "", { force: true });
      }
    },
  };
}

/** Ruta en disco de un archivo local, sin dejar salir de .data/files. */
export function localFilePath(rel: string): string | null {
  const base = LOCAL_DIR();
  const full = path.resolve(base, rel);
  return full.startsWith(base + path.sep) ? full : null;
}

// ---------- Elegir según las variables de entorno ----------

export type StorageConfig =
  | { kind: "upstash"; url: string; token: string; vars: string[] }
  | { kind: "redis"; url: string; vars: string[] }
  | { kind: "file"; vars: string[] };

/**
 * Busca las llaves de la base de datos. Acepta cualquier prefijo
 * (KV_REST_API_URL, STORAGE_KV_REST_API_URL, UPSTASH_REDIS_REST_URL…)
 * y, si no hay API REST de Upstash, una URL redis:// (REDIS_URL, KV_URL…).
 */
export function detectStorage(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const keys = Object.keys(env).sort();
  const pairs: [string, string][] = [
    ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
  ];
  for (const [urlSuffix, tokenSuffix] of pairs) {
    for (const k of keys) {
      if (!k.endsWith(urlSuffix) || !env[k]) continue;
      const tokenVar = k.slice(0, -urlSuffix.length) + tokenSuffix;
      if (env[tokenVar]) return { kind: "upstash", url: env[k]!, token: env[tokenVar]!, vars: [k, tokenVar] };
    }
  }
  for (const k of keys) {
    const v = env[k];
    if (/(^|_)(REDIS_URL|KV_URL)$/.test(k) && v && /^rediss?:\/\//.test(v)) return { kind: "redis", url: v, vars: [k] };
  }
  return { kind: "file", vars: [] };
}

/** Token de Vercel Blob (con cualquier prefijo). */
export function detectBlob(env: NodeJS.ProcessEnv = process.env): { token: string; var: string } | null {
  const k = Object.keys(env)
    .sort()
    .find((k) => k.endsWith("BLOB_READ_WRITE_TOKEN") && env[k]);
  return k ? { token: env[k]!, var: k } : null;
}

let kv: KV | null = null;
let files: Files | null = null;

export function getKV(): KV {
  if (kv) return kv;
  const cfg = detectStorage();
  if (cfg.kind === "upstash") kv = upstashKV(new Redis({ url: cfg.url, token: cfg.token }));
  else if (cfg.kind === "redis") kv = tcpKV(cfg.url);
  else if (process.env.VERCEL) {
    throw new StorageError(
      "La base de datos no está conectada a este deploy. Conecta Upstash Redis al proyecto (entorno Production) y haz Redeploy.",
    );
  } else kv = fileKV();
  return kv;
}

export function getFiles(): Files {
  if (files) return files;
  const blob = detectBlob();
  if (blob) files = blobFiles(blob.token);
  else if (process.env.VERCEL) {
    throw new StorageError(
      "El almacenamiento de fotos no está conectado. Crea un Blob store (público) en Vercel, conéctalo al proyecto y haz Redeploy.",
    );
  } else files = localFiles();
  return files;
}

/** Respuesta JSON de error con un mensaje legible (y el detalle en los logs de Vercel). */
export function errorResponse(e: unknown): Response {
  console.error("[refu_cam]", e);
  if (e instanceof StorageError) return Response.json({ error: e.message }, { status: 503 });
  const msg = e instanceof Error ? e.message : String(e);
  return Response.json({ error: `Error del servidor: ${msg.slice(0, 200)}` }, { status: 500 });
}
