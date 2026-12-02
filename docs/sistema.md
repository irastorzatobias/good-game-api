# El sistema del local (sistema.exe, Visual FoxPro)

Mapa del sistema deducido de sus datos (copia del 28/10/2026) y de cómo la API escribe en él. El código de sistema.exe
está encriptado: todo lo de acá sale de los DBF y se confirma con huellas (copia antes / después de una operación).

## Cómo escribe la API

- Cada operación es una **acción** (`src/acciones/`) que arma un **plan** (`src/escritor/plan.ts`): qué contadores toma
  y qué registros agrega, como datos. Es una función pura: se verifica contra lo que escribió sistema.exe.
- El **escritor** (`src/escritor/`) traduce el plan a un script de FoxPro y lo corre con el driver oficial (VFPOLEDB)
  a través de `windows/vfp-helper.ps1` (PowerShell de 32 bits). El driver actualiza los índices (.CDX) y bloquea como
  sistema.exe. Un plan a la vez.
- Los contadores se toman con `RLOCK` (espera hasta 30 s), se usan y se avanzan. Si algo falla a mitad, los registros
  agregados se marcan como borrados (como hace el sistema al corregir) y el contador queda avanzado: puede quedar un
  número salteado, nunca uno repetido.
- La cabecera (`docum`) se escribe última: un comprobante existe para el sistema cuando tiene cabecera.

## Verificar una acción

1. Contra los datos reales: `node scripts/verificar.ts <carpeta del sistema> [acción] [desde]` reconstruye cada
   operación del año (NV, presupuestos, recibos, órdenes de pago, caja, ajustes, cotizaciones, órdenes, clientes) con su
   acción y la compara campo por campo con lo que escribió sistema.exe. El lector de DBF recorta los espacios: la
   alineación de los códigos (" 1" en vez de "1 ") no se ve ahí y se cuida en la acción.
