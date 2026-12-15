# 11. Sesiones y llaves de API

[English](../../adr/0011-sessions-and-api-keys.md) · **Español**

<!-- Traducción de docs/adr/0011-sessions-and-api-keys.md con SHA-256 feefe4ce3d9823f0618ac580b2a560ed0c166a3496726129e5d4b0f28766967d. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Las personas en un navegador y las integraciones en servidores llaman a las mismas rutas. Una persona puede pertenecer a varias empresas; una integración trabaja para una sola. Cada credencial tiene que dejar de funcionar en cuanto se revoca, y no puede filtrarse por el navegador ni por la base de datos.

## Opciones consideradas

1. Una sesión con un token CSRF para la aplicación web, y llaves de API de una empresa para las integraciones.
2. JWT, guardados por el navegador y por las integraciones por igual.

## Decisión

La opción 1. La aplicación web usa una sesión de Sanctum: una cookie HttpOnly y `SameSite=Lax` ([`session.php`](../../../backend/config/session.php)) y un token CSRF en cada escritura, solo desde sus propios orígenes. Sanctum no lee ningún token bearer ([`DevelopersServiceProvider.php`](../../../backend/app/Modules/Developers/DevelopersServiceProvider.php)). Una integración envía una llave de una empresa, `dei_…`, como token bearer ([`ApiKeys.php`](../../../backend/app/Modules/Developers/Auth/ApiKeys.php)). La llave se muestra una sola vez; la base de datos guarda su SHA-256, que se compara en tiempo constante. Cada llave es `read_only` o `read_write`, con un vencimiento y un límite de peticiones propios, si se quiere.

## Consecuencias

Lo que se gana: cerrar sesión o cambiar la contraseña termina una sesión al instante, y una llave revocada falla en su siguiente petición. Una llave no necesita `X-Company-Id`, y su prefijo facilita detectar las filtraciones. Un JWT sirve hasta que vence, salvo que el servidor lleve una lista de los revocados, y cualquier script de la página puede leer el almacenamiento del navegador. Lo que cuesta: dos credenciales en las mismas rutas, un almacén de sesiones y un solo origen para la aplicación web y la API. Una llave perdida solo se puede reemplazar.

## Confirmación

[`AccountsTest`](../../../backend/tests/Integration/Identity/AccountsTest.php): `test_sign_in_regenerates_the_session_sign_out_invalidates_it_and_the_cookie_is_http_only` y `test_changing_the_password_ends_the_other_sessions`. [`PublicApiTest`](../../../backend/tests/Integration/Developers/PublicApiTest.php): `test_only_an_active_key_signs_in`, `test_a_read_only_key_reads_and_cannot_write` y `test_above_its_limit_a_key_gets_429_with_retry_after`. `make test-backend` las corre. `make cloud-check` usa una sesión a través del borde. Ninguna prueba lee una llave guardada para revisar que solo quede su hash.
