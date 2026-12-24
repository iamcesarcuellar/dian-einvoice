# 6. Idempotencia en la API

[English](../../adr/0006-api-idempotency.md) · **Español**

<!-- Traducción de docs/adr/0006-api-idempotency.md con SHA-256 fadb6572849444d5794c1e14da0cd4f04533905bfe90fcb8011be55133672b64. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Un cliente que pierde la respuesta a un `POST`, por un tiempo de espera agotado o una conexión caída, no puede saber si corrió. Si envía la petición de nuevo, puede crear un segundo borrador o registrar un pago dos veces.

## Opciones consideradas

1. Una `Idempotency-Key` en un `POST`, cuya respuesta se guarda en la transacción del efecto de la petición.
2. Una respuesta guardada en una caché cuando termina la petición.
3. Sin llave: el cliente averigua si su petición corrió antes de repetirla.

## Decisión

La opción 1. Las rutas de una empresa ([`ApiMiddleware.php`](../../../backend/app/Http/ApiMiddleware.php)) corren [`HandleIdempotency.php`](../../../backend/app/Modules/Developers/Http/Middleware/HandleIdempotency.php). La primera petición reserva su llave para su empresa. Corre en una transacción que bloquea la fila de la llave con `FOR UPDATE NOWAIT` ([`IdempotencyStore.php`](../../../backend/app/Modules/Developers/Idempotency/IdempotencyStore.php)) y escribe en ella la respuesta, así que el efecto y la respuesta se confirman juntos o no se confirma ninguno. Cuando la base de datos termina esa transacción por un deadlock, la petición entera corre otra vez en una nueva, hasta cinco intentos en total, y un bloqueo con nombre (`GET_LOCK`) retiene la llave del primero al último. La misma petición recibe la respuesta guardada con `Idempotent-Replayed: true`. Otra petición con la llave recibe 422, y una llave cuya petición todavía corre recibe 409. Tres rutas cuya respuesta muestra un secreto una sola vez no guardan nada.

## Consecuencias

Lo que se gana: un cliente repite un `POST` sin riesgo, y el efecto ocurre una sola vez. Una caché escrita después del commit pierde la respuesta cuando el proceso muere entre los dos, y la repetición corre otra vez. Averiguar antes de repetir no ve una petición que todavía corre. Lo que cuesta: en esas rutas, cada `POST` con llave toma un bloqueo con nombre y corre en una transacción con un bloqueo de fila, y cada llave se queda 24 horas en una tabla.

## Confirmación

[`PublicApiTest`](../../../backend/tests/Integration/Developers/PublicApiTest.php): `test_an_idempotency_key_replays_and_refuses_another_request`, y `test_simultaneous_requests_with_one_idempotency_key_create_one_document`, seis procesos, una llave, un documento. [`IdempotencyTest`](../../../backend/tests/Integration/Developers/IdempotencyTest.php): `test_a_failure_between_the_effect_and_the_key_commits_neither` y las reservas de una petición que corre o que murió. [`KeyedRequestDeadlockTest`](../../../backend/tests/Integration/Developers/KeyedRequestDeadlockTest.php): una petición que corre otra vez después de un deadlock tiene efecto una sola vez, y ninguna otra con su llave corre entre dos intentos. `make test-backend` las corre. `make api-check` repite una emisión por HTTP y recibe la misma respuesta.
