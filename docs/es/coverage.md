# Cobertura de las pruebas

[English](../coverage.md) · **Español**

<!-- Traducción de docs/coverage.md con SHA-256 126f3df620748540bc8e97cddce17478e4c6616e95e25d4c7797104ac4bda62a. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Qué líneas del código del backend ejecutan sus pruebas, módulo por módulo, y qué líneas del código de la aplicación web ejecutan sus pruebas unitarias, carpeta por carpeta. `make coverage` mide las dos, escribe las dos tablas de abajo y la cifra del README, y revisa los umbrales del núcleo. Una línea cubierta es una línea que una prueba ejecutó, no una línea que una prueba revisó: una prueba puede ejecutar una línea sin hacer ninguna aserción sobre lo que hizo.

## Qué se mide

- **Las pruebas:** todas las pruebas del backend, las mismas que corre `make test-backend`, con la misma configuración: las unitarias, y las de integración contra MySQL, Redis y el simulador.
- **El código:** los archivos PHP de `backend/app`, salvo las plantillas de Blade. Cada archivo cae en una fila: uno de los nueve módulos de `backend/app/Modules`, el código común de `backend/app/Http`, `backend/app/Providers`, `backend/app/Rules` y `backend/app/Support`, o una de dos filas propias, la de los comandos de revisión y la de los datos de ejemplo. Las filas suman el total, y `make coverage` falla cuando un archivo no cae en ninguna fila. La fila de un módulo, como la del código común, lleva todo lo de su carpeta, también sus rutas, sus migraciones y sus traducciones, salvo los archivos de las filas propias. Las líneas de un archivo de traducciones cuentan como ejecutadas en cuanto el archivo se carga. Los archivos sin líneas ejecutables, como las interfaces, y los enums y las excepciones sin métodos, no cuentan líneas.
- **La medida:** solo líneas. Una línea cuenta como cubierta cuando una prueba la ejecutó, sin importar qué camino tomaron sus condiciones.
- **El driver:** PCOV 1.0.12, la extensión de PHP que registra las líneas que ejecuta un proceso, sobre PHP 8.5 (8.5.12 en las ejecuciones que midieron estas cifras). Solo está en la imagen del target `coverage` de `backend/Dockerfile`, que corre el servicio `api-coverage` de compose, y solo `make coverage` corre ese servicio. Las imágenes del stack local, de `make test-backend` y de las funciones no lo llevan.

## Por módulo

<!-- make coverage writes from here: do not edit by hand -->

| Módulo | Líneas cubiertas | Líneas | Cobertura | Umbral |
| --- | ---: | ---: | ---: | ---: |
| Billing | 1.991 | 2.056 | 96,8 % | 95 % |
| Catalog | 503 | 546 | 92,1 % | — |
| Delivery | 1.491 | 1.572 | 94,8 % | 90 % |
| Developers | 1.069 | 1.246 | 85,8 % | — |
| Dian | 2.053 | 2.181 | 94,1 % | 90 % |
| Identity | 1.051 | 1.119 | 93,9 % | — |
| Payments | 441 | 456 | 96,7 % | 95 % |
| Reference | 78 | 194 | 40,2 % | — |
| Workspace | 316 | 472 | 66,9 % | — |
| Código común: Http, Providers, Rules, Support | 1.545 | 1.902 | 81,2 % | — |
| Comandos de revisión | 21 | 1.836 | 1,1 % | — |
| Datos de ejemplo | 116 | 404 | 28,7 % | — |
| Total | 10.675 | 13.984 | 76,3 % | — |

El núcleo, los módulos por los que pasa un documento (Billing, Dian, Delivery y Payments): 5.976 de 6.265 líneas, 95,4 %.

<!-- make coverage writes up to here -->

El núcleo son los cuatro módulos por los que pasa un documento. Billing lo numera y calcula sus totales. Dian arma su XML, lo firma y lo envía a la DIAN. Delivery dibuja su PDF y lo envía por correo cuando la DIAN lo acepta. Payments registra lo que se paga contra él.

## Comandos de revisión y datos de ejemplo

