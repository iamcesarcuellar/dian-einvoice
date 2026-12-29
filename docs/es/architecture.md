# Arquitectura

[English](../architecture.md) · **Español**

<!-- Traducción de docs/architecture.md con SHA-256 743add07d46b4f44df313164c2ba905c803e15317015223330ab0fb1630ba39b. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Cómo está construida la aplicación: qué hace y con quién habla, sus módulos, su modelo de datos, el ciclo de vida de un documento, las decisiones de diseño que hay detrás y las garantías que las pruebas sostienen. La arquitectura de AWS sobre la que corre en la nube está en [infrastructure.md](infrastructure.md); aquí, las rutas son relativas a `backend/`, salvo las que empiezan en la raíz del repositorio.

## Contexto

dian-einvoice emite las facturas electrónicas de una empresa y sus notas crédito y débito. Arma el XML UBL 2.1 de cada documento, calcula su CUFE o CUDE, lo firma, lo envía a la DIAN, registra la respuesta y entrega el documento al cliente. También registra los pagos de cada factura y avisa a otros sistemas de cada cambio con webhooks firmados.

```mermaid
flowchart LR
  users["Usuarios de la empresa<br/>propietario, administrador, miembro, lector"] -->|"aplicación web, sesión"| system
  integrations["Clientes de la API<br/>contabilidad, punto de venta, comercio electrónico"] -->|"HTTP /api/v1, llaves de API"| system
  system["dian-einvoice<br/>aplicación web y API"] -->|"SOAP: SendBillSync, GetStatus"| dian["DIAN<br/>aquí, el simulador local"]
  system -->|"correo: PDF y AttachedDocument"| customers["El cliente de la factura"]
  system -->|"webhooks firmados"| receivers["Los endpoints de webhooks<br/>de las integraciones"]
```

