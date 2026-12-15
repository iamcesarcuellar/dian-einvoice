# 14. Un solo formato para los errores

[English](../../adr/0014-one-format-for-errors.md) · **Español**

<!-- Traducción de docs/adr/0014-one-format-for-errors.md con SHA-256 e16ef5d6f46a02016ba2a3b824d7c78069b1a87d5065db07980378db66f294bb. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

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

[`ErrorsAndHeadersTest::test_errors_are_problems_without_internal_details`](../../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) recibe un problema para un 404 fuera de `/api/v1`, un 405, un 419 y un 500, sin rutas ni secretos. [`ErrorsAndHeadersTest::test_a_request_that_does_not_ask_for_json_gets_a_problem_too`](../../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) recibe un problema para un 401, un 404, un 405, un 422 y un 500 de peticiones que piden HTML. [`ErrorsAndHeadersTest::test_debug_names_the_exception_only_while_app_debug_is_on`](../../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) encuentra la clase, el archivo y la línea de la excepción en `debug` con `APP_DEBUG` encendido. Con él apagado, el 500 no trae ninguno de los tres. [`LanguageTest::test_a_validation_error_comes_in_spanish_when_asked_and_in_english_otherwise`](../../../backend/tests/Integration/Security/LanguageTest.php) lee los errores de los campos en los dos idiomas. [`ObservabilityTest`](../../../backend/tests/Integration/Operations/ObservabilityTest.php) revisa que la referencia de la API documente `correlation_id` en cada problema. `make test-backend` las corre. Ninguna prueba revisa cómo lee un error la aplicación web.