Dos filas llevan código que corre por fuera de las pruebas del backend. `e2e/docs/coverage-rows.json` nombra sus archivos uno por uno, y cada uno de esos archivos cuenta en su fila propia, no en la de su módulo ni en la del código común. `make coverage` falla cuando ese archivo nombra un archivo que `backend/app` no tiene, nombra un archivo dos veces o nombra otra fila, y cuando deja alguna de las dos filas sin archivos.

**Comandos de revisión** lleva los nueve comandos que make corre como revisiones contra el stack en marcha o contra la nube emulada. PHPUnit solo corre la guarda que impide que siete de ellos corran en producción (`backend/tests/Integration/Security/ErrorsAndHeadersTest.php`).

| Comando | Archivo en `backend/app` | Objetivos de make | Trabajo del CI |
| --- | --- | --- | --- |
| `dian:check` | `Modules/Dian/Console/DianCheckCommand.php` | `make dian-check`, `make checks` | End-to-end test and checks |
| `delivery:check` | `Modules/Delivery/Console/DeliveryCheckCommand.php` | `make delivery-check`, `make checks` | ninguno |
| `billing:stress` | `Modules/Billing/Console/StressNumberingCommand.php` | `make stress`, `make checks` | ninguno |
| `payments:check` | `Modules/Payments/Console/PaymentsCheckCommand.php` | `make payments-check`, `make checks` | End-to-end test and checks |
| `dian:chaos` | `Modules/Dian/Console/DianChaosCommand.php` | `make chaos`, `make checks` | ninguno |
| `api:check` | `Modules/Developers/Console/ApiCheckCommand.php` | `make api-check`, `make checks` | End-to-end test and checks |
| `ui:check` | `Modules/Workspace/Console/UiCheckCommand.php` | `make ui-check`, `make checks` | ninguno |
| `cloud:check` | `Support/Cloud/CloudCheckCommand.php` | `make cloud-check`, `make cloud-e2e`, `make cloud-rotate SECRET=database-application` | Emulated cloud |
| `cloud:drill` | `Support/Cloud/CloudDrillCommand.php` | `make cloud-drill` | ninguno |

`make chaos`, `make cloud-check` y `make cloud-drill` corren su comando a través de `scripts/chaos.sh`, `scripts/cloud-check.sh` y `scripts/cloud-drill.sh`. Los objetivos de la nube emulada lo corren en la función de consola. Los comandos que el producto y su operación usan se quedan en su fila. Entre ellos están `chain:status` y `dian:probe`, que `make cloud-drill` corre como pasos de un runbook, `db:application-identity`, que `make cloud-check` corre después de las migraciones, como lo hace el paso migrate de `scripts/deploy.sh`, y `migrations:check`, que corre sin el stack. Lo mismo pasa con el código que usa un comando de revisión, como `Support/Cloud/EmulatedCloud.php`.

**Datos de ejemplo** lleva los seeders de la demo de Billing, Catalog, Developers, Dian e Identity, y los textos de la demo de cuatro de ellos, en inglés y en español: `Lang/en/demo.php` y `Lang/es/demo.php` de Billing, Catalog, Developers e Identity. `make demo`, `make seed`, `make cloud-demo` y `make screenshots` los cargan. En el CI, el trabajo End-to-end test and checks corre `make demo`, y el trabajo Emulated cloud corre `make cloud-demo`. Ninguna prueba del backend corre un seeder de la demo. Los textos cuentan como ejecutados porque la prueba de las traducciones (`backend/tests/Unit/Support/TranslationFilesTest.php`) carga cada archivo de traducciones de los módulos.

## Umbrales

Los umbrales del núcleo están en `e2e/docs/coverage-thresholds.json`, con su regla arriba. Solo los cuatro módulos del núcleo llevan uno. Un umbral es lo que su módulo midió cuando se fijó, redondeado hacia abajo a un múltiplo de 5, y nunca menos de 80 %. Se sube a mano, y nunca se baja para que una ejecución pase. `make coverage` falla cuando un módulo del núcleo mide por debajo de su umbral, y cuando el archivo rompe su regla.

