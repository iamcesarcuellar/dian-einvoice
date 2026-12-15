# 13. Standard Webhooks

[English](../../adr/0013-standard-webhooks.md) · **Español**

<!-- Traducción de docs/adr/0013-standard-webhooks.md con SHA-256 379257b3b8f902432fd7342ab75a2f0c32107e19e0807060f2df8c693ad90a1c. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Las integraciones necesitan saber cuándo se emite, se acepta o se paga un documento. Un receptor debe distinguir un evento real de uno falsificado, y uno repetido de uno nuevo. Una empresa elige el endpoint, y la plataforma lo llama desde dentro de su propia red.

## Opciones consideradas

1. Standard Webhooks, con revisiones de cada destino.
2. Una firma propia del proyecto.
3. Sin webhooks: las integraciones consultan la API una y otra vez.

## Decisión

La opción 1. Cada intento envía por POST el JSON del evento con `webhook-id`, `webhook-timestamp` y `webhook-signature`: `v1,` y el base64 del HMAC-SHA256 de `{id}.{timestamp}.{body}` con el secreto `whsec_` de la suscripción ([`WebhookSignature.php`](../../../backend/app/Modules/Developers/Webhooks/WebhookSignature.php)). Espera la respuesta un máximo de 5 segundos, no sigue redirecciones y solo tiene éxito con un 2xx, en hasta seis intentos ([registro 12](0012-retries-with-growing-waits.md)). [`WebhookSender.php`](../../../backend/app/Modules/Developers/Webhooks/WebhookSender.php) rechaza un host que resuelve a una dirección privada, de loopback, de enlace local, compartida, reservada o de multidifusión ([`PrivateTargets.php`](../../../backend/app/Modules/Developers/Webhooks/PrivateTargets.php)), y se conecta a la dirección que revisó. En la etapa de producción, solo `https` en el puerto 443. El desarrollo local permite las privadas, para el receptor del simulador.

## Consecuencias

Lo que se gana: un receptor puede revisar cada webhook según el estándar, descartar los repetidos por su `webhook-id` y rechazar las marcas de tiempo viejas; ninguna empresa puede apuntar uno a la red interna ni a los metadatos de la nube. Un formato propio necesita receptores escritos para él, y quien consulta una y otra vez se entera tarde de los cambios. Lo que cuesta: la entrega es al menos una vez y sin orden, así que los receptores descartan duplicados; un endpoint lento ocupa un worker 5 segundos por intento.

## Confirmación

[`WebhookSignatureTest::test_the_reference_example`](../../../backend/tests/Unit/Developers/WebhookSignatureTest.php) firma el ejemplo del estándar. En [`PrivateTargetsTest`](../../../backend/tests/Unit/Developers/PrivateTargetsTest.php) y [`WebhookTargetsTest`](../../../backend/tests/Integration/Developers/WebhookTargetsTest.php), los destinos privados se rechazan al guardarlos y antes de cada intento, también los otros puertos cuando se exige `https`, y no se sigue ninguna redirección. `make test-backend` las corre. `make docs-examples` verifica un webhook de la demo en Node.js y en PHP. Ninguna prueba cambia una respuesta de DNS entre la revisión y la llamada.
