# Registros de decisión

[English](../../adr/README.md) · **Español**

<!-- Traducción de docs/adr/README.md con SHA-256 7b4af91a8d262030faf2031c97ffc411b98cd50ccd583e04758cf1574fc4d110. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Por qué el código es como es, una decisión de diseño a la vez. Cada registro dice cuál era el problema, qué opciones competían, cuál tomó el código y cómo, qué se gana y qué cuesta, y qué pruebas y objetivos de make lo confirman. [architecture.md](../architecture.md#decisiones-de-diseño) resume once de las decisiones y enlaza sus registros desde sus párrafos. Los otros cuatro registros se enlazan desde donde se cuentan sus decisiones: [la guía de la API](../api-guide.md) y [el ciclo de vida de un documento](../architecture.md#el-ciclo-de-vida-de-un-documento).

Hay quince registros. Se escribieron después de la versión 1.1.1, a partir del código tal como está, así que cada uno dice desde qué versión está su decisión en el código.

Una decisión que cambia recibe un registro nuevo. El registro anterior se queda, y solo cambia su estado, a "reemplazada por" el nuevo.

`make docs-check` revisa la forma de los registros, en inglés y en español: el número en el nombre del archivo y en el título, el estado y la fecha, las cinco secciones en orden (Contexto, Opciones consideradas, Decisión, Consecuencias y Confirmación), una numeración sin saltos, y este índice, que nombra cada registro una vez y en orden.

1. [Un monolito modular](0001-modular-monolith.md): una aplicación, una base de datos y nueve módulos, con una sola transacción para un cambio que los cruza.
2. [Un solo esquema para todas las empresas](0002-one-schema-for-every-company.md): `company_id` en cada tabla del negocio, y un scope global que falla en modo cerrado.
3. [Números consecutivos sin saltos](0003-consecutive-numbers-without-gaps.md): un número solo al emitir, con el bloqueo de la fila de su rango.
4. [Un outbox transaccional](0004-transactional-outbox.md): cada evento registrado en la transacción de su cambio y publicado después del commit.
5. [Consumidores idempotentes](0005-idempotent-consumers.md): cada paso revisa con un bloqueo que su trabajo siga pendiente, así que un mensaje repetido no hace nada.
6. [Idempotencia en la API](0006-api-idempotency.md): una `Idempotency-Key` en el `POST` de una ruta de empresa, cuya respuesta se confirma con su efecto.
7. [Dinero sin punto flotante](0007-money-without-floating-point.md): cadenas decimales y `BigDecimal`, y el redondeo de la mitad al par en una sola clase.
8. [Copias congeladas](0008-frozen-copies.md): un documento emitido lee las copias de los datos con que se emitió.
9. [Puertos y adaptadores](0009-ports-and-adapters.md): cuatro puertos con un adaptador local y uno de AWS cada uno, así que el código del negocio es el mismo en el stack local y en la nube.
10. [Una aplicación web separada de la API](0010-web-app-separate-from-the-api.md): una aplicación de Vue que se compila aparte y llama al backend bajo `/api/v1`; el backend no renderiza ninguna página, salvo la referencia de la API.
11. [Sesiones y llaves de API](0011-sessions-and-api-keys.md): una cookie de sesión con un token CSRF para la aplicación web, y una llave de una sola empresa, guardada como hash, para las integraciones.
12. [Reintentos con esperas crecientes](0012-retries-with-growing-waits.md): hasta seis intentos, con esperas crecientes más una parte al azar.
13. [Standard Webhooks](0013-standard-webhooks.md): cada webhook firmado según el estándar, y solo destinos públicos fuera del desarrollo local.
14. [Un solo formato para los errores](0014-one-format-for-errors.md): todo error es `application/problem+json`, con los ids que llevan a sus líneas de registro.
15. [Dos idiomas, con revisiones](0015-two-languages-checked.md): inglés y español de Colombia en el producto y en los documentos, con revisiones que mantienen cada traducción fiel a su original.
