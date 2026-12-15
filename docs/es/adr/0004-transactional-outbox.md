# 4. Un outbox transaccional

[English](../../adr/0004-transactional-outbox.md) · **Español**

<!-- Traducción de docs/adr/0004-transactional-outbox.md con SHA-256 a0656416b5d10a7bcedbf8e219f87be4acc015b2f13da5c377b6d5d12cec7bd1. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Una emisión, un pago o un paso de la cadena cambian la base de datos y tienen que poner en marcha trabajo en otro lado: el siguiente paso, un correo, un webhook. Un mensaje enviado dentro de la transacción puede anunciar un cambio que luego se revierte, y uno enviado después del commit se pierde si el proceso muere entre los dos.

## Opciones consideradas

1. Un outbox transaccional: el evento es una fila de la transacción del cambio, que se publica después del commit.
2. Despachar el trabajo desde la transacción, o justo después de su commit.
3. Un servicio que lee el registro de transacciones de la base de datos y publica a partir de él.

## Decisión

La opción 1. El proceso que escribe registra cada evento en `outbox_events` a través de [`Outbox.php`](../../../backend/app/Support/Outbox/Outbox.php), dentro de la transacción de su cambio, así que el evento existe si y solo si el cambio se confirmó. [`OutboxRelay.php`](../../../backend/app/Support/Outbox/OutboxRelay.php) publica lo pendiente y toma las filas con `FOR UPDATE SKIP LOCKED`. En las funciones de la nube emulada, [`OutboxFastPath.php`](../../../backend/app/Support/Outbox/OutboxFastPath.php) publica los eventos de un proceso justo después de su commit, y la función relay publica los que quedan rezagados ([infrastructure.md](../infrastructure.md#el-outbox-sin-un-relay-que-corra-todo-el-tiempo)).

## Consecuencias

Lo que se gana: ningún evento para un cambio que se revirtió, y ninguno perdido cuando un proceso muere después de su commit. La opción 2 tiene uno de esos problemas, y la opción 3 suma un servicio que operar. Lo que cuesta: la entrega es al menos una vez, así que un evento puede llegar dos veces, y cada consumidor tiene que ser idempotente ([registro 5](0005-idempotent-consumers.md)).

## Confirmación

[`OutboxFastPathTest`](../../../backend/tests/Integration/Operations/OutboxFastPathTest.php) publica los eventos de una transacción después de su commit, nada para una que se revierte, todo después de una publicación que falla, y nunca dos veces una fila ya tomada. `make test-backend` la corre. `make chaos` mata los workers y el relay a mitad de la cadena, y cada factura termina aceptada una sola vez. `make cloud-check` deja un evento rezagado en el emulador, y la función relay lo publica.
