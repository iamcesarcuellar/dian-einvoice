# Rendimiento

[English](../performance.md) · **Español**

<!-- Traducción de docs/performance.md con SHA-256 52f6065c90246d217905c7c81391fc4f8b13844dcd8e324093c4df190eb7593a. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Lo que midió `make load` en una máquina: el stack local bajo una mezcla de operaciones de la API, primero en pasos hasta el primero que rompe un objetivo de servicio y después a una tasa sostenida. La DIAN es el simulador local, y cada empresa, cliente y documento es sintético. Cada cifra de esta página sale de una ejecución guardada en [scripts/load/runs](../../scripts/load/runs), y `make load-report` la escribe aquí. La página no dice nada de la arquitectura de AWS, que nunca se ha desplegado, ni de ninguna otra máquina, y no promete ninguna capacidad.

## Qué se midió

<!-- make load-report writes "runs" from here: do not edit by hand -->

| Ejecución | Papel | Commit | Medida el | Pasos | Carga sostenida |
| --- | --- | --- | --- | --- | --- |
| run-016 | Antes de los arreglos | `a5c06ce` | 15 de diciembre de 2026 | Pasó | Falló: se detuvo mail-1 y falló la revisión del producto |
| run-028 | Después: las cifras de esta página | `5e97417` | 20 de diciembre de 2026 | Pasó | Pasó |
| run-029 | Después: lo que se repite | `5e97417` | 20 de diciembre de 2026 | Pasó | Pasó |

Cada ejecución de la tabla se resumió otra vez desde sus datos crudos con las reglas de [scripts/load/config.json](../../scripts/load/config.json). run-016 corrió con reglas anteriores, sin la medida de la cadena ni el tick del núcleo, y su propio resumen dio los mismos veredictos.

<!-- make load-report writes "runs" up to here -->

<!-- make load-report writes "setup" from here: do not edit by hand -->

- **El stack:** el stack local como lo levanta `make up`, sin la aplicación web: la API, 2 workers, el relay, MySQL, Redis, el buzón local y el simulador, con sus límites, en un proyecto de compose propio y con datos propios.
- **La mezcla:** de cada 20 operaciones, 5 emiten una factura con 2 peticiones, su borrador y luego su emisión; 10 leen un documento, 3 listan documentos y 2 registran un pago. Son 1,25 peticiones por operación.
- **Los objetivos,** los de [docs/es/observability.md](observability.md): el 99,9 % de las peticiones sin un 5xx; el 99 % con respuesta en 1 s o menos; y el 99 % de los documentos emitidos con la respuesta de la DIAN en 5 minutos o menos.
- **Los escenarios:** pasos de 60 s a 4, 8, 16, 32, 64 y 128 operaciones por segundo, uno tras otro, hasta el primer paso que rompe un objetivo; después, en un stack propio, 300 s a 16 operaciones por segundo.

<!-- make load-report writes "setup" up to here -->

Cada escenario levanta su propio stack, con datos propios, y lo quita al terminar: el stack local de `make up` y sus datos no se tocan. k6 envía las operaciones desde la misma máquina. Dos muestreadores leen la cola, la base de datos y el reloj cada segundo. Cuando un escenario termina, la carga espera a que la cadena acabe y revisa el producto: cada factura emitida terminó aceptada, el simulador aceptó cada una una sola vez, los números no tienen repetidos ni saltos, y cada pago quedó registrado una vez.

## La carga sostenida

<!-- make load-report writes "sustained" from here: do not edit by hand -->

En run-028, la carga sostenida corrió 300 s a 16 operaciones por segundo. k6 envió 6.002 peticiones, 20 por segundo, y ninguna falló: ningún 5xx y ninguna sin respuesta. El 100 % tuvo respuesta en 1 s o menos. De los 1.201 documentos emitidos, el 100 % tuvo la respuesta de la DIAN dentro de los 5 minutos del objetivo. El 99 % la tuvo en 2 s o menos, la mitad en 1 s o menos, y el más lento en 2 s. La DIAN aceptó 3,97 documentos por segundo, y la cola llegó a 23 trabajos. La revisión del producto pasó: de las 1.251 facturas que emitieron la preparación y la carga, 1.251 terminaron aceptadas, y se registraron 480 pagos.

