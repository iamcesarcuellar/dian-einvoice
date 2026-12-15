# Registros de decisión

[English](../../adr/README.md) · **Español**

<!-- Traducción de docs/adr/README.md con SHA-256 d12d771666e037c7c608663b86494631d85f9ccd5b4300f6a3e444ec8614a24c. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Por qué el código es como es, una decisión de diseño a la vez. Cada registro dice cuál era el problema, qué opciones competían, cuál tomó el código y cómo, qué se gana y qué cuesta, y qué pruebas y objetivos de make lo confirman. [architecture.md](../architecture.md#decisiones-de-diseño) resume las decisiones de diseño, un párrafo por cada una, y enlaza cada registro desde el párrafo de su decisión.

Hay ocho registros. Se escribieron después de la versión 1.1.1, a partir del código tal como está, así que cada uno dice desde qué versión está su decisión en el código.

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
