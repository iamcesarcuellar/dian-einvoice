# 2. Un solo esquema para todas las empresas

[English](../../adr/0002-one-schema-for-every-company.md) · **Español**

<!-- Traducción de docs/adr/0002-one-schema-for-every-company.md con SHA-256 92777cb9a8cb02a93bf9c9f5a40ddcbe5de10daff0ebded5b0da67b8c18a5153. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Las facturas, los clientes y las llaves de todas las empresas viven en la misma plataforma. Ninguna empresa puede leer ni cambiar lo de otra, en ninguna ruta, y una consulta que olvida su empresa no puede devolver las filas de todas.

## Opciones consideradas

1. Un solo esquema: `company_id` en cada tabla del negocio, que un scope global añade a cada consulta.
2. Un solo esquema, con cada consulta filtrando a mano por empresa.
3. Una base de datos por empresa.

## Decisión

La opción 1. Cada tabla del negocio lleva `company_id`. Los modelos de una empresa usan [`BelongsToCompany.php`](../../../backend/app/Modules/Identity/Tenancy/BelongsToCompany.php), cuyo [`CompanyScope.php`](../../../backend/app/Modules/Identity/Tenancy/CompanyScope.php) añade la empresa actual a cada consulta y falla en modo cerrado: sin una empresa actual, la consulta lanza una excepción. [`ResolveCurrentCompany.php`](../../../backend/app/Modules/Identity/Http/Middleware/ResolveCurrentCompany.php) fija esa empresa a partir de la llave de API, o de `X-Company-Id` y la membresía del usuario, antes de que la ruta cargue sus modelos. [Decisiones de diseño](../architecture.md#decisiones-de-diseño) da el detalle.

## Consecuencias

Lo que se gana: una sola base de datos y las mismas migraciones para todas las empresas, y una ruta nueva aislada desde el principio. Un filtro escrito a mano deja ver los datos de otra empresa el día que alguien lo olvida, y una base de datos por empresa multiplica las migraciones, las conexiones y el costo. Lo que cuesta: cada consulta depende del scope. 27 lugares lo desactivan a propósito con `withoutGlobalScope`, en los barridos, los comandos de estado y de revisión, las llaves de API y las invitaciones, que trabajan con varias empresas o antes de saber cuál es.

## Confirmación

[`TenantIsolationTest::test_every_record_of_another_company_answers_404`](../../../backend/tests/Integration/Identity/TenantIsolationTest.php) recorre cada ruta de la API que nombra un registro. El registro de otra empresa responde 404 a una lectura o a un borrado, y un cambio responde como lo hace para un registro que no existe. [`test_another_company_cannot_be_acted_on_by_header_or_by_api_key`](../../../backend/tests/Integration/Identity/TenantIsolationTest.php) recibe 403 para el `X-Company-Id` de otra empresa, con una sesión y con una llave de API. `make test-backend` corre las dos.