| Operación | Peticiones | Fallidas | Mediana | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| Crear el borrador | 1.201 | 0 | 33 ms | 38 ms | 42 ms |
| Emitirlo | 1.201 | 0 | 39 ms | 48 ms | 69 ms |
| Leer un documento | 2.400 | 0 | 20 ms | 23 ms | 25 ms |
| Listar documentos | 720 | 0 | 28 ms | 32 ms | 33 ms |
| Registrar un pago | 480 | 0 | 28 ms | 32 ms | 36 ms |
| Todas | 6.002 | 0 | 28 ms | 42 ms | 48 ms |

Los tiempos de respuesta son los de las peticiones que tuvieron respuesta, como los midió k6; una petición fallida es una que recibió un 5xx o ninguna respuesta.

<!-- make load-report writes "sustained" up to here -->

## Los pasos

<!-- make load-report writes "steps" from here: do not edit by hand -->

En los pasos de run-028, todos los objetivos se cumplieron hasta 64 operaciones por segundo. El primer paso que rompió uno fue el de 128: rompió el objetivo de la DIAN. Allí k6 envió todas sus 7.680 llegadas. La cadena dio abasto hasta 16 operaciones por segundo, y dejó de dar abasto en 32. La regla de la tasa sostenida, en [scripts/load/config.json](../../scripts/load/config.json), es la tasa del último paso en que la cadena dio abasto y se cumplieron todos los objetivos: 16 operaciones por segundo, la tasa a la que corrió la carga sostenida.

| Operaciones por segundo | Peticiones por segundo | Fallidas | En 1 s | Emitidos | Aceptados | En espera al final | p99 de la DIAN | Cadena | Objetivos |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4 | 5 | 0 | 100 % | 60 | 58 | 2 | 2 s | Dio abasto | Cumplió los tres |
| 8 | 10 | 0 | 100 % | 118 | 118 | 2 | 2 s | Dio abasto | Cumplió los tres |
| 16 | 20 | 0 | 100 % | 238 | 235 | 6 | 2 s | Dio abasto | Cumplió los tres |
| 32 | 40 | 0 | 100 % | 476 | 354 | 127 | 17 s | No dio abasto | Cumplió los tres |
| 64 | 80 | 0 | 100 % | 952 | 347 | 732 | 107 s | No dio abasto | Cumplió los tres |
| 128 | 160 | 0 | 100 % | 1.919 | 255 | 2.399 | 191 s | No dio abasto | Rompió DIAN (estimación) |

Emitidos y aceptados: los documentos emitidos durante el paso y los que la DIAN aceptó durante él; en espera al final: los que seguían en camino cuando terminó. La cadena dio abasto cuando la DIAN aceptó al menos el 90 % de los documentos emitidos. p99 de la DIAN: el tiempo en que el 99 % de los documentos del paso tuvo la respuesta de la DIAN, según lo que guardó el producto cuando la cadena terminó. DIAN (estimación): el paso rompió el objetivo de la DIAN por la estimación al final: al ritmo con que respondió la DIAN durante el paso, los documentos que seguían esperando habrían tardado más que los 5 minutos del objetivo.

Los tiempos de respuesta de las peticiones de cada paso que tuvieron respuesta, como los midió k6. El primer gráfico los dibuja frente al objetivo de latencia.

| Operaciones por segundo | Mediana | p95 | p99 |
| --- | --- | --- | --- |
| 4 | 26 ms | 37 ms | 38 ms |
| 8 | 26 ms | 38 ms | 43 ms |
| 16 | 26 ms | 40 ms | 42 ms |
| 32 | 27 ms | 43 ms | 46 ms |
| 64 | 30 ms | 49 ms | 58 ms |
| 128 | 39 ms | 405 ms | 530 ms |

<!-- make load-report writes "steps" up to here -->

![El tiempo de respuesta de las peticiones de cada paso, frente al objetivo de latencia](../assets/es/performance-latency.svg)

