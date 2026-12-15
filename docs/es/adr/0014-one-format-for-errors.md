# 14. Un solo formato para los errores

[English](../../adr/0014-one-format-for-errors.md) · **Español**

<!-- Traducción de docs/adr/0014-one-format-for-errors.md con SHA-256 9d9a09b0fde5ec5dbc920e92d6932798b8bc3216679bd082a783e61e804fb445. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

La aplicación web y las integraciones leen los mismos errores. Un cliente necesita el estado, un mensaje para las personas y, si los datos no son válidos, el campo que falla. Soporte necesita las líneas de registro de la petición, y ningún error puede revelar rutas ni secretos.

## Opciones consideradas

1. Problemas (RFC 9457) para todo error.
2. Los errores por defecto del framework.
3. Un formato de errores propio del proyecto.

## Decisión

La opción 1. Toda excepción, también fuera de `/api/v1`, se vuelve `application/problem+json` ([`app.php`](../../../backend/bootstrap/app.php), [`ProblemDetails.php`](../../../backend/app/Http/ProblemDetails.php)): `type` (siempre `about:blank`), `title`, `status`, `detail`, `instance`, `request_id` y `correlation_id`. Un error de validación agrega `errors`, por campo. El título y el detalle llegan en el idioma de la petición. Los errores que se devuelven sin una excepción usan el mismo constructor. Con `APP_DEBUG` apagado, un 500 solo dice que algo salió mal; con él encendido, `debug` agrega la clase, el archivo y la línea de la excepción. La aplicación web lee todos los errores de la misma forma ([`client.ts`](../../../frontend/src/api/client.ts)).

## Consecuencias

Lo que se gana: un solo analizador para todo error, un tipo de medio estándar, los errores de cada campo junto a su campo y dos ids que llevan a las líneas de registro. El framework devuelve HTML salvo que la petición pida JSON, y da otra forma a los errores de validación. Un formato propio necesita clientes escritos para él. Lo que cuesta: con `type` siempre en `about:blank`, un cliente distingue dos errores con el mismo estado solo por `errors` o por `detail`, cuyo texto cambia con el idioma.

## Confirmación

[`ErrorsAndHeadersTest::test_errors_are_problems_without_internal_details`](../../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) recibe un problema para un 404 fuera de `/api/v1`, un 405, un 419 y un 500, sin rutas ni secretos. [`LanguageTest::test_a_validation_error_comes_in_spanish_when_asked_and_in_english_otherwise`](../../../backend/tests/Integration/Security/LanguageTest.php) lee los errores de los campos en los dos idiomas. [`ObservabilityTest`](../../../backend/tests/Integration/Operations/ObservabilityTest.php) revisa que la referencia de la API documente `correlation_id` en cada problema. `make test-backend` las corre. Ninguna prueba espera un error sin pedir JSON, ni revisa qué trae `debug`.