- **Los usuarios de la empresa** trabajan en la aplicación web, con una sesión iniciada. Un usuario puede pertenecer a varias empresas, con un rol en cada una: propietario, administrador, miembro o lector (`app/Modules/Identity/Enums`).
- **Los clientes de la API** son el software propio de una empresa, o el software que la atiende, con una llave de API de esa empresa. Usan la misma API que la aplicación web.
- **La DIAN** recibe cada documento por SOAP. En este repositorio, siempre es el simulador local de `simulator/` ([dian-conformance.md](dian-conformance.md)).
- **El cliente** recibe un correo con el PDF y, en un zip, el AttachedDocument que pide el anexo.
- **Los endpoints de webhooks** reciben los eventos que nombran sus suscripciones, firmados según Standard Webhooks ([api-guide.md](api-guide.md#webhooks)).

## Módulos

El backend es una sola aplicación de Laravel, dividida en módulos bajo `app/Modules`. Cada módulo es dueño de sus tablas, sus modelos, sus rutas y su proveedor de servicios; `routes/api.php` monta las rutas de todos los módulos bajo `/api/v1`. Las piezas transversales viven en `app/Support`: el outbox, los puertos del almacenamiento y de las llaves, la observabilidad, la conservación de los datos, el conector de la base de datos y los adaptadores de AWS.

| Módulo | Responsabilidad |
| --- | --- |
| Reference | Las listas de códigos de la DIAN, como enums, y los departamentos y municipios del DANE. No depende de ningún otro módulo. |
| Identity | Los usuarios, el inicio de sesión, las empresas, las membresías y los roles, las invitaciones, el restablecimiento de contraseñas y las piezas básicas del modelo multiempresa (`app/Modules/Identity/Tenancy`). |
| Catalog | Los contactos, los ítems, los impuestos y las retenciones de cada empresa. |
| Billing | Los rangos de numeración, las facturas, las notas crédito y débito, la calculadora y la parte de los pagos que toca a las facturas. |
| Dian | La configuración de la DIAN, los certificados de firma, el CUFE y el CUDE, el XML UBL 2.1, la firma XAdES-EPES y la cadena hasta la respuesta de la DIAN. |
| Delivery | Lo que viene cuando la DIAN acepta un documento: el AttachedDocument, el PDF y el correo. |
| Payments | Los pagos, su aplicación a las facturas y la cartera. |
| Developers | Las llaves de API, los límites de peticiones por llave, las llaves de idempotencia y los webhooks. |
| Workspace | Un modelo de lectura: el tablero y la búsqueda global. Nunca escribe. |

Cuántas líneas `use App\Modules\…` tiene cada módulo (fila) por cada uno de los otros (columna):

| De \ a | Billing | Catalog | Delivery | Developers | Dian | Identity | Payments | Reference |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Billing | – | 17 | 6 | 1 | 18 | 32 | 16 | 24 |
| Catalog | | – | | | | 14 | | 26 |
| Delivery | 52 | | – | | 15 | 12 | | 12 |
| Developers | 7 | | 1 | – | 1 | 28 | 3 | |
| Dian | 64 | 1 | 3 | | – | 27 | | 6 |
| Identity | | | 1 | 4 | | – | | 10 |
| Payments | 9 | 3 | 1 | 1 | | 12 | – | 3 |
| Workspace | 13 | 3 | 2 | | 2 | 2 | 6 | |

Los módulos se comunican de cinco maneras:

- **Llamadas directas y modelos compartidos**, la mayoría de las dependencias de la tabla. Dian y Delivery, por ejemplo, trabajan sobre el `Document` de Billing.
- **Un solo evento dentro del proceso.** `Identity\Events\CompanyCreated` se dispara dentro de la transacción que crea una empresa; Catalog le da a la empresa sus impuestos, sus retenciones y el contacto consumidor final, y Billing, la numeración de sus recibos de caja.
- **Eventos del outbox** para todo lo asíncrono. El proceso que escribe registra un evento en la misma transacción que su cambio (`app/Support/Outbox/Outbox.php`, `Outbox::record`), y las suscripciones de los proveedores de servicios de Dian, Delivery y Developers convierten cada evento en un trabajo de la cadena o de los webhooks (`OutboxSubscribers::subscribe`).
- **Puertos.** Un pago llega a los documentos de Billing solo a través de `app/Modules/Payments/Ports/InvoiceLedger.php`, y obtiene el número de su recibo de caja a través de `ReceiptNumbering.php`. Billing implementa los dos. A través de un tercero, `RecordedReceipts.php`, que implementa Payments, Billing pregunta qué números ya llevan los recibos, y si una numeración tiene pagos. Las tablas de los dos módulos no comparten ninguna llave foránea. Las demás importaciones de Billing que hace Payments son la zona horaria de `NumberTemplate`, en la petición que registra un pago, y el comando `payments:check`, que emite las facturas que paga.
- **Trabajos en cola** para los correos de Identity (las invitaciones y el restablecimiento de contraseñas).

**Las fronteras son una convención, y nada las revisa.** Ninguna herramienta las hace cumplir: no hay deptrac ni una prueba de arquitectura, y PHPStan corre en el nivel 10 sin reglas propias. Varios pares de módulos se importan entre sí, como Billing y Dian, o Billing y Delivery. Payments es la única frontera que se mantiene limpia a propósito ([limitations.md](limitations.md#pagos-y-reglas-de-negocio)).

## Modelo de datos

37 tablas, con ULID como llaves. Cada tabla del negocio lleva `company_id`. Las excepciones son `users` (un usuario pertenece a empresas a través de `memberships`), `companies` (las empresas mismas), `departments` y `municipalities` del DANE, `password_reset_tokens` y `failed_jobs`.

```mermaid
erDiagram
  companies ||--o{ memberships : "tiene"
  users ||--o{ memberships : "posee"
  companies ||--o{ contacts : "tiene"
  companies ||--o{ items : "tiene"
  taxes |o--o{ items : "grava"
  companies ||--o{ number_templates : "tiene"
  number_templates ||--o{ documents : "numera"
  contacts ||--o{ documents : "se le factura en"
  documents |o--o{ documents : "una nota referencia"
  documents ||--o{ document_lines : "tiene"
  documents ||--o{ document_taxes : "tiene"
  documents ||--o{ document_events : "línea de tiempo"
  documents ||--o{ document_files : "archivos"
  documents ||--o{ dian_transmissions : "llamadas"
  contacts ||--o{ payments : "paga"
  payments ||--o{ payment_allocations : "aplica"
  documents ||--o{ document_payments : "recibe"
  companies ||--o{ api_keys : "tiene"
  companies ||--o{ idempotency_keys : "tiene"
  companies ||--o{ webhook_subscriptions : "tiene"
  webhook_subscriptions ||--o{ webhook_deliveries : "recibe"
  webhook_events ||--o{ webhook_deliveries : "se envía como"
  companies ||--o{ outbox_events : "registra"
  municipalities |o--o{ contacts : "ubica"

  documents {
    ulid id PK
    ulid company_id FK
    string type "invoice, credit_note o debit_note"
    string status "draft o issued"
    string full_number "prefijo y número, único por empresa y tipo"
    string cufe "CUFE o CUDE"
    json company_snapshot "se congela al emitir"
    json customer_snapshot "se congela al emitir"
    json numbering_snapshot "se congela al emitir"
    string electronic_status
    string delivery_status
    decimal payable_amount
  }
  document_lines {
    ulid id PK
    ulid document_id FK
    string code "se copia del ítem"
    decimal quantity
    decimal unit_price
    decimal tax_rate "se copia del impuesto"
  }
  number_templates {
    ulid id PK
    ulid company_id FK
    string prefix
    bigint next_number "se bloquea al emitir"
    string resolution_number
  }
  payments {
    ulid id PK
    ulid company_id FK
    string full_number "prefijo y número, único por empresa"
    decimal amount
    string status "recorded o voided"
  }
  outbox_events {
    ulid id PK
    ulid company_id FK
    string type
    json payload
    string correlation_id
    datetime published_at
  }
```

El diagrama deja por fuera las tablas de configuración y de llaves (`dian_settings`, `signing_certificates`, `key_store_entries`, `kms_key_store_entries`), las de las retenciones (`withholdings`, `document_withholdings`), la de la entrega (`delivery_attempts`), la del equipo (`team_invitations`), las de los intentos de los webhooks y los eventos de los pagos (`webhook_attempts`, `payment_events`), `dian_file_counters`, la tabla `departments` del DANE y las del framework, `password_reset_tokens` y `failed_jobs`. Tres de sus decisiones no son obvias:

- **Copias congeladas.** Un documento emitido conserva los datos con los que se emitió. `IssueDocument` escribe los datos de la empresa, del cliente y de la numeración en `company_snapshot`, `customer_snapshot` y `numbering_snapshot` (`app/Modules/Billing/Services/DocumentSnapshots.php`). Cada línea conserva el código, la descripción y la unidad de su ítem, y el código, el nombre y la tarifa de su impuesto, tal como estaban cuando se guardó el borrador. El XML, el PDF y la API solo leen estas copias, así que un cambio posterior en un contacto, un ítem o un impuesto nunca reescribe una factura emitida. Una nota conserva el cliente y las tarifas de su factura, y su referencia a la factura en `related_snapshot`.
- **Dinero.** Los valores son `decimal(18,2)`, las cantidades y los precios unitarios `decimal(18,6)`, y las tarifas `decimal(7,4)`. Viajan por la API como cadenas decimales, nunca como números de punto flotante (`app/Rules/DecimalString.php`), y el backend calcula con `Brick\Math\BigDecimal`, salvo el tablero, que suma columnas decimales en SQL.
- **Muchas empresas en un solo esquema.** La unicidad es por empresa: el número de un documento es único por empresa, tipo y prefijo (`documents_number_unique`), su número completo, que es el prefijo y el número juntos, por empresa y tipo (`documents_full_number_unique`), el número completo de un recibo de caja por empresa (`payments_full_number_unique`), un contacto por empresa e identificación, y una llave de idempotencia por empresa y llave. Payments y Billing no comparten ninguna llave foránea (`payment_allocations.document_id`, `document_payments.payment_id`, `payments.number_template_id`), así que los dos módulos podrían separarse en dos bases de datos.

Los datos operativos no duran para siempre: los eventos del outbox ya publicados se depuran a los 7 días, las entregas de webhooks terminadas a los 30, y las llamadas a la DIAN de los documentos aceptados a los 180 (`config/retention.php`). Los documentos, sus archivos, sus líneas de tiempo y los pagos nunca se depuran.

## El ciclo de vida de un documento

Un documento es un borrador hasta que se emite. La emisión le da su número, su CUFE o CUDE y sus copias congeladas, en una sola transacción, y registra `invoice.issued` (o `credit_note.issued`, `debit_note.issued`) en el outbox. De ahí en adelante, tres estados avanzan cada uno por su lado: el estado electrónico (la cadena hacia la DIAN), el estado de la entrega (el cliente) y, en las facturas, el estado del pago.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> pending: emitido
  pending --> generated: XML UBL 2.1
  generated --> signed: XAdES-EPES
  signed --> sending: SendBillSync
  sending --> sending: una falla pasajera, se reintenta
  sending --> accepted: estado 00
  sending --> rejected: una regla del anexo
  pending --> failed
  generated --> failed
  signed --> failed
  sending --> failed: se agotaron los intentos
  failed --> pending: Reintentar ahora
  failed --> generated: Reintentar ahora
  failed --> signed: Reintentar ahora
  rejected --> pending: Reenviar, con el CUFE calculado otra vez
  accepted --> [*]
```

`app/Modules/Billing/Enums/ElectronicStatus.php` define estas transiciones, y `tests/Unit/Billing/ElectronicStatusTest.php` las prueba. Cada paso es un trabajo que bloquea el documento, revisa que esté en el estado que el paso espera, hace lo suyo y registra el siguiente evento en la misma transacción. En una nota, el paso de la respuesta bloquea primero la factura que corrige, porque una aceptación cambia su saldo. Estos son los pasos:

| Paso | Trabajo | Lo inicia | Registra | Cuando falla |
| --- | --- | --- | --- | --- |
| XML | `app/Modules/Dian/Pipeline/GenerateXml.php` | `invoice.issued` | `electronic_document.sign_due` | `failed` en este paso, con `xml_failed` en la línea de tiempo; no se envía nada |
| Firma | `app/Modules/Dian/Pipeline/SignXml.php` | `sign_due` | `transmit_due` | `failed`; un certificado que no es válido en ese instante detiene la cadena aquí |
| Transmisión | `app/Modules/Dian/Pipeline/TransmitDocument.php` | `transmit_due` | `response_received`, o un `transmit_due` aplazado para el siguiente intento | Se reintenta ante un tiempo de espera agotado, la falta de respuesta, una conexión rechazada, un 5xx o una respuesta ilegible; falla de inmediato ante un 4xx; `failed` después de sus intentos |
| Respuesta | `app/Modules/Dian/Pipeline/RecordDianResponse.php` | `response_received` | `accepted` y `delivery.attached_document_due`, o `rejected` | Un rechazo es definitivo hasta Reenviar |
| AttachedDocument | `app/Modules/Delivery/Pipeline/BuildAttachedDocument.php` | `attached_document_due` | `delivery.pdf_due` | La entrega queda en `failed`, con el paso |
| PDF | `app/Modules/Delivery/Pipeline/GeneratePdf.php` | `pdf_due` | `delivery.email_due` | La entrega queda en `failed` |
| Correo | `app/Modules/Delivery/Pipeline/SendDeliveryEmail.php` | `email_due` | `delivery.delivered` | Se reintenta ante un error pasajero; falla de inmediato ante un 5xx de SMTP o una dirección inválida |

Los webhooks van por aparte: `invoice.issued`, la aceptación o el rechazo y la entrega se vuelven cada uno un evento de webhook, y la entrega a cada suscripción es un trabajo propio (`webhook.delivery_due`).

- **Reintentos.** Una transmisión tiene seis intentos: el primero y luego esperas de 2, 5, 15, 45 y 120 segundos, cada una alargada hasta en un 20 % al azar (`DIAN_RETRY_DELAYS`, `DIAN_RETRY_JITTER`). Un correo usa las mismas esperas, y un webhook también (`WEBHOOK_RETRY_DELAYS`). Un trabajo que falla por una razón inesperada se intenta hasta 10 veces. En la nube, un paso que se rinde definitivamente deja su mensaje en la cola de mensajes fallidos que acompaña a su cola ([runbooks/dead-letters.md](runbooks/dead-letters.md)). Registro de decisión: [Reintentos con esperas crecientes](adr/0012-retries-with-growing-waits.md).
- **Una llamada que quizá llegó.** Cuando una transmisión no recibió respuesta, su siguiente intento primero le pregunta a la DIAN con GetStatus, y solo vuelve a enviar si la DIAN no tiene el documento. Si la DIAN ya aceptó ese número, responde con la regla 90; entonces la cadena pregunta con GetStatus y se queda con la respuesta del documento que la DIAN ya tiene.
- **Recuperación.** `POST /{type}/{id}/retry` (Reintentar ahora) adelanta un intento programado, o arranca una nueva ejecución desde el paso que falló. `POST /{type}/{id}/resend` corrige un documento rechazado y lo envía de nuevo, con una nueva ejecución y su CUFE o CUDE calculado otra vez. El código sale igual, salvo que haya cambiado aquello con lo que se calcula: la clave técnica de la numeración de una factura, el PIN del software en una nota, o la fecha de emisión, que se mueve cuando el documento se reenvía otro día. `POST /invoices/{id}/deliver` vuelve a enviar el correo. Devolver un mensaje fallido a su cola arranca el paso otra vez, como hace Reintentar ahora; actúa el que llegue primero, y el otro no hace nada.
- **La línea de tiempo.** `document_events` lista cada paso con su hora y su actor, un usuario o una llave de API: para una factura que pasó sin tropiezos, `created`, `issued`, `xml_generated`, `xml_signed`, `transmission_attempt`, `accepted`, `attached_document_built`, `pdf_generated` y `email_attempt` ([api-guide.md](api-guide.md#5-sigue-su-estado)).
- **Pagos.** Una factura aceptada queda `unpaid`, y pasa a `partially_paid` y a `paid` a medida que se le aplican pagos; las notas crédito llevan el estado del saldo de la factura a `partially_credited` o a `credited`, y una nota crédito con el concepto 2 la anula.

## Decisiones de diseño

**Un monolito modular.** Una aplicación de Laravel, una base de datos y nueve módulos con sus propias rutas, ocho de ellos con sus propias tablas. Un solo artefacto que desplegar, una sola transacción para un cambio que cruza módulos (una emisión escribe a la vez el documento, la numeración, la línea de tiempo y el outbox) y un solo lugar donde leer un flujo completo. El precio es que las fronteras se sostienen solo por convención, como dice [Módulos](#módulos). Los módulos son las carpetas de `app/Modules`; nada prueba sus fronteras. Su registro: [Un monolito modular](adr/0001-modular-monolith.md).

**Multiempresa en un solo esquema.** Cada tabla del negocio lleva `company_id`, y cada modelo que guarda datos de una empresa usa `app/Modules/Identity/Tenancy/BelongsToCompany.php`, cuyo scope global filtra por la empresa actual y falla en modo cerrado: sin una empresa actual, una consulta lanza una excepción en vez de leerlo todo. La única excepción es `OutboxEvent`, que el relay lee sin filtrar por empresa. La empresa actual sale de la llave de API o, en una sesión, de `X-Company-Id` y de la membresía del usuario (`app/Modules/Identity/Http/Middleware/ResolveCurrentCompany.php`). Se resuelve antes de que la ruta cargue sus modelos, así que el registro de otra empresa devuelve 404. Un solo esquema mantiene simple la operación; el precio es que cada consulta depende del scope, y cada `withoutGlobalScope` debe justificarse (27 usos, en los barridos, los comandos de estado y de revisión, las llaves de API y las invitaciones). `TenantIsolationTest::test_every_record_of_another_company_answers_404` recorre cada ruta de la API que recibe un parámetro, y `test_another_company_cannot_be_acted_on_by_header_or_by_api_key` cubre la cabecera y la llave. Su registro: [Un solo esquema para todas las empresas](adr/0002-one-schema-for-every-company.md).

**Números consecutivos sin saltos.** Un número se toma solo al emitir, dentro de la transacción de la emisión, después de bloquear el documento y su rango de numeración (`SELECT … FOR UPDATE`, `app/Modules/Billing/Services/IssueDocument.php`). Una factura bloquea su fila y luego la de su rango. Una nota bloquea su rango, después la factura que corrige y, de última, su propia fila. Registrar su aceptación y reenviarla también bloquean primero la factura, así que las emisiones, las aceptaciones y los reenvíos de las notas de una factura hacen fila. Cuando un cambio le pone otro rango al borrador de una nota mientras su emisión espera, la emisión corre otra vez, como después de un deadlock, y bloquea primero ese rango. Una falla revierte el número junto con todo lo demás. Después de un deadlock la transacción vuelve a correr, hasta cinco intentos en total. En una petición con una `Idempotency-Key`, cuya propia transacción envuelve la de la emisión, la que vuelve a correr es la petición entera. El precio es que dos emisiones del mismo rango se esperan entre sí. Dos rangos pueden formar el mismo número completo, como el prefijo A con 123 y el prefijo A1 con 23. La base de datos deja que solo un documento de una empresa y un tipo lo lleve: emitir el otro recibe 409 y no toma ningún número, y `RepeatedFullNumberTest` emite los dos a la vez, 24 veces. Los recibos de caja siguen la misma regla: un pago toma su número bajo el bloqueo sobre la numeración de los recibos de la empresa, y recibe 409 cuando otro recibo ya lo lleva (`ReceiptNumberTest`). `IssueTest::test_simultaneous_issues_take_consecutive_numbers_without_gaps_or_repeats` corre 12 procesos a la vez, `test_missing_requirements_answer_422_and_consume_no_number` rechaza la emisión sin tomar ninguno, `InvoiceBeforeItsNotesTest` emite 6, 8 y 12 notas crédito de una factura a la vez, hace que una emisión, un reenvío, una aceptación y un rechazo se encuentren de a dos, y exige que cada uno corra una sola vez, `IssueDeadlockTest` interrumpe una emisión con deadlocks, en una petición con llave y en una sin ella, y `make stress` emite 60 facturas desde 20 procesos. Su registro: [Números consecutivos sin saltos](adr/0003-consecutive-numbers-without-gaps.md).

**Un outbox transaccional.** Nada asíncrono arranca desde dentro de una transacción: el proceso que escribe registra un evento en la tabla `outbox_events`, en la misma transacción que su cambio, y el evento se publica solo después del commit. Un relay publica lo pendiente y toma las filas con `FOR UPDATE SKIP LOCKED`; en la nube, el proceso que escribe publica sus propios eventos justo después de su commit, y la función relay es la red de seguridad (`app/Support/Outbox`, [infrastructure.md](infrastructure.md#el-outbox-sin-un-relay-que-corra-todo-el-tiempo)). Cada evento se entrega al menos una vez, así que cada consumidor es idempotente: cada paso revisa el estado, la ejecución y el intento del documento bajo un bloqueo, y los eventos y las entregas de webhooks tienen llaves únicas. `OutboxFastPathTest` lo comprueba: `test_the_writer_publishes_the_events_of_its_transaction_after_the_commit_together`, `test_a_transaction_that_rolls_back_publishes_nothing`, `test_a_publish_that_fails_loses_nothing_and_the_safety_net_publishes_it_later` y `test_a_row_already_published_or_claimed_by_another_relay_is_not_published_again`. Sus registros: [Un outbox transaccional](adr/0004-transactional-outbox.md) y [Consumidores idempotentes](adr/0005-idempotent-consumers.md).

**Idempotencia en la API.** Un `POST` con una `Idempotency-Key` tiene efecto una sola vez por empresa y llave. Primero se reserva la llave; luego la petición corre en una transacción que la toma (`FOR UPDATE NOWAIT`) y guarda la respuesta junto con el efecto, así que se confirman los dos o ninguno. Cuando la base de datos termina esa transacción por un deadlock, la petición entera corre otra vez en una nueva, hasta cinco intentos en total. Cada intento busca otra vez los registros de la ruta y valida otra vez los datos. Con la llave se guarda la respuesta del último, y un bloqueo con nombre (`GET_LOCK`) la retiene desde el primer intento hasta el último, así que ninguna otra petición con ella corre entre dos intentos. Las dos rutas que guardan un certificado de firma tienen un solo intento: en la nube emulada llaman a KMS antes de su commit. La huella es un SHA-256 del método, la ruta y el cuerpo, con el JSON comparado por su contenido. PHP deja vacío el cuerpo de una subida, así que su huella toma cada campo con su valor, y el SHA-256 de cada archivo con el nombre de su campo. Una repetición devuelve la respuesta guardada con `Idempotent-Replayed: true`. Otra petición con la misma llave recibe 422, salvo un formulario `multipart/form-data` sin archivos: PHP también deja vacío su cuerpo, sus campos no llegan a la huella, y recibe la repetición. Una llave cuya petición todavía corre recibe 409 (`app/Modules/Developers/Http/Middleware/HandleIdempotency.php`, `app/Modules/Developers/Idempotency`). El precio es una transacción de base de datos alrededor de cada una de esas peticiones. `IdempotencyTest` (`test_a_failure_between_the_effect_and_the_key_commits_neither`, `test_a_reservation_whose_request_still_runs_answers_409`, `test_a_reservation_left_by_a_dead_request_is_taken_over_once`, `test_an_upload_with_another_file_or_another_field_is_another_request`) y `PublicApiTest::test_simultaneous_requests_with_one_idempotency_key_create_one_document` lo comprueban, y `make api-check` también. `KeyedRequestDeadlockTest` interrumpe peticiones con deadlocks. `SimultaneousNotesTest` emite notas con llave mientras otras se emiten o se guardan en borrador, y `SimultaneousAcceptancesTest`, mientras otras se aceptan. Su registro: [Idempotencia en la API](adr/0006-api-idempotency.md).

**Dinero y redondeo.** Cada valor es una cadena decimal. El backend calcula con `BigDecimal`, salvo el tablero, que suma columnas decimales en SQL. Los editores de facturas y de pagos de la aplicación web calculan en centavos enteros, y su tablero y la página de una factura convierten algunos valores en números de punto flotante, para dibujarlos o para comparar uno con cero. `app/Modules/Billing/Domain/DocumentCalculator.php` calcula cada documento, y la API guarda sus resultados; el XML, el CUFE y el QR los suman, también con `BigDecimal`. La calculadora redondea la mitad al par, a dos decimales, como pide la sección 5.2.1 del anexo: la base de cada línea, su descuento y su impuesto. Los totales son sumas exactas de las líneas ya redondeadas, así que siempre cuadran. El precio es que un total puede diferir en centavos del que se calcularía con las líneas sin redondear, dentro de la tolerancia que permite el anexo ([dian-conformance.md](dian-conformance.md#redondeo)). `DocumentCalculatorTest::test_the_line_base_rounds_half_to_even` y `test_the_identities_of_the_totals_always_hold`, sobre 300 documentos aleatorios, lo comprueban. Su registro: [Dinero sin punto flotante](adr/0007-money-without-floating-point.md).

**Copias congeladas.** Un documento emitido es un registro legal, así que solo usa las copias con las que se emitió ([Modelo de datos](#modelo-de-datos)). El precio son datos duplicados, y una corrección es una nota crédito o débito, no una edición. La emisión toma las líneas y las retenciones del borrador como las dejó su último cambio. Cuando ese cambio terminó mientras la emisión esperaba, una petición con una `Idempotency-Key` ya había leído las anteriores: corre otra vez, como después de un deadlock, y lee todo de nuevo (`ChangedDraftTest`). La emisión misma devuelve 422 para un borrador cuyo impuesto o retención cambió de tarifa o se desactivó después de guardar el borrador (`IssueDocument::staleRates`). `ChainTest::test_regenerating_on_a_later_day_moves_the_dates_and_the_cufe_but_never_of_an_accepted_document` cubre lo único que puede moverse: las fechas y el CUFE de un documento aún no aceptado, cuando la cadena corre en un día posterior. Su registro: [Copias congeladas](adr/0008-frozen-copies.md).

**Puertos y adaptadores.** Cada dependencia externa está detrás de una interfaz, cuyo adaptador se elige en `config/adapters.php` y en los proveedores de servicios: `DocumentStorage` (el disco local o S3), `KeyStore` (APP_KEY o el cifrado de sobre de KMS), `OutboxPublisher` (la cola de Redis o SNS), `WindowLimiter` (Redis o DynamoDB), `DocumentRenderer` (dompdf) y `DianGateway` (SOAP hacia el simulador). El mismo código corre en el stack local y en la nube emulada, y los adaptadores de AWS nunca llegan al código del negocio. El correo, la cola, la caché y las sesiones usan los drivers propios de Laravel, no interfaces que defina el proyecto. El precio es una capa por dependencia. `tests/Integration/Operations/CloudAdaptersTest.php` prueba los adaptadores de AWS, y `make cloud-check` los corre en el emulador. Su registro: [Puertos y adaptadores](adr/0009-ports-and-adapters.md).

**Una aplicación web separada de la API.** La aplicación web (`frontend/`) es una aplicación aparte, que se compila y se despliega por su cuenta y habla con el backend solo por `/api/v1`. Se autentica con una sesión y un token CSRF (Laravel Sanctum), mientras que las integraciones usan llaves de API en las mismas rutas. El backend no renderiza ninguna página: sus únicas plantillas son las del PDF y las de los correos (`app/Modules/Delivery/Views`, `app/Modules/Identity/Views`), y su única respuesta en HTML es la referencia de la API en `/docs/api`. Cada error es un problema en `application/problem+json` (`ErrorsAndHeadersTest::test_errors_are_problems_without_internal_details`). El precio es que unas pocas rutas existen solo para la sesión de la aplicación web, y una llave recibe 403 en ellas (`RejectApiKeys`). Nada prueba que el backend no renderice ninguna página. Su registro: [Una aplicación web separada de la API](adr/0010-web-app-separate-from-the-api.md).

**Dos idiomas.** El inglés es el idioma por defecto y el español el otro, en tres niveles. La aplicación web guarda sus mensajes en `frontend/src/i18n` y envía su idioma en `Accept-Language`; la API devuelve cada mensaje, incluidas las validaciones y los problemas, en el idioma que pide la petición (`NegotiateLanguage`); y cada empresa elige el idioma de sus documentos (`companies.document_language`), que usan la cadena, el PDF, el correo al cliente y los textos de la línea de tiempo. La referencia de la API también está en los dos idiomas: `ApiDocumentation` registra una copia en español de la referencia en inglés, cuyos textos para personas salen de un solo catálogo (`ReferenceCatalog`), y `e2e/docs/reference.mjs` la mantiene a la par de la inglesa. Los textos del backend están en `Lang/en` y `Lang/es` de cada módulo, y los mensajes de validación del framework, escritos a mano, en `lang/es`. El precio es tener cada texto dos veces: `i18n.test.ts` y `tests/Unit/Support/TranslationFilesTest.php` fallan cuando los dos idiomas difieren en una llave, un marcador de posición o una forma plural, `tests/Integration/Security/LanguageTest.php` cubre la API, y `e2e/tests/spanish.spec.ts`, la aplicación web, el PDF y el correo. Su registro: [Dos idiomas, con revisiones](adr/0015-two-languages-checked.md).

## Garantías

Lo que no debe pasar, y lo que lo impide:

| Lo que no debe pasar | Lo que lo impide |
| --- | --- |
| Un número repetido, o un salto en un rango | El bloqueo de la fila del rango, al emitir y al registrar un pago, y los índices únicos del número completo, para dos rangos que forman el mismo. `IssueTest::test_simultaneous_issues_take_consecutive_numbers_without_gaps_or_repeats` y `test_missing_requirements_answer_422_and_consume_no_number`, `RepeatedFullNumberTest::test_of_two_invoices_issued_at_the_same_time_with_one_full_number_only_one_is_issued`, `ReceiptNumberTest::test_a_payment_is_not_recorded_with_the_full_number_of_another_numbering`, `NotesTest::test_two_simultaneous_credit_notes_cannot_both_take_what_is_left`, `InvoiceBeforeItsNotesTest::test_credit_notes_issued_at_the_same_time_credit_no_more_than_their_invoice`, `make stress` (60 facturas desde 20 procesos), `make chaos` y `make cloud-check` (números del 1 al N, consecutivos) |
| Una factura aceptada dos veces, o una segunda llamada a la DIAN que la vuelva a validar | Las revisiones de estado de cada paso, GetStatus antes de volver a enviar y la regla 90. `ChainTest::test_a_send_that_may_have_arrived_asks_get_status_before_sending_again`, `test_the_call_of_a_worker_that_died_is_taken_over_after_its_lease` y `test_a_number_the_simulator_already_accepted_for_another_document_stays_rejected_with_rule_90`; `make chaos` y `make cloud-check`, donde el simulador guarda un solo registro aceptado por factura. En casos raros, todavía puede llegar a la DIAN un mensaje duplicado, y la DIAN responde con la regla 90 ([limitations.md](limitations.md#operación-y-entrega)) |
| Un pago aplicado dos veces, o un recaudo mayor de lo que debe una factura | El bloqueo de la fila de la factura, una lectura con bloqueo de sus notas aceptadas para calcular el saldo, las aplicaciones únicas y las llaves de idempotencia. `PaymentsTest::test_simultaneous_payments_never_collect_more_than_the_balance`, `test_a_payment_above_the_balance_is_refused_and_changes_nothing` y `test_a_payment_voided_twice_at_the_same_time_gives_the_balance_back_once`; junto a la aceptación, la emisión o el reenvío de una nota, `SimultaneousAcceptancesTest::test_a_payment_or_a_void_that_waits_for_an_acceptance_counts_its_note`, `test_a_payment_or_a_void_that_has_the_invoice_meets_a_note_that_waits_for_it` y `test_payments_and_voids_at_the_same_time_as_acceptances_leave_every_balance_right`, e `InvoiceBeforeItsNotesTest::test_a_void_that_has_the_invoice_and_the_resend_of_its_note_each_run_once`; y `make payments-check`: de veinte pagos simultáneos de una décima parte de un saldo, caben exactamente diez |
| Un evento perdido | El outbox transaccional. Las cuatro pruebas de `OutboxFastPathTest` de arriba; `make chaos`, que mata los workers y el relay a mitad de la cadena; y `make cloud-check`, donde la función relay publica un evento que quedó rezagado |
| Una petición con llave de idempotencia que tiene efecto dos veces | `IdempotencyTest`, `PublicApiTest::test_an_idempotency_key_replays_and_refuses_another_request` y `test_simultaneous_requests_with_one_idempotency_key_create_one_document`, `KeyedRequestDeadlockTest`, cuyas peticiones corren otra vez después de un deadlock, y `make api-check` (diez a la vez) |
| Una recuperación que actúa dos veces | `RecoveryTest`: Reintentar ahora y devolver un mensaje fallido a su cola, en cualquier orden, hacen una sola llamada a la DIAN, un solo correo y un solo juego de webhooks (`test_retry_now_first_recovers_the_invoice_and_its_dead_letter_moved_back_afterwards_does_nothing`, `test_the_dead_letter_moved_back_first_recovers_the_invoice_and_retry_now_afterwards_is_refused`, `test_send_again_first_delivers_the_invoice_and_the_dead_letter_of_its_email_moved_back_afterwards_does_nothing`); `make cloud-drill` |
| Una empresa que lee o cambia los datos de otra | El scope de la empresa, que falla en modo cerrado. `TenantIsolationTest`, sobre cada ruta de la API que recibe un parámetro |