2. Contra una huella, en la PC del local (no toca el sistema; solo copias):

   ```
   robocopy C:\Compartir\Sistema C:\Huella\antes /LEV:1 /R:0 /W:0
   (en el mostrador cargan una NV normal)
   robocopy C:\Compartir\Sistema C:\Huella\despues /LEV:1 /R:0 /W:0
   good-game-api huella C:\Huella\antes C:\Huella\despues          <- lo que escribió sistema.exe

   robocopy C:\Huella\antes C:\Huella\api /E
   good-game-api probar-escritura C:\Huella\api                     <- escribe una NV de prueba en la copia
   good-game-api huella C:\Huella\antes C:\Huella\api               <- lo que escribió la API
   ```

   Las dos huellas tienen que tocar los mismos archivos y los mismos campos. Después, abrir sistema.exe apuntando a
   `C:\Huella\api` (nunca al real) y comprobar que la NV de prueba se ve, se factura y se anula bien.

   Requiere el driver **VFPOLEDB** (Microsoft OLE DB Provider for Visual FoxPro 9.0) instalado en la PC;
   `probar-escritura` avisa si falta. Instalado en la PC del local el 2026-11-27.

   Antes de abrir sistema.exe sobre una copia, apuntar `config.cfg_respal` y `config.cfg_p_sis2` de la copia a
   carpetas dentro de `C:\Huella`: por defecto apuntan a `C:\COMPARTIR\SISTEMA\ZIP\` y `C:\COMPARTIR\SISTEMA_ARIEL\`.
   Nunca facturar desde una copia: pide CAE real a AFIP.

   Toda prueba va a la cuenta de **IRASTORZA TOBIAS** (`1 20758`), que es la que usa `probar-escritura` por defecto.

### Escribir desde la API

Rutas del panel del local (sesión de admin). Solo funcionan si `config.json` tiene `escritura` (la carpeta donde
escribe); la API de producción no lo tiene. Lo que se valida antes de escribir (clientes, pendientes, cheques en
cartera, caja cerrada) se lee de esa misma carpeta. El body de cada una está documentado en `src/dominio/escritura/`.
Errores: 400 pedido inválido, 404 no existe, 409 el sistema no lo permite (estado, saldo, caja cerrada, registro
tomado por otra terminal), 503 no se pudo escribir.

| Ruta | Qué hace |
|---|---|
| `GET /admin/sistema/maestros` | Conceptos de caja, gastos, tarjetas, bancos, localidades y la cotización |
| `GET /admin/sistema/clientes/:codigo/pendientes` | Comprobantes del cliente con saldo |
| `GET /admin/sistema/proveedores`, `…/proveedores/:cuenta/pendientes` | Proveedores y lo que se les debe |
| `GET /admin/sistema/cheques-en-cartera` | Cheques de terceros que se pueden entregar |
| `POST /admin/sistema/notas-venta`, `…/presupuestos` | NV / PR con los precios del sistema (lista del cliente × dólar) |
| `POST /admin/sistema/recibos` | Cobranza: formas de pago y comprobantes que cancela |
| `POST /admin/sistema/pagos-proveedores` | Orden de pago: efectivo, cheques de terceros y propios, saldo a favor |
| `POST /admin/sistema/caja` | Movimiento manual de caja (retiro, gasto, ingreso) |
| `POST /admin/sistema/ajustes-stock` | Ajuste de stock de un artículo |
| `POST /admin/sistema/cotizaciones` | Cotización del dólar |
| `POST /admin/sistema/clientes`, `PATCH …/clientes/:codigo` | Alta y modificación de clientes |
| `POST /admin/sistema/ordenes`, `…/ordenes/:n/pasos`, `…/ordenes/:n/materiales` | Ingreso de órdenes, pasos del taller, materiales |
| `POST /admin/sistema/compras` | Compra de mercadería (suma stock) o gasto de un proveedor; de contado, con sus formas de pago |
| `POST /admin/sistema/depositos` | Depósito bancario de cupones, cheques o efectivo |
| `GET`/`POST /admin/sistema/caja/cierre` | Saldos de la caja abierta y su cierre |
| `GET /admin/sistema/articulos/:codigo`, `POST …/articulos`, `PATCH …/articulos/:codigo`, `POST …/precios` | Ficha y alta de artículos; actualización de precios |
| `POST /admin/sistema/proveedores`, `GET`/`PATCH …/proveedores/:cuenta` | Alta y modificación de proveedores |
| `POST /admin/sistema/saldos-anteriores` | Ajuste de saldo (AN) de la cuenta corriente de un cliente o un proveedor |
| `GET /admin/sistema/notas-venta/anulables`, `POST …/notas-venta/:numero/anulacion` | NV sin facturar ni cobrar de los últimos 60 días y su anulación |
| `GET /admin/sistema/ajustes-stock`, `POST …/ajustes-stock/:numero/anulacion` | Ajustes de los últimos 60 días y su anulación (devuelve el stock) |
| `POST /admin/sistema/rubros`, `PATCH …/rubros/:n`, `POST …/rubros/:n/subrubros`, `PATCH …/rubros/:n/subrubros/:m` | Alta y cambio de nombre de rubros y subrubros |

### Consultas del panel

Solo leen el sistema (`d.sistema`): andan en cualquier instalación, escriba o no. Código en `src/dominio/consultas/`.

| Ruta | Qué hace |
|---|---|
| `GET /admin/consultas/comprobantes` | Comprobantes de clientes o proveedores entre dos fechas (`desde`, `hasta`, `lado`, `tipo`, `q`, `inicio`), de a 100 |
| `GET /admin/consultas/comprobantes/:clave` | Un comprobante con sus renglones, netos, IVA, CAE y la NV que factura |
| `GET /admin/consultas/cuenta-corriente` | Saldo a una fecha y movimientos de un cliente o un proveedor (`lado`, `cuenta`, `desde`) |
| `GET /admin/consultas/caja` | Movimientos de caja entre dos fechas por concepto y medio, con totales por concepto |
| `GET /admin/consultas/stock` | Existencia valuada (stock × costo) por artículo y por rubro |
| `GET /admin/consultas/articulos/:codigo/movimientos` | Entradas y salidas de un artículo (facturas, NC de venta y compra, ajustes) con el stock que quedó |
| `GET /admin/consultas/ordenes`, `…/ordenes/:n` | Órdenes de servicio por fecha de ingreso, estado y técnico; una con su detalle y materiales |
| `GET /admin/consultas/ventas` | Lo facturado menos NC por día, mes, usuario, cliente, artículo o rubro (`nv=si` suma las NV sin facturar) |
| `GET /admin/consultas/iva` | Libro IVA ventas o compras de un período (`libro`, `periodo` AAAAMM) |

Todavía no: la orden de pago a proveedores con retención de ganancias (se rechaza), la anulación de recibos y órdenes de
pago (falta la huella), la conciliación bancaria (falta la huella) y la facturación electrónica (AFIP).

Ejemplo: `POST /admin/sistema/notas-venta`
`{ "cuenta": "1 20758", "renglones": [{ "articulo": "6", "cantidad": 1 }, { "texto": "..." }], "observacion": "..." }`.

Instancia de prueba en la PC del local: `C:\Huella\api-prueba` (puerto 8791, lee y escribe en la copia `C:\Huella\api`,
base y usuarios propios). Se arranca con las tareas programadas `GG-API-Prueba` y `GG-Tunel-Prueba` (túnel temporal de
Cloudflare; la dirección queda en `tunel.log`). El 2026-11-27 escribió desde internet la NV X0004-00035428 en la cuenta
de prueba y la huella coincidió con la de sistema.exe.

El driver tiene que estar instalado para toda la máquina (`msiexec /i VFPOLEDBSetup.msi ALLUSERS=1`): instalado para un
solo usuario, la API corriendo como servicio no lo ve.

### Probar todo local (Mac o Linux, con wine)

El mismo driver corre dentro de wine: la API escribe en una copia del sistema sin pasar por Windows, y sistema.exe
puede abrirse sobre esa misma copia para ver lo que grabó.

```sh
scripts/wine/preparar.sh ~/gg-local/wine           # driver VFPOLEDB + C:\gg\vfp-host.exe (windows/vfp-host.c)
cp -R <copia de Sistema_Local> ~/gg-local/sistema  # nunca la carpeta en uso
```

En `config.json`: `"sistema"` y `"escritura"` apuntando a `~/gg-local/sistema` y `"wine": { "prefijo": "~/gg-local/wine" }`
(rutas absolutas). Con `"wine"` la API usa `EscritorWine` (`src/escritor/wine.ts`): el mismo script de `scriptVfp`,
corrido con `vfp-host.exe` en vez de `vfp-helper.ps1`. La carpeta se ve en wine como `C:\gg\datos` (un enlace): con su
ruta larga en `Z:` el driver no la abre. La app de clientes, contra esta API: `npm run dev:local` en good-game-app.

Para abrir sistema.exe sobre la copia, el prefijo necesita el runtime de VFP6 (`VFP6_RUNTIME=<carpeta con Vfp6r.dll>`
al preparar) y se abre con `scripts/wine/sistema.sh ~/gg-local/wine ~/gg-local/sistema`. En el mismo prefijo, los
bloqueos de registros se ven entre la API y sistema.exe como entre dos terminales.

Probado así el 2026-11-28: todas las acciones (NV, presupuesto, recibo, órdenes de pago, caja, ajustes, cotización,
clientes, órdenes de reparación) con los índices (.CDX) consistentes y sistema.exe abierto en la misma carpeta; con el
contador bloqueado por otra terminal la API espera y, pasados 30 s, rechaza sin grabar.

### Límites del driver

VFPOLEDB corre un subconjunto de FoxPro. No tiene `TRY/CATCH`, `ERROR` ni `STRTOFILE` ("Feature is not available" /
"Function is not implemented"). Sí tiene `ON ERROR`, `PUBLIC`, funciones propias, `RLOCK`, `INSERT`, `REPLACE` y
`RETURN` (el helper lo lee con `ExecuteScalar`). Un error sin atrapar deja bloqueos tomados hasta cerrar la conexión;
por eso el helper abre y cierra una conexión por pedido.

## Tablas vivas

177 tablas; unas 40 con datos de negocio. Las `*_temp` / `*tmp` son borradores de cada terminal (llevan `MACHIN`).

| Área | Tablas |
|---|---|
| Comprobantes | `docum` (cabecera), `doccuer` (renglones), `doctexto` (texto libre por renglón), `tipodocu`, `numeros` |
| Cobranza y caja | `recibos` (qué comprobantes cancela un recibo), `for_pago` (formas de pago), `caja`, `sal_caja` (cierres), `mov_tarj` (cupones), `cheques`, `chqprop`, `deposito` / `dep_cuer`, `conciliaciones_bancarias` |
| Servicio técnico | `ord_repa`, `equipos`, `or_mater`, `or_matnn`, `ord_fact` (orden ↔ comprobante) |
| Stock | `articulo` (`AR_CANT`), `ajustock`, `hist_stock` (stock a una fecha con punteros a registros de docum/doccuer) |
| Maestros | `clientes`, `proveedo`, `proeven`, `articulo`, `rubros` / `subrubro` / `subsubr`, `marcas`, `tarjetas`, `bancos`, `vendedor`, `tecnicos`, `password` |
| Precios | `articulo` (listas en dólares), `dolar_cotiz`, `histprec`, `actprecios` |
| Fiscal | `fe_cabecera` / `fe_cuerpo` (pedido de CAE a AFIP), certificado en `WSAFIPFE/`, impresora en `Epson Fiscal/` |

## Contadores

- `codemstr.DOC_CLAV`: clave interna de comprobantes, `P` + hexadecimal (`P  2F4D6`). La comparten `docum`, `caja`,
  `for_pago`, `ord_fact`... Guarda el próximo valor.
- `numeros.N_*`: número visible por tipo; `tipodocu.TD_FLD_NUM` dice cuál usa cada tipo. Guarda el próximo valor.
- `code_dep.DOC_CLAV`: depósitos. En `cheques` y `mov_tarj` la clave es el número de registro.
- El sistema no bloquea bien la numeración: en 2026 hay 13 NV con número repetido entre terminales.

## Acciones

Qué hace el local con sistema.exe, contado en los datos de 2026 (enero a noviembre). `sistema.exe` está comprimido:
no se puede leer su menú, así que el catálogo sale de lo que escribe. Cada acción se confirma con una huella de una
operación real hecha en sistema.exe, con la cuenta de prueba.

### Ventas y clientes

| Acción | Uso 2026 | Qué escribe | Estado |
|---|---|---|---|
| Nota de venta (NV) | 1.735 (145 anuladas) | `docum`, `doccuer`, `doctexto`; `codemstr`, `numeros.N_NOTAVTA`. No toca caja, pagos ni stock. Editar = borrar y reescribir con la misma clave. | **Escribe.** Receta 95% idéntica a las NV reales; huella sobre copia OK (2026-11-27). `DOC_PAGADO` .F. al nacer (confirmado con una NV del sistema, 2026-12-02). |
| Presupuesto (PR) | 846 | Igual que la NV con `numeros.N_PRESUP`. | **Escribe.** Misma receta que la NV, con su contador. Backtest 95%. |
| Factura contado (FE) / cta. cte. (FC) | 949 / 1.045 | `docum`, `doccuer`, `fe_cabecera`/`fe_cuerpo` (CAE de AFIP), `numeros.N_FE_FAC_A/B`, stock (`articulo.AR_CANT`), `caja` (concepto 1), `for_pago`, `mov_tarj`, `cheques`. | Pendiente. Lo más difícil: AFIP. |
| Recibo de cobranza (RE) | 956 | `docum` RE, `recibos` (qué comprobantes cancela), `for_pago`, `caja` (concepto 2), `cheques`/`mov_tarj` según el medio. | **Escribe** (`acciones/recibo.ts`): efectivo, cheques, tarjetas, transferencias. Backtest 93%. Anularlo: pendiente de huella. |
| N. de crédito / débito (NC, CE, ND) | 61 | Como la factura, con `N_FE_CRE_*`/`N_FE_DEB_*`. | Pendiente (fiscal). |
| Saldo anterior (AN) | 44 (clientes y proveedores) | `docum` AN: un registro con el importe con signo, `DOC_NRODOC` "X" + fecha y hora de carga, `DOC_CLAVE_` sucursal + "@" + número de registro. | **Escribe** (`acciones/saldoAnterior.ts`). Backtest 100%; probado con wine. |
| Alta / edición de cliente | 2.490 clientes | `clientes`. | **Escribe** (`acciones/cliente.ts`). Backtest de altas 98%. |

### Servicio técnico

| Acción | Uso 2026 | Qué escribe | Estado |
|---|---|---|---|
| Orden de reparación | 1.134 | `ord_repa`, `equipos`, `or_mater` (materiales), `or_matnn` (notas). Estados `DD` en depósito → `XX` en reparación → `RR` reparada → `EE` entregada (`AA` anulada). Al facturar, `ord_fact` une la orden con el comprobante. | **Escribe** ingreso, pasos del taller y materiales (`acciones/ordenReparacion.ts`). Backtest de ingresos 98%. |

### Proveedores

| Acción | Uso 2026 | Qué escribe | Estado |
|---|---|---|---|
| Compra o gasto (FC/NC/ND cta. cte., FE/CE/DE contado) | 424 | `docum` P (netos por tasa, percepción, no gravado), `doccuer` y stock si es mercadería; de contado, `caja` (concepto 3/24/12) y formas de pago (`for_pago`, `cheques`, `chqprop`). Sin AFIP. | **Escribe** (`acciones/compra.ts`). Backtest 90% idéntico; probado con wine (2026-11-28). |
| Pago a proveedor (RE de proveedor) | 258 | `recibos`, `for_pago`, `caja` (concepto 4), `chqprop` (cheques propios). | **Escribe** (`acciones/pagoProveedor.ts`). Backtest 97%. Rechaza proveedores con retención de ganancias; anularla: pendiente de huella. |

### Caja, bancos y tarjetas

| Acción | Uso 2026 | Qué escribe | Estado |
|---|---|---|---|
| Movimiento manual de caja | ~670 | `caja`: retiro a caja general (10), gastos varios (12), anticipo de sueldo (6), devolución de dinero (19), ingreso de caja general (7). | **Escribe** (`acciones/movimientoCaja.ts`). Backtest 99%. |
| Cierre de caja | 211 | `sal_caja`: la caja abierta queda cerrada hasta hoy con los acumulados (anterior + movimientos) y los cheques en cartera. `saldocaj` no se usa desde 2010. La caja siguiente la abre sistema.exe. | **Escribe** (`acciones/cierreCaja.ts`), con vista previa. Backtest 73% (el resto, cajas editadas después); probado con wine. |
| Depósito bancario | 2.761 | `deposito`, `dep_cuer`, `caja` (concepto 11); contador `code_dep`; cupones y cheques quedan depositados. | **Escribe** (`acciones/deposito.ts`). Backtest 97% idéntico; probado con wine (2026-11-28). |
| Cheques de terceros | 289 recibidos, 284 entregados | `cheques` (entrada con el cobro; salida con `ch_fecsa`/`ch_salid`). | **Escribe**: entran con el recibo, salen con la orden de pago, la compra de contado o el depósito. |
| Cupones de tarjeta | 2.507 | `mov_tarj`, generados por cobros con tarjeta. | **Escribe**: entran con el recibo y salen con el depósito. Con la factura, pendiente (AFIP). |
| Conciliación bancaria / cheques propios | 3.368 / 871 | `conciliaciones_bancarias`, `chqprop`. | Cheques propios: **escribe** con la orden de pago y la compra de contado. Conciliación: pendiente de huella (abajo). |

Los códigos de `for_pago.FP_T_PAGO` (T, C, E, V, P, D, O, G, I, U, R...) se decodifican con las huellas de cobros.

### Stock y precios

| Acción | Uso 2026 | Qué escribe | Estado |
|---|---|---|---|
| Ajuste de stock | 186 | `ajustock`, `articulo.AR_CANT`. Anular: `AS_ANULED_` .T. y resta la cantidad del stock (código del botón Anular). | **Escribe**, y anula. Backtest 99%. |
| Actualización de precios | 8.755 cambios | `articulo` (costo y listas; no `AR_PVEN`). `histprec` es una foto aparte de `AR_PVEN`, no de esta acción. | **Escribe** por proveedor o rubro, de a 300 (`acciones/articulo.ts`). Probado con wine. |
| Cotización del dólar | 4 | `dolar_cotiz`. | **Escribe** (`acciones/cotizacion.ts`). Backtest 100%. |
| Alta / edición de artículo | — | `articulo`. | **Escribe.** Backtest de altas 64% idéntico (difiere `AR_PVEN` viejo y `AR_USA_`); probado con wine. |

| Alta / edición de proveedor | 8 altas en 2026 | `proveedo` (código siguiente por sucursal, `PR_CLASPRO` "P", localidad de `pueblos`). | **Escribe** (`acciones/proveedor.ts`). Backtest 88%; probado con wine. |
| Conciliación bancaria | 3.506 renglones en 2026 | `conciliaciones_bancarias` (por banco y resumen, saldo corrido), `deposito.DP_RESUME`, `chqprop.CP_RESUME`. | **Pendiente de huella:** el fuente del form no se capturó (el menú Bancos falla en la extracción) y los datos no alcanzan para saber cómo se numera el resumen ni si el form lo reescribe entero. |
| Rubros y subrubros | 16 / 113 | `rubros`, `subrubro` (código Str(n, 3), el siguiente por rubro). Sub-subrubros: todos "GOOD GAME", sin uso. | **Escribe** alta y cambio de nombre (`acciones/rubro.ts`). Backtest 100%; probado con wine. El subrubro sale del código del formulario; el rubro, del mismo patrón. |
| Anulaciones | 137 NV y 24 órdenes de pago en 2026 | NV: solo `DOC_ANULED` .T. (código del botón Anular; la NV no tocó caja ni stock); se anulan solo sin facturar ni cobrar. Orden de pago y recibo: devuelven cheques y reabren comprobantes. | **Escribe** la de NV y la de ajuste de stock (huella sobre copia OK, 2026-11-28). Orden de pago y recibo: **pendiente de huella**, el código de su anulación no se capturó. |

Sin uso en 2026: remitos, retenciones, notas de pedido, pagos a empleados, reingresos.

### Orden propuesto

1. **Sin plata ni AFIP:** presupuesto, orden de reparación (alta, estados, materiales), cliente, ajuste de stock,
   movimientos manuales de caja, cotización.
2. **Con plata, sin AFIP:** recibo de cobranza con sus medios de pago, compras y pagos a proveedores, depósitos,
   cheques, cierre de caja.
3. **Fiscal:** facturas y notas de crédito/débito con CAE de AFIP.

Cada acción sigue el mismo camino que la NV: huella de una operación real en sistema.exe con la cuenta de prueba,
receta como plan, backtest contra los datos del año, prueba sobre copia y endpoint.
