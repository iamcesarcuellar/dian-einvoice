# 1. Un monolito modular

[English](../../adr/0001-modular-monolith.md) · **Español**

<!-- Traducción de docs/adr/0001-modular-monolith.md con SHA-256 9ad17caa7e049595e16a450059208eea28371836ae514cec82d2a4a07d49f6b9. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

El backend cubre la facturación, la cadena de la DIAN, la entrega, los pagos, la API pública y los webhooks. Muchos cambios cruzan esas partes. Una emisión escribe el documento, su numeración, su línea de tiempo y su evento del outbox, y cada uno de esos cambios se confirma completo o no se confirma.

## Opciones consideradas

1. Un monolito modular: una aplicación y una base de datos, con una carpeta por módulo.
2. Microservicios: un servicio y una base de datos por módulo, con llamadas por la red y consistencia eventual entre ellos.

## Decisión

La opción 1. Una aplicación de Laravel sobre una base de datos MySQL, con nueve módulos en [`app/Modules`](../../../backend/app/Modules). Las rutas de cada módulo van bajo `/api/v1` ([`routes/api.php`](../../../backend/routes/api.php)). Ocho módulos tienen tablas propias, y Workspace solo lee. Un cambio que cruza módulos es una sola transacción, como lo es una emisión en [`IssueDocument.php`](../../../backend/app/Modules/Billing/Services/IssueDocument.php). Payments registra los pagos contra las facturas de Billing solo a través de dos puertos que Billing implementa, [`InvoiceLedger.php`](../../../backend/app/Modules/Payments/Ports/InvoiceLedger.php) y [`ReceiptNumbering.php`](../../../backend/app/Modules/Payments/Ports/ReceiptNumbering.php), sin llave foránea entre sus tablas. [Módulos](../architecture.md#módulos) da el detalle.

## Consecuencias

Lo que se gana: un solo artefacto que desplegar, una transacción por cambio y un solo lugar donde leer un flujo completo. Lo que cuesta: las fronteras se sostienen solo por convención. Ninguna herramienta las vigila, y algunos módulos se importan entre sí en los dos sentidos, como Billing y Dian.

## Confirmación

[`IdempotencyTest::test_a_failure_between_the_effect_and_the_key_commits_neither`](../../../backend/tests/Integration/Developers/IdempotencyTest.php) hace fallar una petición entre su borrador y su llave de idempotencia, y no conserva ninguno de los dos. [`PaymentsTest::test_simultaneous_payments_never_collect_more_than_the_balance`](../../../backend/tests/Integration/Payments/PaymentsTest.php) envía ocho pagos a la vez a través de los puertos: caben exactamente cuatro, y la factura termina pagada. `make test-backend` corre las dos. En el stack local, `make payments-check` envía veinte, y caben exactamente diez. Nada prueba las fronteras: no hay una prueba de arquitectura, y PHPStan no tiene reglas propias.