![Los documentos que emitió cada paso, y los que la DIAN aceptó durante él](../assets/es/performance-chain.svg)

## Qué cede primero

La cadena cede primero. Con los workers del stack local, deja de dar abasto en un paso que todavía cumple todos los objetivos de servicio: la DIAN acepta menos documentos de los que emite el paso, y la cola crece. El objetivo que cae con ella, el tiempo hasta la respuesta de la DIAN, se rompe solo en un paso más alto. Allí se rompe por la estimación al final del paso: ya sin carga, cada documento de ese paso tuvo su respuesta dentro del objetivo.

<!-- make load-report writes "chain" from here: do not edit by hand -->

Con 2 workers, la cadena dio abasto hasta 16 operaciones por segundo: durante ese paso la DIAN aceptó 235 de los 238 documentos emitidos, el 98,73 %. En 32 dejó de dar abasto: aceptó 354 de los 476 emitidos, el 74,36 %, y 127 esperaban al final del paso. Lo más que la DIAN aceptó en un paso fueron 5,89 documentos por segundo, en 32. Desde ahí la cola creció con la carga: su pico fue de 294 trabajos en 32, 1.440 en 64 y 4.762 en 128. Ningún objetivo se rompió en 32 y 64: el 99 % de los documentos de esos pasos tuvo la respuesta de la DIAN en 17 s y 107 s o menos, por debajo de los 5 minutos del objetivo.

<!-- make load-report writes "chain" up to here -->

<!-- make load-report writes "api" from here: do not edit by hand -->

En run-028, los pasos se detuvieron en 128 operaciones por segundo, el primer paso que rompió un objetivo: rompió el objetivo de la DIAN. k6 envió todas sus 7.680 llegadas. El 100 % de las peticiones tuvo respuesta en 1 s o menos, frente al 99 % del objetivo, y el p99 de su tiempo de respuesta fue de 530 ms. El contenedor de la API usó 4,7 procesadores en promedio y 5,2 en su pico, más que cualquier otro contenedor del stack. El de la base de datos fue el contenedor que más se acercó a su límite de memoria: 981 MiB de 1.024 MiB. Ningún contenedor de la carga tiene límite de procesador, y la máquina tiene 24. El objetivo de la DIAN se rompió por la estimación al final del paso: esperaban 2.399 documentos y, al ritmo de 4,17 por segundo con que respondió la DIAN durante el paso, la cadena habría tardado 9,6 minutos en responderlos, más que los 5 minutos del objetivo. Ya sin carga, cada documento que emitió el paso tuvo su respuesta en 192 s o menos. En run-029, el mismo paso rompió el objetivo de latencia y el objetivo de la DIAN: el 97,33 % de sus peticiones tuvo respuesta en 1 s o menos.

<!-- make load-report writes "api" up to here -->

Un paso dura un minuto. Que una tasa cumpla todos los objetivos durante un minuto no muestra que se sostenga más tiempo: los documentos que siguen esperando al final de un paso siguen esperando durante el siguiente. Los pasos dicen dónde cede cada parte; la carga sostenida, a la tasa que da la regla, dice lo que hizo el stack durante más tiempo.

## La memoria y los procesadores de cada contenedor

<!-- make load-report writes "containers" from here: do not edit by hand -->

En run-028, la memoria más alta de cada contenedor, frente a su límite, y los procesadores que usó en promedio y en su pico, durante los pasos y durante la carga sostenida. En el Docker de la máquina no corría ningún otro contenedor. Los procesadores de la máquina estuvieron ocupados el 14,62 % del tiempo durante los pasos, y el 8,81 % durante la carga sostenida.

