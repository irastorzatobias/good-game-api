# Copia en la nube (local apagado)

Con la PC del local prendida, la app usa la API como siempre. Si el local no responde (PC apagada, sin internet,
API caída), la app sigue viendo **lo último que había cuando el server estuvo prendido**: catálogo, cotización, y
para cada cliente que tenía la sesión abierta su perfil, cuenta (último año), comprobantes y sus PDF, puntos,
órdenes de servicio y solicitudes. Sin el local no se puede iniciar sesión ni hacer cambios (503 con un mensaje).

Workers y R2 entran en los límites gratuitos; la réplica (abajo) usa Containers, que necesita Workers Paid.

## Cómo funciona

- `nube/worker.ts`: Worker delante de la API. Pasa cada pedido al túnel; si el túnel no contesta (502/504/530 o
  15 s sin respuesta en una lectura), atiende `nube/sinLocal.ts` con la copia de R2. Toda respuesta de la copia
  lleva `X-GG-Respaldo: <fecha>` (solo para diagnóstico). Al cliente no se le avisa: lo que no se puede hacer sin el
  local devuelve un error genérico ("No se pudo completar. Probá de nuevo en un rato.").
- `src/nube/foto.ts`: la API arma la copia pidiéndole a sus propias rutas lo mismo que pediría la app, sobre una
  foto del sistema (`Sistema.fijo`): las tablas no se releen a mitad de pasada y lo que es igual para todos los
  clientes (el ranking) se calcula una vez. Un objeto
  por cliente (`cli/<hash>`, todos los del sistema), el catálogo (`pub/…`), la lista del panel (`admin/clientes`),
  los accesos para el login (`acc/xx`, 256 grupos) y los índices de sesiones.
- `src/nube/subida.ts`: cada 10 minutos carga lo anotado, sube solo lo que cambió (el ranking de puntos no cuenta
  como cambio) y borra lo que sobra; en la primera pasada barre lo que quedó de antes.
  Abrir o cerrar una sesión (cliente o panel) sube los índices de sesiones a los 2 s, sin esperar la pasada: quien
  entró justo antes de que se corte el local igual usa la copia y lo graba en espera.
- En R2 no hay tokens ni códigos de cliente en los nombres: solo hashes.

## Con el local apagado

Se puede: entrar (clientes y panel), leer todo lo de la copia, mandar mensajes de servicio, pedir un service,
responder un presupuesto, cambiar foto y avisos, y desde el panel buscar clientes, dar, cambiar o quitar cuentas y
**todo lo que graba en el sistema** (ventas, cobros, pagos, órdenes, compras, ajustes, altas y cambios): queda en
espera (202 `{ pendiente: true }`) y entra al sistema cuando vuelve el local, con su número recién ahí. Desde Actividad se puede quitar de la espera o, si es una venta, editar (POST `/admin/actividad/pendientes/quitar`; con el local apagado lo atiende el Worker). Las vistas
previas (venta, precios) las contesta la réplica. Desde la app de clientes no se pueden canjear puntos.

- **Reservas:** el cliente reserva igual: queda "Enviada" (estado `espera`, número provisorio negativo) con el precio y
  el stock de la copia, y se puede cancelar (se saca de la espera). Al volver, el local la confirma con su número,
  el stock y los precios de ese momento: lo que ya no alcanza se ajusta en vez de rechazarse y la reserva lo dice en
  `nota`; si no queda nada (o ya tenía 5 abiertas), nace cancelada con el motivo.

- **En espera:** lo que no corresponde al cargarlo (el artículo ya no tiene precio, la orden cambió de estado) no se
  graba y queda como error en Actividad, para rehacerlo.

- **Login sin el local:** cada cuenta tiene además una versión liviana de la clave (PBKDF2, `src/app/verificador.ts`)
  que el Worker puede comprobar en el plan gratis. Es más débil que el scrypt de la base del local y solo vive en R2.
  Se guarda al fijar una clave, al entrar con el local prendido, y en segundo plano para las claves de fábrica
  (CUIT o DNI). Una cuenta vieja que todavía no la tiene no puede entrar sin el local.
- **Libreta:** cada cambio queda en `pend/<fecha>-<id>`, cifrado (AES-GCM con una llave sacada de la clave
  compartida: puede llevar claves). Al volver, la API los carga en orden con las mismas rutas y con la hora en que
  pasaron (`src/nube/pendientes.ts`); uno que ya no corresponde se descarta y queda en el log.
- Las sesiones abiertas sin el local (`ses-off/`, `adm-off/`) pasan a la base del local con el mismo token.

## Fotos de los artículos

No existen en el sistema: las carga el panel (ficha del artículo) y viven solo en R2, en `fotos/<código>`. El Worker las atiende siempre, con el local prendido o apagado, y nunca pasan por la API del local (`nube/fotos.ts`):

- `GET /fotos`: `{ código: versión }` (caché de un minuto). La app arma la URL de cada foto con `?v=versión`.
- `GET /fotos/<código>`: la imagen, cacheable para siempre (cambiarla cambia la versión).
- `POST` y `DELETE /admin/fotos/<código>`: con la sesión del panel (el índice `sesiones-admin` o `adm-off/`). El panel la achica antes (webp o jpeg, lado mayor de 1000 px).

