# refu_cam

Fotomatón web para eventos (bodas, cumpleaños, cenas de empresa). Los invitados escanean un QR,
se hacen una foto con el móvil o la webcam, eligen filtro y la foto sale en la pantalla del evento.
Al final se entrega un álbum al cliente.

## Pantallas

| Ruta | Para quién |
| --- | --- |
| `/?e=<evento>` | Invitados: consentimiento (una vez), cámara, formato (Cámara / 4:3 / 16:9 / 1:1), filtros, envío |
| `/admin` | Lista de eventos y creación |
| `/admin?e=<evento>` | Fotos (ocultar / mostrar / borrar), enlaces y QR, player, filtros, logo, ZIP, borrar evento |
| `/player?e=<evento>` | Salida para la pantalla: una a una, mosaico o cayendo. Teclas: F pantalla completa, Espacio pausa, N siguiente, H info |
| `/album?e=<evento>&k=<llave>` | Álbum del cliente: galería y ZIP de las fotos visibles |

Los filtros (Amarillo, Invertir, Cine y Natural) son un shader WebGL en `src/lib/filters.ts`: el mismo
código pinta la vista previa en directo y la foto final. El logo del cliente se quema en la foto en el
navegador (`src/lib/photo.ts`). En desarrollo, `/prueba-filtros?img=/foto.jpg&e=<evento>` pasa una
imagen por todos los filtros sin cámara.

## Almacenamiento

- Datos: Upstash Redis (`KV_REST_API_*` / `UPSTASH_REDIS_REST_*`) o Redis TCP (`REDIS_URL`). En local sin variables: `.data/kv.json`.
- Fotos: Vercel Blob **público** (`BLOB_READ_WRITE_TOKEN`). En local sin variable: `.data/files/`.
- `ADMIN_PASSWORD`: contraseña del admin. En Vercel sin ella el admin queda cerrado; en local, abierto.
- Diagnóstico: `/api/health` (solo nombres de variables, nunca valores).

## Desarrollo

```bash
npm install
npm run dev
```

La cámara del móvil necesita https: para probar en el móvil en la red local, `npx next dev --experimental-https`.