| Contenedor | Límite de memoria | Pasos: memoria | Pasos: procesadores, promedio / pico | Sostenida: memoria | Sostenida: procesadores, promedio / pico |
| --- | --- | --- | --- | --- | --- |
| api-1 | 512 MiB | 200 MiB | 1,4 / 5,2 | 97 MiB | 0,4 / 0,5 |
| db-1 | 1.024 MiB | 981 MiB | 0,6 / 2,2 | 773 MiB | 0,3 / 0,3 |
| db-sampler-1 | 64 MiB | 6 MiB | 0 / 0 | 5 MiB | 0 / 0 |
| k6-1 | 2.048 MiB | 168 MiB | 0 / 0,2 | 51 MiB | 0 / 0 |
| mail-1 | 384 MiB | 295 MiB | 0 / 0 | 319 MiB | 0 / 0 |
| queue-sampler-1 | 32 MiB | 2 MiB | 0 / 0 | 2 MiB | 0 / 0 |
| redis-1 | 128 MiB | 13 MiB | 0 / 0,1 | 6 MiB | 0 / 0 |
| relay-1 | 192 MiB | 66 MiB | 0 / 0,2 | 77 MiB | 0 / 0,2 |
| simulator-1 | 384 MiB | 134 MiB | 0,4 / 0,9 | 130 MiB | 0,3 / 0,6 |
| worker-1 | 256 MiB | 193 MiB | 0,4 / 0,9 | 180 MiB | 0,4 / 0,9 |
| worker-2 | 256 MiB | 192 MiB | 0,4 / 0,9 | 184 MiB | 0,4 / 0,8 |

<!-- make load-report writes "containers" up to here -->

![La memoria más alta de cada contenedor, frente a su límite](../assets/es/performance-memory.svg)

## Antes y después

<!-- make load-report writes "before" from here: do not edit by hand -->

run-016, la primera medición, sobre el commit `a5c06ce` el 15 de diciembre de 2026, encontró dos defectos:

- **Los borradores creados al mismo tiempo fallaban por un deadlock.** En los pasos de run-016, a 128 operaciones por segundo, 889 de las 1.920 creaciones de borrador recibieron un 500, y la base de datos contó 889 deadlocks durante el paso. El 89,79 % de las peticiones del paso no recibió un 5xx, frente al 99,9 % del objetivo. En las ejecuciones de después, ninguna petición recibió un 5xx, en ningún paso ni en la carga sostenida. La base de datos no contó ningún deadlock en ellas.
- **El buzón local moría por falta de memoria.** En la carga sostenida de run-016, el núcleo mató el buzón local (código de salida 137) cuando ya se habían entregado 829 documentos. Al terminar la carga, seguían 414 trabajos en la cola que comparten la cadena y la entrega, 2 eventos del outbox sin publicar y 420 documentos esperando su entrega, y la revisión del producto falló: 1.248 de 1.250 facturas aceptadas. En las ejecuciones de después, el buzón siguió vivo hasta el final, se entregaron 1.251 de 1.251 documentos en la carga sostenida de run-028 y 1.251 de 1.251 en la de run-029, y la revisión del producto pasó en los dos escenarios de las dos. Su memoria llegó a 319 MiB y a 303 MiB de sus 384 MiB; su límite había sido de 128 MiB.

<!-- make load-report writes "before" up to here -->

Entre la ejecución de antes y las de después, tres cambios tocan lo que mide la carga:

- **El arreglo de los borradores,** el commit `1449c11`. Un borrador nuevo ya no borra filas que no tiene antes de escribir las suyas: ese borrado igual bloquea el salto donde irían las filas, así que dos borradores creados a la vez se esperaban el uno al otro. Un cambio de borrador que choca con un deadlock ahora vuelve a correr, como ya lo hacía una emisión. `DraftsTest`, del backend, sostiene los dos: varios clientes de la API crean borradores al mismo tiempo en una prueba, y cambian los suyos en otra. Dos cambios todavía pueden chocar en un deadlock, y un cambio que pierde todos sus intentos todavía recibe un 5xx.
- **El arreglo del buzón local,** el commit `e390643`. Subió el límite de memoria del buzón. Ninguna prueba sostiene ese límite. El resumen de la carga hace fallar un escenario cuando se detiene un contenedor del stack, así que una ejecución volvería a mostrar el defecto.
- **Las dependencias del backend,** el commit `83aa4de`. Subió en el archivo de bloqueo del backend los componentes de Symfony, `guzzlehttp/guzzle` y `guzzlehttp/psr7`, para cerrar avisos de seguridad.

