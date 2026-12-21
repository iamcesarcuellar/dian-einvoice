# 12. Reintentos con esperas crecientes

[English](../../adr/0012-retries-with-growing-waits.md) · **Español**

<!-- Traducción de docs/adr/0012-retries-with-growing-waits.md con SHA-256 84494d8c6ee40b85e211b1ab1560423d4aa54c15dc09a538c5c721cf18d21381. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

La cadena llama a la DIAN, la entrega a un servidor de correo y los webhooks a sus endpoints. La mayoría de las fallas pasan en minutos; una petición rechazada falla igual cada vez. Los documentos que reintentan juntos cargan un servicio que se está recuperando.

## Opciones consideradas

1. Esperas crecientes con una parte al azar.
2. Esperas fijas.
3. Ningún reintento automático: una persona reintenta.

## Decisión

La opción 1. Los reintentos esperan, por defecto, 2, 5, 15, 45 y luego 120 segundos: seis intentos ([`dian.php`](../../../backend/config/dian.php)), cada espera con hasta un 20 % más ([`ElectronicDocumentPipeline.php`](../../../backend/app/Modules/Dian/Pipeline/ElectronicDocumentPipeline.php)). Una transmisión reintenta un tiempo de espera agotado, una respuesta perdida o ilegible, una conexión rechazada o un 5xx, y falla de inmediato con un 4xx ([`TransmissionOutcome.php`](../../../backend/app/Modules/Dian/Transmission/TransmissionOutcome.php)). Un correo falla de inmediato con un 5xx de SMTP o una dirección no válida. La API aplica la misma revisión de una dirección de correo que hace la entrega ([`DeliverableEmail.php`](../../../backend/app/Rules/DeliverableEmail.php)) a la dirección de un contacto, a la de una empresa y a la que recibe Enviar de nuevo, así que rechaza con un 422 una dirección a la que la entrega no enviaría. Un cliente cuya dirección no es válida y se guardó antes de esa revisión no recibe ningún correo, igual que un cliente sin correo. Un webhook reintenta toda falla, incluido un 4xx. Luego el documento, el correo o el webhook quedan fallidos. En la nube, un paso de la cadena o de la entrega que se rinde copia su mensaje a una cola de mensajes fallidos, cuya alarma se dispara.

## Consecuencias

Lo que se gana: una caída corta cuesta segundos, no un documento fallido, y las fallas conjuntas se reintentan por separado. Las esperas fijas cargan un servicio que falla o demoran una recuperación, y sin reintentos las personas rehacen el trabajo del código. Lo que cuesta: un documento cuyo servicio sigue caído falla después de 187 a 224 segundos de espera, y un endpoint que siempre rechaza recibe seis intentos.

## Confirmación

[`ChainTest::test_transient_failures_are_retried_until_failed_and_retry_now_finishes_the_chain`](../../../backend/tests/Integration/Dian/ChainTest.php) hace fallar un documento después de seis intentos contra un simulador que devuelve 500. [`ChainTest::test_each_wait_is_the_configured_one_plus_at_most_its_random_share`](../../../backend/tests/Integration/Dian/ChainTest.php) saca 1.000 esperas después de cada intento. La más corta es la espera configurada, y la más larga es esa espera más un 20 %, redondeada al segundo. Las esperas de la cadena contra un simulador que devuelve 500 quedan dentro de esos límites. [`ChainTest::test_a_4xx_from_the_dian_fails_at_once_without_a_retry`](../../../backend/tests/Integration/Dian/ChainTest.php) hace fallar un documento después de un solo intento que recibió un 404. [`DeliveryTest::test_a_temporary_smtp_failure_is_retried_and_a_permanent_reply_is_not`](../../../backend/tests/Integration/Delivery/DeliveryTest.php) y [`WebhooksTest::test_a_delivery_is_signed_and_retried_after_server_errors`](../../../backend/tests/Integration/Developers/WebhooksTest.php) cubren el correo y los webhooks. [`DeliveryTest::test_an_address_stored_before_the_api_checked_it_gets_no_email_and_fails_at_once_when_sent_again`](../../../backend/tests/Integration/Delivery/DeliveryTest.php) no encuentra ningún correo para un cliente cuya dirección no es válida y se guardó antes de la revisión. La API rechaza esa dirección para Enviar de nuevo. Si esa dirección ya está guardada como destinatario, el correo a ella falla después de un solo intento. [`DeliverableEmailTest`](../../../backend/tests/Integration/Delivery/DeliverableEmailTest.php) manda las mismas direcciones a la API y a la entrega, y las dos coinciden en cada una. [`WebhooksTest::test_a_4xx_from_an_endpoint_is_retried_like_any_other_failure`](../../../backend/tests/Integration/Developers/WebhooksTest.php) le da a un webhook seis intentos contra un endpoint que devuelve 404. `make test-backend` las corre. `make cloud-drill` mantiene caída la DIAN hasta que se dispara la alarma de los mensajes fallidos. Ninguna prueba revisa las esperas de los webhooks, que [`WebhookRetryPolicy.php`](../../../backend/app/Modules/Developers/Webhooks/WebhookRetryPolicy.php) calcula por su cuenta.
