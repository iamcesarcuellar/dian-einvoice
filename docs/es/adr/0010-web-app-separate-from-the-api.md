# 10. Una aplicación web separada de la API

[English](../../adr/0010-web-app-separate-from-the-api.md) · **Español**

<!-- Traducción de docs/adr/0010-web-app-separate-from-the-api.md con SHA-256 dcb2bfcd8e88e5a240f4f48d4289426fbd5001e3bd7464259e87433b45f9d4f6. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Las personas usan la aplicación web, y las integraciones la API pública, para emitir, seguir y cobrar los mismos documentos. Si la aplicación web puede hacer algo que la API no puede, las integraciones se quedan atrás.

## Opciones consideradas

1. Una aplicación web aparte que llama a la API pública, como lo hace una integración.
2. Páginas que renderiza el backend, junto a la API.
3. Una aplicación web aparte con una API propia.

## Decisión

La opción 1. La aplicación web ([`frontend/`](../../../frontend)) es una aplicación de Vue 3, que se compila y se despliega por su cuenta. Llama al backend bajo `/api/v1` ([`client.ts`](../../../frontend/src/api/client.ts)), y a `/sanctum/csrf-cookie` por su cookie CSRF. El backend no renderiza ninguna página, salvo la referencia de la API. Los documentos, los contactos, los ítems y los pagos aceptan una sesión o una llave de API en las mismas rutas ([`ApiMiddleware.php`](../../../backend/app/Http/ApiMiddleware.php)). Solo una sesión llega a la cuenta y a las empresas. El equipo, las llaves de API, los webhooks, la configuración de la DIAN, el tablero, la búsqueda y las herramientas de desarrollo también piden una, y ahí una llave recibe 403 ([`RejectApiKeys.php`](../../../backend/app/Modules/Developers/Http/Middleware/RejectApiKeys.php)).

## Consecuencias

Lo que se gana: lo que la aplicación web hace con los documentos, una integración lo hace con una llave, y la referencia de la API lo documenta. Unas páginas renderizadas, o una API propia de la aplicación web, podrían hacer lo que la API pública no puede. Lo que cuesta: dos aplicaciones que compilar y desplegar, y rutas solo para la sesión.

## Confirmación

[`EdgeTest::test_every_route_of_the_application_is_one_the_edge_sends_to_the_api`](../../../backend/tests/Integration/Security/EdgeTest.php) encuentra cada ruta del backend bajo `/api`, `/sanctum` o `/docs` ([`paths.json`](../../../backend/resources/http/paths.json)), salvo un script de desarrollo. [`PublicApiTest::test_only_an_active_key_signs_in`](../../../backend/tests/Integration/Developers/PublicApiTest.php) recibe 403 para una llave en el tablero, la única ruta solo para la sesión que se prueba con una. `make test-backend` corre las dos. `make docs-examples` emite y sigue una factura con una llave. Nada prueba que el backend no renderice ninguna página.