Los demás commits entre ellas no cambian nada de lo que alcanzan las peticiones de la carga. `517507e` cambia la respuesta de la API a una regla del simulador que no se puede forzar, en una ruta que la carga nunca llama. `e4adbad` y `5e97417` cambian cómo la carga juzga una ejecución, y esta página juzga las tres ejecuciones con las mismas reglas. Desde `5e97417`, el muestreador de la cola también lee el tick del núcleo cada segundo.

Lo que cada defecto dejó de hacer se le atribuye a su arreglo. Las demás cifras también se movieron entre la ejecución de antes y las de después, y tienen más de una causa posible: la actualización de las dependencias, la lectura del tick del núcleo en el muestreador de la cola, los otros contenedores que corrían en el Docker de la máquina durante la ejecución de antes, los saltos pequeños del reloj en esa ejecución y la variación entre ejecuciones que mide la sección siguiente. Esta página no le atribuye ninguna de esas diferencias a una sola causa.

## Qué se repite

<!-- make load-report writes "repeat" from here: do not edit by hand -->

run-029 corrió la misma carga sobre el mismo commit, después de run-028. Los pasos se repitieron: el mismo último paso cumplió todos los objetivos, el mismo primer paso rompió uno y la cadena dio abasto hasta el mismo último paso. Lo que rompió ese paso no se repitió: en run-028, el objetivo de la DIAN; en run-029, el objetivo de latencia y el objetivo de la DIAN. De las cifras de la tabla, 2 variaron en más de una décima parte.

| Cifra | run-028 | run-029 | Varió |
| --- | --- | --- | --- |
| Pasos: el último paso que cumplió todos los objetivos | 64 | 64 | No |
| Pasos: el primer paso que rompió uno | 128 | 128 | No |
| Pasos: los objetivos que rompió ese paso | DIAN | Latencia y DIAN | Sí |
| Pasos: el último paso en que la cadena dio abasto | 16 | 16 | No |
| Documentos aceptados por segundo, en 32 | 5,89 | 5,84 | No |
| Documentos aceptados por segundo, en 64 | 5,77 | 5,62 | No |
| Documentos aceptados por segundo, en 128 | 4,17 | 4,03 | No |
| El pico de la cola, en 32 | 294 | 308 | No |
| El pico de la cola, en 64 | 1.440 | 1.468 | No |
| El pico de la cola, en 128 | 4.762 | 4.813 | No |
| p99 de la DIAN, en 32 | 17 s | 18 s | No |
| p99 de la DIAN, en 64 | 107 s | 112 s | No |
| p99 de la DIAN, en 128 | 191 s | 199 s | No |
| En 1 s, en 128 | 100 % | 97,33 % | No |
| Llegadas que envió k6, en 128 | 7.680 | 7.681 | No |
| Procesadores de la API en promedio, en 128 | 4,7 | 4,9 | No |
| Sostenida: peticiones | 6.002 | 6.002 | No |
| Sostenida: fallidas | 0 | 0 | No |
| Sostenida: p99 de las peticiones | 48 ms | 72 ms | Sí |
| Sostenida: p99 de la DIAN | 2 s | 2 s | No |
| Sostenida: documentos aceptados por segundo | 3,97 | 3,97 | No |
| Sostenida: el pico de la cola | 23 | 28 | Sí |

Varió: otro paso u otro objetivo, o una cifra que difiere en más de una décima parte de la mayor de las dos.

<!-- make load-report writes "repeat" up to here -->

## El reloj

Las cifras de la carga dependen del reloj de la máquina. k6 marca el ritmo de sus llegadas y mide sus peticiones con el reloj del núcleo, y los muestreadores calculan sus tasas con él: si el núcleo lo corre más despacio, la carga va más despacio de lo que dicen sus tasas, y cada tiempo parece más corto. Un salto del reloj de pared no los toca, pero mueve los tiempos que el producto guarda con el reloj de pared, como el momento en que respondió la DIAN. El reloj de una máquina virtual puede desviarse: el sistema que la aloja puede frenarlo, acelerarlo o hacerlo saltar.