Cada módulo del núcleo tiene un umbral: Billing, 95 %, que sale del 95,9 % que midió la última vez que se subió; Dian, 90 %, del 93,6 %; Delivery, 90 %, del 90,1 %; y Payments, 95 %, del 96,7 %. Se fijaron primero en 80 % para Billing y 85 % para los otros tres, con lo que midieron los cuatro cuando los comandos de revisión y los datos de ejemplo ya tenían filas propias: 82,5 %, 89,8 %, 88,4 % y 85,3 %. Subieron con pruebas de las partes de la API del núcleo que ninguna prueba recorría hasta entonces.

## Las pruebas unitarias de la aplicación web

Una segunda medida, aparte de la del backend: qué líneas del código de la aplicación web ejecutan sus pruebas unitarias, carpeta por carpeta. Sus cifras no se suman a las del backend, y la cifra del README sigue siendo solo la del núcleo.

- **Las pruebas:** las pruebas unitarias de la aplicación web, las mismas que corre `make test-frontend`: los archivos `frontend/src/**/*.test.ts`, que Vitest corre en un navegador simulado (happy-dom).
- **El código:** los archivos `.ts` y `.vue` de `frontend/src`, salvo las pruebas y las declaraciones de tipos (`.d.ts`). Un archivo que ninguna prueba carga también cuenta: el proveedor lo compila y cuenta sus líneas, ninguna ejecutada. Cada archivo cae en una fila: una fila por cada carpeta del primer nivel de `frontend/src` (`api`, `components`, `composables`, `config`, `i18n`, `layouts`, `lib`, `pages`, `router` y `stores`), y dos filas propias. `components/ui` lleva los componentes de shadcn-vue, código de terceros que lista `NOTICE`, así que la fila `components` lleva el resto de `components`. Los archivos de la raíz son `App.vue` y `main.ts`. Las filas suman el total, y `make coverage` falla cuando un archivo no cae en ninguna fila.
- **La medida:** solo líneas, como en el backend. Un archivo `.vue` cuenta las líneas de su script, y algunas de su plantilla: las líneas a las que remite el código compilado de la plantilla. Algunos archivos no cuentan líneas: los que solo tienen tipos, los que solo reexportan otros archivos, y los catálogos de traducciones `en.ts` y `es.ts` de `frontend/src/i18n`, cada uno un solo objeto exportado.
- **El proveedor:** la cobertura de Vitest con V8, el motor de JavaScript de Node.js: `@vitest/coverage-v8` 5.1.2, la misma versión de Vitest, sobre Node.js 26 (26.13.1 en las ejecuciones que midieron estas cifras). Solo `make coverage` lo activa (`frontend/vitest.config.ts`). `make test-frontend` corre las mismas pruebas sin él.

### Por carpeta

<!-- make coverage writes the web app's table from here: do not edit by hand -->

| Carpeta | Líneas cubiertas | Líneas | Cobertura |
| --- | ---: | ---: | ---: |
| api | 17 | 158 | 10,8 % |
| components, salvo components/ui | 1.411 | 2.690 | 52,5 % |
| composables | 92 | 124 | 74,2 % |
| config | 3 | 3 | 100,0 % |
| i18n | 14 | 19 | 73,7 % |
| layouts | 0 | 68 | 0,0 % |
| lib | 127 | 149 | 85,2 % |
| pages | 277 | 938 | 29,5 % |
| router | 0 | 52 | 0,0 % |
| stores | 12 | 15 | 80,0 % |
| components/ui, de shadcn-vue | 255 | 555 | 45,9 % |
| Archivos de la raíz | 0 | 7 | 0,0 % |
| Total | 2.208 | 4.778 | 46,2 % |

<!-- make coverage writes the web app's table up to here -->

### Sin umbral

La aplicación web no lleva umbral: su cifra sola dice menos de lo que se revisa. Las pruebas en el navegador de `make e2e` recorren la aplicación web en Chromium, contra el stack en marcha, y nada de lo que ejecutan cuenta aquí, así que una línea que esta tabla cuenta como no cubierta puede ejecutarse en una prueba en el navegador. Y una línea cubierta es solo una línea que una prueba unitaria ejecutó, no una línea que revisó. La cifra no dice que la aplicación web esté probada, ni que no lo esté.

