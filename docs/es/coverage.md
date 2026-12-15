# Cobertura de las pruebas

[English](../coverage.md) · **Español**

<!-- Traducción de docs/coverage.md con SHA-256 fa09e77dd89ba5700e39d12d4d9cfffffa898e11254d2b09338363593576dd79. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Qué líneas del código del backend ejecutan sus pruebas, módulo por módulo. `make coverage` la mide, escribe la tabla de abajo y la cifra del README, y revisa los umbrales del núcleo. Una línea cubierta es una línea que una prueba ejecutó, no una línea que una prueba revisó: una prueba puede ejecutar una línea sin hacer ninguna aserción sobre lo que hizo.

## Qué se mide

- **Las pruebas:** todas las pruebas del backend, las mismas que corre `make test-backend`, con la misma configuración: las unitarias, y las de integración contra MySQL, Redis y el simulador.
- **El código:** los archivos PHP de `backend/app`, salvo las plantillas de Blade. Cada archivo cae en una fila: uno de los nueve módulos de `backend/app/Modules`, o el código común de `backend/app/Http`, `backend/app/Providers`, `backend/app/Rules` y `backend/app/Support`. Las filas suman el total, y `make coverage` falla cuando un archivo no cae en ninguna fila. La fila de un módulo lleva todo lo de su carpeta, también sus rutas, sus migraciones, sus seeders y sus traducciones. Las líneas de un archivo de traducciones cuentan como ejecutadas en cuanto el archivo se carga. Los archivos sin líneas ejecutables, como las interfaces, y los enums y las excepciones sin métodos, no cuentan líneas.
- **La medida:** solo líneas. Una línea cuenta como cubierta cuando una prueba la ejecutó, sin importar qué camino tomaron sus condiciones.
- **El driver:** PCOV 1.0.12, la extensión de PHP que registra las líneas que ejecuta un proceso, sobre PHP 8.5 (8.5.12 en las ejecuciones que midieron estas cifras). Solo está en la imagen del target `coverage` de `backend/Dockerfile`, que corre el servicio `api-coverage` de compose, y solo `make coverage` corre ese servicio. Las imágenes del stack local, de `make test-backend` y de las funciones no lo llevan.

## Por módulo

<!-- make coverage writes from here: do not edit by hand -->

| Módulo | Líneas cubiertas | Líneas | Cobertura | Umbral |
| --- | ---: | ---: | ---: | ---: |
| Billing | 1.732 | 2.366 | 73,2 % | ninguno |
| Catalog | 537 | 630 | 85,2 % | — |
| Delivery | 1.394 | 1.769 | 78,8 % | ninguno |
| Developers | 1.086 | 1.470 | 73,9 % | — |
| Dian | 1.959 | 2.545 | 77,0 % | ninguno |
| Identity | 1.064 | 1.200 | 88,7 % | — |
| Payments | 392 | 565 | 69,4 % | ninguno |
| Reference | 78 | 194 | 40,2 % | — |
| Workspace | 319 | 577 | 55,3 % | — |
| Código común: Http, Providers, Rules, Support | 1.517 | 2.653 | 57,2 % | — |
| Total | 10.078 | 13.969 | 72,1 % | — |

El núcleo, los módulos por los que pasa un documento (Billing, Dian, Delivery y Payments): 5.477 de 7.245 líneas, 75,6 %.

<!-- make coverage writes up to here -->

El núcleo son los cuatro módulos por los que pasa un documento. Billing lo numera y calcula sus totales. Dian arma su XML, lo firma y lo envía a la DIAN. Delivery dibuja su PDF y lo envía por correo cuando la DIAN lo acepta. Payments registra lo que se paga contra él.

## Umbrales

Los umbrales del núcleo están en `e2e/docs/coverage-thresholds.json`, con su regla arriba. Solo los cuatro módulos del núcleo llevan uno. Un umbral es lo que su módulo midió cuando se fijó, redondeado hacia abajo a un múltiplo de 5, y nunca menos de 80 %. Se sube a mano, y nunca se baja para que una ejecución pase. `make coverage` falla cuando un módulo del núcleo mide por debajo de su umbral, y cuando el archivo rompe su regla.

Ninguno de los cuatro llegó a 80 % cuando se escribió el archivo: Billing midió 73,2 %, Dian 77,0 %, Delivery 78,8 % y Payments 69,4 %. Así que ninguno tiene umbral, y el archivo guarda lo que midió cada uno. Hoy la cifra de ningún módulo hace fallar `make coverage`.

## Qué no se mide

- El código que solo ejecutan procesos que las pruebas arrancan aparte: los que las pruebas de concurrencia bifurcan (`backend/tests/Support/Parallel.php`), y el `php artisan scramble:export` de la prueba de la referencia de la API (`backend/tests/Integration/Developers/ApiReferenceTest.php`). Cada uno de esos procesos termina sin devolverle sus líneas a PHPUnit, así que una línea que solo ellos ejecutan cuenta como no cubierta.
- Lo que ejecutan `make e2e`, `make checks` y la nube emulada: las pruebas en el navegador, las revisiones contra el stack en marcha, los workers de la cola, el relay y las funciones Lambda. Los comandos que corre `make checks` están en los módulos, así que una línea que solo ellos ejecutan cuenta en la fila de su módulo, como no cubierta.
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

Las cifras llevan un decimal: tres ejecuciones de `make coverage` contaron las mismas líneas cubiertas en cada fila.