El resumen mide el reloj de cada escenario de dos maneras:

- **Los saltos.** Cada segundo, el muestreador de la cola lee el reloj de pared, como lo da Redis, y el tiempo desde que arrancó la máquina, que no salta. Lo que el reloj de pared avanzó por encima de ese tiempo es un salto, como el de una sincronización de hora que corrige el reloj de golpe. La medida son los segundos saltados frente a la duración del escenario.
- **El freno.** El mismo muestreador lee el tick y la frecuencia del núcleo, sin cambiarlos, con el `adjtimex` de BusyBox de su imagen de Redis. Un tick o una frecuencia fuera de sus valores nominales quieren decir que el núcleo corre su reloj más despacio o más rápido que su contador, como lo hace una sincronización que corrige el reloj poco a poco, sin un solo salto. La medida es cuánto más despacio o más rápido, ponderado por el tiempo, en todo el escenario y en cada una de sus ejecuciones de k6. Donde el tick no se puede leer, el resumen lo dice, y deciden solo los saltos.

Un escenario de pasos o sostenido cuyo reloj pasa cualquiera de los dos límites falla: no es una medición, `make load` no termina con éxito y `make load-save` se niega a guardar la ejecución. El escenario `smoke` solo informa su reloj, porque también corre en la integración continua, en máquinas que la carga no juzga. Ninguna de las dos medidas ve un contador que ande mal por debajo de Linux: para eso haría falta una hora de fuera de la máquina, y la carga nunca sale de ella.

<!-- make load-report writes "clock" from here: do not edit by hand -->

| Ejecución | Escenario | Duración | Saltos | Segundos saltados | Saltos: parte de la duración | Freno: la parte mayor | Dentro de sus límites |
| --- | --- | --- | --- | --- | --- | --- | --- |
| run-016 | Pasos | 718 s | 1 | 0,4 s | 0,06 % | Sin leer | Sí |
| run-016 | Carga sostenida | 317,8 s | 2 | 0,8 s | 0,26 % | Sin leer | Sí |
| run-028 | Pasos | 806,8 s | 0 | 0 s | 0 % | < 0,01 % | Sí |
| run-028 | Carga sostenida | 321,1 s | 0 | 0 s | 0 % | < 0,01 % | Sí |
| run-029 | Pasos | 826,9 s | 0 | 0 s | 0 % | < 0,01 % | Sí |
| run-029 | Carga sostenida | 322,2 s | 0 | 0 s | 0 % | < 0,01 % | Sí |

El reloj de cada escenario tiene dos límites: los saltos del reloj de pared, como mucho el 2,5 % de la duración del escenario, y el freno del núcleo, como mucho el 2,5 %. run-016 corrió antes de que se leyera el tick del núcleo: para ella, deciden solo los saltos. Los tiempos hasta la respuesta de la DIAN se guardan al segundo, con el reloj de pared. Un salto cayó dentro de la espera de algunos documentos, y el resumen se lo descontó: 4 en la carga sostenida de run-016. Cada tiempo publicado tiene un margen de 1,5 s.

<!-- make load-report writes "clock" up to here -->

## Repetirla

```sh
make load                              # los pasos y después la carga sostenida, cada uno en un stack propio
make load-scenario SCENARIO=sustained  # un escenario: steps, sustained o smoke
make load-save RUN=run-030 ROLE=after  # guarda una ejecución de load-results/ en scripts/load/runs
make load-report                       # escribe esta página, sus gráficos y la frase de los README desde las ejecuciones guardadas
```

Cada ejecución deja una carpeta en `load-results/`, que git ignora, con los datos crudos y un resumen de cada escenario. `make load` termina con éxito solo cuando los dos escenarios hicieron lo suyo. `make load-save` guarda lo que esta página necesita de una ejecución, sin los datos crudos. `make docs-check`, parte de `make lint`, falla cuando esta página, su original en inglés, sus gráficos o la frase de los README no son lo que `make load-report` escribe desde las ejecuciones guardadas.

