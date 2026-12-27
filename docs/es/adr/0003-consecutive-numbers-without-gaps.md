# 3. Números consecutivos sin saltos

[English](../../adr/0003-consecutive-numbers-without-gaps.md) · **Español**

<!-- Traducción de docs/adr/0003-consecutive-numbers-without-gaps.md con SHA-256 bb5f00fa67fa6b7254440d6f03213f180e5ac72cc7c0ddf24dcf764953e1788e. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Un rango de numeración es un tramo de números que autoriza la DIAN. Sus facturas los toman en orden, sin saltarse ni repetir ninguno, incluso cuando varias emisiones del rango corren a la vez, o cuando una falla después de tomar su número.

## Opciones consideradas

1. El número al emitir, dentro de la transacción de la emisión, con un bloqueo sobre la fila del rango.
2. Una columna autoincremental o una secuencia de la base de datos.
3. El número al crear el borrador.

## Decisión

La opción 1. Un borrador no tiene número. [`IssueDocument.php`](../../../backend/app/Modules/Billing/Services/IssueDocument.php) bloquea la fila de una factura y luego la de su rango (`SELECT … FOR UPDATE`), así que las emisiones de un mismo rango hacen fila por él. Una nota bloquea su rango, después la factura que corrige y, de última, su propia fila. Un borrador nuevo de una nota nombra los dos primeros en ese orden. Registrar la aceptación de una nota y reenviarla también bloquean la factura antes que la nota. Así que las notas de una factura también hacen fila, y la que espera no tiene bloqueada ninguna nota que otra lea. La emisión toma el siguiente número del rango y lo avanza en la misma transacción. Una falla revierte el número junto con todo lo demás. La emisión de una nota crédito todavía puede caer en un deadlock, como con un cambio que pasa otro borrador de su factura a su rango. Después de uno, la transacción corre otra vez, hasta cinco intentos en total, o la petición entera cuando lleva una `Idempotency-Key`. [Decisiones de diseño](../architecture.md#decisiones-de-diseño) da el detalle.

## Consecuencias

Lo que se gana: los números de un rango no tienen saltos ni repetidos, falle lo que falle. Un autoincremento o una secuencia conservan el valor que tomó una transacción revertida, y un borrador eliminado dejaría su número sin usar. Lo que cuesta: dos emisiones del mismo rango se esperan entre sí, y también dos notas de la misma factura.

## Confirmación

[`IssueTest::test_simultaneous_issues_take_consecutive_numbers_without_gaps_or_repeats`](../../../backend/tests/Integration/Billing/IssueTest.php) emite 12 borradores desde 12 procesos a la vez, y obtiene los números del 1 al 12. [`test_missing_requirements_answer_422_and_consume_no_number`](../../../backend/tests/Integration/Billing/IssueTest.php) rechaza una emisión y deja en 1 el siguiente número del rango. `make test-backend` corre las dos. Con el stack en marcha, `make stress` emite 60 facturas desde 20 procesos y revisa que sus números no tengan saltos ni repetidos.