## Qué no se mide

- El código que solo ejecutan procesos que las pruebas arrancan aparte. Las pruebas bifurcan algunos (`backend/tests/Support/Parallel.php`): los clientes de las pruebas de concurrencia, y los workers que las pruebas de recuperación de la entrega detienen en medio de un paso. La prueba de la referencia de la API corre `php artisan scramble:export` (`backend/tests/Integration/Developers/ApiReferenceTest.php`). Cada uno de esos procesos termina sin devolverle sus líneas a PHPUnit, así que una línea que solo ellos ejecutan cuenta como no cubierta.
- Lo que ejecutan `make e2e`, `make checks` y la nube emulada: las pruebas en el navegador, las revisiones contra el stack en marcha, los workers de la cola, el relay y las funciones Lambda. Los comandos de revisión cuentan en su fila propia. El código que usan cuenta en la fila de su módulo o en la del código común, donde una línea que solo ejecuta una revisión cuenta como no cubierta. En la tabla de la aplicación web, una línea que solo ejecuta una prueba en el navegador también cuenta como no cubierta.
- Las plantillas de Blade del PDF y de los correos, bajo `backend/app/Modules/Delivery/Views` y `backend/app/Modules/Identity/Views`. PHP ejecuta las copias que Blade compila en `backend/storage/framework/views`, así que ninguna ejecución podría contar sus líneas, y `backend/phpunit.xml` las deja por fuera. Las pruebas las renderizan de todos modos: las pruebas del PDF leen de vuelta su texto.
- Las ramas y los caminos: una línea con una condición cuenta como cubierta en cuanto se ejecuta, sin importar qué camino tome la condición.
- Las pruebas del simulador, de las funciones, de la app de CDK y de las herramientas del repositorio (`make test-simulator`, `make test-infra`, `make test-tools`). Las pruebas unitarias de la aplicación web (`make test-frontend`) se miden aparte, en [su propia tabla](#las-pruebas-unitarias-de-la-aplicación-web).
- El código del backend fuera de `backend/app`: las rutas, la configuración, las migraciones, los seeders y las traducciones de `backend/routes`, `backend/config`, `backend/database` y `backend/lang`.

## Cómo medirla

```sh
make coverage           # mide, escribe las dos tablas y la cifra del README, revisa los umbrales
make coverage CHECK=1   # mide y compara con lo publicado, sin escribir
```

`make coverage` arranca MySQL, Redis y el simulador, como `make test-backend`, y corre las pruebas del backend en `api-coverage`. PHPUnit escribe su reporte HTML en `backend/coverage/html/index.html`: las líneas de cada archivo, cubiertas o no, y las pruebas que ejecutaron cada una. Escribe su reporte JSON Lines en `backend/coverage/jsonl`. Luego corre las pruebas unitarias de la aplicación web en `web`, con `pnpm test --coverage`. Vitest escribe su resumen en `frontend/coverage/coverage-summary.json`, con las líneas y las líneas cubiertas de cada archivo, y `frontend/coverage/lcov.info`, con cada línea de cada archivo y cuántas veces la ejecutaron las pruebas. git ignora las dos carpetas. Luego `e2e/docs/coverage.mjs` suma las líneas por fila, y escribe las dos tablas de arriba y la cifra del README, en inglés y en español. Al final, vuelve a sellar cada traducción al español que sigue a su original, como hace `make docs-stamp`, y falla como él cuando una no lo sigue.

Con `CHECK=1` no escribe nada, y además falla cuando una cifra publicada, la del backend o la de la aplicación web, se aleja más de medio punto de la medida. La integración continua la corre en su trabajo Coverage, que escribe las dos tablas en el resumen del trabajo y guarda el reporte HTML del backend y los reportes de la aplicación web como artefactos por 3 días.

Las cifras llevan un decimal. Dos ejecuciones de `make coverage` contaron las mismas líneas cubiertas en cada fila de las dos tablas.