<!-- make load-report writes "time" from here: do not edit by hand -->

De su primer archivo al último, run-028 tardó 19 min 37 s y dejó 8,8 MB, run-029 tardó 19 min 58 s y dejó 8,9 MB y run-016 tardó 18 min 6 s y dejó 7,9 MB en su carpeta de load-results/.

<!-- make load-report writes "time" up to here -->

## La máquina

<!-- make load-report writes "machine" from here: do not edit by hand -->

| Máquina | run-016 | run-028 | run-029 |
| --- | --- | --- | --- |
| Procesador | Intel(R) Core(TM) i9-14900HX, 24 procesadores según el sistema | Intel(R) Core(TM) i9-14900HX, 24 procesadores según el sistema | Intel(R) Core(TM) i9-14900HX, 24 procesadores según el sistema |
| Memoria | 23,5 GiB | 23,5 GiB | 23,5 GiB |
| Swap | Sin registrar | 8 GiB | 8 GiB |
| Disco que usa Docker | 1.006,9 GiB | 1.006,9 GiB | 1.006,9 GiB |
| Sistema | Ubuntu 24.04.4 LTS en WSL 2, núcleo de Linux 6.6.87.1 | Ubuntu 24.04.4 LTS en WSL 2, núcleo de Linux 6.6.87.1 | Ubuntu 24.04.4 LTS en WSL 2, núcleo de Linux 6.6.87.1 |
| Fuente de reloj del núcleo | Sin registrar | `tsc` | `tsc` |
| Docker | Engine 29.1.3, Compose 2.40.3+ds1-0ubuntu1~24.04.1, cgroup v2 con el controlador systemd | Engine 29.1.3, Compose 2.40.3+ds1-0ubuntu1~24.04.1, cgroup v2 con el controlador systemd | Engine 29.1.3, Compose 2.40.3+ds1-0ubuntu1~24.04.1, cgroup v2 con el controlador systemd |
| Otros contenedores en Docker | 5, con 129 MiB de memoria como mucho y el 0,19 % de un procesador en promedio | Ninguno | Ninguno |

- **Los límites de los contenedores de la carga,** en run-028: memoria, api-1 512 MiB, db-1 1.024 MiB, mail-1 384 MiB, redis-1 128 MiB, relay-1 192 MiB, simulator-1 384 MiB, worker-1 256 MiB, worker-2 256 MiB; procesadores, ninguno. Fueron los mismos en las otras ejecuciones, salvo que en run-016, mail-1 tenía 128 MiB.
- **El backend,** el mismo en las tres ejecuciones: la imagen development, como la corre `make up`: PHP 8.5.12 con opcache encendido y su JIT apagado, FrankenPHP v1.13.5, Laravel 13.46.0, el entorno local con el modo de depuración encendido, sin ninguna caché construida, y la cola de redis.

<!-- make load-report writes "machine" up to here -->

## Los límites de la medida

- **Una máquina.** Cada cifra sale de la máquina de arriba. Otra máquina da otras cifras.
- **El simulador.** La DIAN es el simulador local, en la misma máquina. No se miden los tiempos de respuesta de la DIAN real ni sus límites.
- **k6 en la misma máquina.** La carga y el stack comparten los procesadores y la memoria de la máquina. Lo que toma k6 está en la tabla de los contenedores.
- **Pasos de un minuto.** Un paso que cumple todos los objetivos durante un minuto no muestra que su tasa se sostenga más tiempo.
- **La cola única del stack local.** La cadena y la entrega comparten la cola del stack local y sus workers. En la ejecución de antes, el núcleo mató el buzón local durante la carga sostenida. Cuando terminó la carga, la cola compartida todavía tenía trabajos, había documentos esperando su entrega y la cadena no había terminado. Después del arreglo del buzón, a la tasa sostenida, la cadena y la entrega terminaron en las dos ejecuciones. Por encima de esa tasa, las ejecuciones no separan quién frena a quién.
- **Solo el stack local.** Nada de esto mide la arquitectura de AWS: el borde, las funciones, las colas ni la base de datos de la etapa de producción.
