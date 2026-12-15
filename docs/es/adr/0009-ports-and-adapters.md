# 9. Puertos y adaptadores

[English](../../adr/0009-ports-and-adapters.md) · **Español**

<!-- Traducción de docs/adr/0009-ports-and-adapters.md con SHA-256 96cc9be1917f434b84157d07b61ad128b840210b153070de8cd3dbec0acc6998. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

El backend corre en el stack local, con un disco y Redis, y en la nube emulada, como funciones Lambda con S3, KMS, SNS, SQS y DynamoDB. La DIAN es siempre el simulador local, por SOAP. El código del negocio no puede cambiar de un lugar al otro.

## Opciones consideradas

1. Puertos y adaptadores: una interfaz que define la aplicación para cada dependencia, con un adaptador para cada lugar, elegido por configuración.
2. El SDK de AWS en el código del negocio, y el emulador debajo del stack local.
3. Los drivers propios del framework para cada dependencia.

## Decisión

La opción 1. Cuatro puertos tienen un adaptador local y uno de AWS, que elige [`config/adapters.php`](../../../backend/config/adapters.php): [`DocumentStorage.php`](../../../backend/app/Support/Storage/DocumentStorage.php), un disco privado o S3; [`KeyStore.php`](../../../backend/app/Support/Keys/KeyStore.php), APP_KEY o el cifrado de sobre de KMS; [`OutboxPublisher.php`](../../../backend/app/Support/Outbox/OutboxPublisher.php), la cola de Redis o SNS; [`WindowLimiter.php`](../../../backend/app/Modules/Developers/RateLimits/WindowLimiter.php), Redis o DynamoDB, a través del limitador de peticiones de Laravel. Las funciones toman los de AWS ([`serverless.yml`](../../../infra/functions/serverless.yml)). [`DocumentRenderer.php`](../../../backend/app/Modules/Delivery/Pdf/DocumentRenderer.php) (dompdf), [`DianGateway.php`](../../../backend/app/Modules/Dian/Transmission/DianGateway.php) y [`TaxpayerRegistry.php`](../../../backend/app/Modules/Dian/Simulator/TaxpayerRegistry.php) (el simulador) tienen un solo adaptador cada uno. El correo, la cola, la caché y las sesiones son puertos propios de Laravel.

## Consecuencias

Lo que se gana: un solo código del negocio en los dos lugares, y adaptadores que se pueden probar por separado. La opción 2 ata el stack local al emulador; los puertos de Laravel no cubren KMS, ni SNS, ni la DIAN. Lo que cuesta: una interfaz y su vinculación en el contenedor por cada dependencia, aun con un solo adaptador, y lo propio de un adaptador solo se ve donde corre.

## Confirmación

[`CloudAdaptersTest`](../../../backend/tests/Integration/Operations/CloudAdaptersTest.php) corre los adaptadores de AWS con el SDK respondiendo desde la memoria, y [`AwsServicesTest`](../../../backend/tests/Unit/Support/AwsServicesTest.php) revisa que [`services.json`](../../../backend/resources/aws/services.json) liste exactamente los servicios de AWS que ellos llaman. `make test-backend` corre las dos; sus demás pruebas usan los adaptadores locales. `make cloud-check` corre los adaptadores de AWS en el emulador. Ninguna prueba mantiene el código del negocio lejos del SDK de AWS.
