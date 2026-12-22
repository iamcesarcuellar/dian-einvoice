# Cobertura de las pruebas

[English](../coverage.md) · **Español**

<!-- Traducción de docs/coverage.md con SHA-256 a633ccf62578936bb2a177cd554c2c1ff391b353afacc45060b5e7e0f06f01c3. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Qué líneas del código del backend ejecutan sus pruebas, módulo por módulo. `make coverage` la mide, escribe la tabla de abajo y la cifra del README, y revisa los umbrales del núcleo. Una línea cubierta es una línea que una prueba ejecutó, no una línea que una prueba revisó: una prueba puede ejecutar una línea sin hacer ninguna aserción sobre lo que hizo.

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
| Delivery | 1.490 | 1.572 | 94,8 % | 90 % |
| Developers | 1.069 | 1.246 | 85,8 % | — |
| Dian | 2.053 | 2.181 | 94,1 % | 90 % |
| Identity | 1.051 | 1.119 | 93,9 % | — |
| Payments | 441 | 456 | 96,7 % | 95 % |
| Reference | 78 | 194 | 40,2 % | — |
| Workspace | 316 | 472 | 66,9 % | — |
| Código común: Http, Providers, Rules, Support | 1.544 | 1.902 | 81,2 % | — |
| Comandos de revisión | 21 | 1.836 | 1,1 % | — |
| Datos de ejemplo | 116 | 404 | 28,7 % | — |
| Total | 10.673 | 13.984 | 76,3 % | — |

El núcleo, los módulos por los que pasa un documento (Billing, Dian, Delivery y Payments): 5.975 de 6.265 líneas, 95,4 %.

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

## Qué no se mide

- El código que solo ejecutan procesos que las pruebas arrancan aparte. Las pruebas bifurcan algunos (`backend/tests/Support/Parallel.php`): los clientes de las pruebas de concurrencia, y los workers que las pruebas de recuperación de la entrega detienen en medio de un paso. La prueba de la referencia de la API corre `php artisan scramble:export` (`backend/tests/Integration/Developers/ApiReferenceTest.php`). Cada uno de esos procesos termina sin devolverle sus líneas a PHPUnit, así que una línea que solo ellos ejecutan cuenta como no cubierta.
- Lo que ejecutan `make e2e`, `make checks` y la nube emulada: las pruebas en el navegador, las revisiones contra el stack en marcha, los workers de la cola, el relay y las funciones Lambda. Los comandos de revisión cuentan en su fila propia. El código que usan cuenta en la fila de su módulo o en la del código común, donde una línea que solo ejecuta una revisión cuenta como no cubierta.
- Las plantillas de Blade del PDF y de los correos, bajo `backend/app/Modules/Delivery/Views` y `backend/app/Modules/Identity/Views`. PHP ejecuta las copias que Blade compila en `backend/storage/framework/views`, así que ninguna ejecución podría contar sus líneas, y `backend/phpunit.xml` las deja por fuera. Las pruebas las renderizan de todos modos: las pruebas del PDF leen de vuelta su texto.
- Las ramas y los caminos: una línea con una condición cuenta como cubierta en cuanto se ejecuta, sin importar qué camino tome la condición.
- Las pruebas de la aplicación web, del simulador, de las funciones, de la app de CDK y de las herramientas del repositorio (`make test-frontend`, `make test-simulator`, `make test-infra`, `make test-tools`).
- El código del backend fuera de `backend/app`: las rutas, la configuración, las migraciones, los seeders y las traducciones de `backend/routes`, `backend/config`, `backend/database` y `backend/lang`.

## Cómo medirla

```sh
make coverage           # mide, escribe la tabla y la cifra del README, revisa los umbrales
make coverage CHECK=1   # mide y compara con lo publicado, sin escribir
```

`make coverage` arranca MySQL, Redis y el simulador, como `make test-backend`, y corre las pruebas en `api-coverage`. PHPUnit escribe su reporte HTML en `backend/coverage/html/index.html`: las líneas de cada archivo, cubiertas o no, y las pruebas que ejecutaron cada una. Escribe su reporte JSON Lines en `backend/coverage/jsonl`. git ignora los dos. Luego `e2e/docs/coverage.mjs` suma las líneas por fila, y escribe la tabla de arriba y la cifra del README, en inglés y en español. Al final, vuelve a sellar cada traducción al español que sigue a su original, como hace `make docs-stamp`, y falla como él cuando una no lo sigue.

Con `CHECK=1` no escribe nada, y además falla cuando una cifra publicada se aleja más de medio punto de la medida. La integración continua la corre en su trabajo Coverage, que escribe la tabla en el resumen del trabajo y guarda el reporte HTML como artefacto por 3 días.

Las cifras llevan un decimal. Las midió una ejecución de `make coverage`.