## Réplica (la API en un contenedor)

Antes que la foto, el Worker prueba con la **réplica**: la misma API corriendo en un contenedor de Cloudflare sobre
las tablas que sube el local. Responde exactamente como el local (todas las lecturas, no solo lo que tiene la foto),
con los datos de hasta la última subida. Escribir sigue siendo cosa del local.

- `src/nube/replica.ts` (local, con `"nube": { …, "replica": true }`): cada 90 s sube las tablas que lee la API, una
  copia de la base (`VACUUM INTO`) y `contenido.json`, partidas en bloques de 1 MB comprimidos y guardados por su hash
  (`rep/b/<sha256>`), y el manifiesto (`rep/manifiesto`). Solo viajan los bloques nuevos: una venta toca dos o tres.
  Al reiniciar no se vuelve a subir nada (lee qué hay arriba). Los bloques sin uso se borran una pasada después.
- `src/nube/bajada.ts` (contenedor, `GG_REPLICA_URL`/`GG_REPLICA_CLAVE`): arma la carpeta desde el manifiesto, lo
  revisa cada minuto y reemplaza lo que cambió (archivo aparte + rename; la base, en un archivo nuevo). Mientras se
  arma contesta 503 con el motivo.
- `nube/replica.ts` + `Dockerfile.replica`: el contenedor (`basic`, 1 GiB, una instancia; con 248 MB de DBF usa unos
  600 MB). Duerme a los 15 minutos sin pedidos, así que no cuesta mientras el local está prendido. Para eso
  el proceso tiene que atender SIGTERM (`arrancarReplica`): es el PID 1 y si no lo ignora. Seguro: cada 30 min, si no
  hubo pedidos en ese tiempo, `vigilar` lo mata con `destroy()`; arrancar en frío lleva unos segundos, y mientras tanto
  contesta la foto (el Worker espera a la réplica hasta 12 s; lo que la copia no tiene (el panel, salvo `/admin/clientes`), hasta 60 s, reintentando mientras arma las tablas).
- Las vistas previas del panel (POST que no graban: `soloLee` en `nube/sinLocal.ts`) también van a la réplica.
- Lo que la réplica no puede atender (no arrancó, falló, o la sesión se abrió con el local apagado y solo la conoce la
  copia: 401) lo atiende la foto como antes. Las escrituras (POST/PATCH/DELETE) van siempre a `sinLocal.ts`.

## Prueba

En Cloudflare hay una sola nube y una sola réplica, las de producción: el Worker, el bucket y el contenedor de prueba
se borraron (2026-12-02). Cada despliegue que cambia la API reinicia la réplica y la arma de cero (varios minutos sin
panel con el local apagado): no se despliega con el local apagado.

## Estado (2026-11-27)

- Worker `gg-api-nube` desplegado, con R2 `gg-api-nube`. Está delante de `gg-api.hiburger.club` (ruta de zona) y
  también en `gg-api-nube.hiburger.club` (dominio propio). La app no cambió de URL.
- La API del local (servicio `good-game-api`) sube la copia: `"nube"` en `C:\GoodGameAPI\config.json`. La
  clave está ahí y como secret `CLAVE` del Worker; si se pierde, se genera otra y se cambia en los dos lados.
- 1.7.0 quedó en `C:\GoodGameAPI\_anterior-1.7.0` por si hay que volver.
- En producción: API 1.9.0 (solo lectura con el local apagado). La 1.10.0 trabó la API en su primera pasada (el
  ranking de puntos se recalculaba por cada cliente); la 1.10.1 lo arregla y no toca las tablas de la 1.9.0, así
  que se puede volver atrás sin arreglos a mano.
- Para pasar a la 1.10.x: primero la API (esperar en el log la primera pasada completa) y después el Worker de main.
  Al revés, el Worker nuevo leería la copia vieja.

## Puesta en marcha (desde cero)

1. Habilitar R2 una vez en el dashboard de Cloudflare.
2. `cd nube && npx wrangler r2 bucket create gg-api-nube`
3. `npx wrangler secret put CLAVE` (una clave larga al azar) y `npx wrangler deploy`.
4. En `config.json` de la API: `"nube": { "url": "https://gg-api-nube.hiburger.club", "clave": "<la misma>" }` y
   reiniciar. En el log aparece "Copia en la nube: N subidas".
5. Sacar el Worker de delante de la app: quitar la ruta `gg-api.hiburger.club/*` de `wrangler.jsonc` y deploy.
   Una sola instancia de la API sube a la copia (la de prueba en C:\Huella no tiene "nube").

Tipos del Worker: `cd nube && npx wrangler types` (genera worker-configuration.d.ts, no va al repo).

Prueba local sin Cloudflare: `cd nube && npx wrangler dev --port 8788 --local` con `nube/.dev.vars`
(`CLAVE=...`, `ORIGEN=http://localhost:8790`) y la API con `"nube": { "url": "http://localhost:8788", ... }`.
