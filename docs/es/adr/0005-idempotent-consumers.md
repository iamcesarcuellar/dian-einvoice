# 5. Consumidores idempotentes

[English](../../adr/0005-idempotent-consumers.md) · **Español**

<!-- Traducción de docs/adr/0005-idempotent-consumers.md con SHA-256 8d4196711f2ec4a6fc478318c38928ad6ed8d84a0584ef8cf5bbc1b7378a2284. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

El outbox entrega cada evento al menos una vez ([registro 4](0004-transactional-outbox.md)). Un mensaje puede llegar dos veces, llegar a dos workers a la vez, llegar tarde o volver de una cola de mensajes fallidos después de que su documento se recuperó. Un consumidor que actúa dos veces envía dos veces un documento a la DIAN, un correo al cliente o un webhook.

## Opciones consideradas

1. Consumidores idempotentes: cada uno revisa, con un bloqueo, que su trabajo todavía esté pendiente.
2. Deduplicación en la cola, para que cada mensaje llegue una sola vez.
3. Una tabla de los mensajes ya atendidos.

## Decisión

La opción 1. Cada paso de la cadena ([`ChainStep.php`](../../../backend/app/Modules/Dian/Pipeline/ChainStep.php)) y de la entrega ([`DeliveryJob.php`](../../../backend/app/Modules/Delivery/Pipeline/DeliveryJob.php)) bloquea el documento y revisa el estado, la ejecución y el intento que nombra su evento. Cuando ya no coinciden, no hace nada. Un envío que pudo haber llegado le pregunta a la DIAN con `GetStatus` antes de enviar de nuevo ([`TransmitDocument.php`](../../../backend/app/Modules/Dian/Pipeline/TransmitDocument.php)). Un evento de webhook es único para su evento del outbox, y una entrega para su suscripción y su evento ([migración](../../../backend/app/Modules/Developers/Database/Migrations/2026_11_18_700003_create_webhooks_tables.php)).

## Consecuencias

Lo que se gana: un mensaje repetido, tardío o devuelto no hace dos veces el trabajo. La deduplicación de una cola no cubre a un worker que hace su trabajo y muere antes de confirmar el mensaje. Una tabla de mensajes atendidos se saltaría un mensaje fallido que se devuelve a la cola a propósito. Lo que cuesta: cada consumidor escribe su propia revisión, y uno nuevo es idempotente solo si también la escribe.

## Confirmación

[`ChainTest`](../../../backend/tests/Integration/Dian/ChainTest.php) muestra que un mensaje tardío no hace nada, y que un envío que pudo haber llegado alcanza el simulador una sola vez. [`RecoveryTest`](../../../backend/tests/Integration/Dian/RecoveryTest.php) recupera una factura con Reintentar ahora y con su mensaje fallido, en cualquier orden, con un solo envío más a la DIAN, un correo y un webhook de cada evento. `make test-backend` las corre. `make cloud-drill` comprueba lo mismo en el emulador.
