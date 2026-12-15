# 8. Copias congeladas

[English](../../adr/0008-frozen-copies.md) · **Español**

<!-- Traducción de docs/adr/0008-frozen-copies.md con SHA-256 85b7806f4f8782b0f6d76a70f8059dfba6aead6271ee373f533bf749bc08bfb7. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Un documento emitido es un registro legal: va a la DIAN y al cliente. Su empresa, su cliente, sus ítems y sus impuestos siguen cambiando después de la emisión. Un documento emitido tiene que seguir diciendo lo que decía cuando se emitió.

## Opciones consideradas

1. Copias en el documento de los datos con que se emitió.
2. Referencias a los registros actuales, leídas cada vez que el documento se muestra o se envía.
3. Un historial de versiones para cada tipo de registro, con cada documento apuntando a las versiones que usó.

## Decisión

La opción 1. Cuando se guarda un borrador, cada línea copia el código, la descripción y la unidad de su ítem, y el código, el nombre y la tarifa de su impuesto ([`DocumentPricing.php`](../../../backend/app/Modules/Billing/Services/DocumentPricing.php)). Al emitir, [`IssueDocument.php`](../../../backend/app/Modules/Billing/Services/IssueDocument.php) escribe los datos de la empresa, del cliente y de la numeración en `company_snapshot`, `customer_snapshot` y `numbering_snapshot` ([`DocumentSnapshots.php`](../../../backend/app/Modules/Billing/Services/DocumentSnapshots.php)). El XML, el PDF, el correo y la API leen esas copias. [Modelo de datos](../architecture.md#modelo-de-datos) da el detalle.

## Consecuencias

Lo que se gana: un cambio posterior en un contacto, un ítem o un impuesto nunca reescribe un documento emitido. Las referencias lo reescribirían, y las versiones le sumarían un historial a cada tipo de registro. Lo que cuesta: los mismos datos se guardan en cada documento, y una corrección es una nota crédito o débito, nunca una edición.

## Confirmación

[`IssueTest::test_an_issued_document_cannot_be_issued_again_changed_or_deleted`](../../../backend/tests/Integration/Billing/IssueTest.php) recibe 409 para una edición y un borrado, y encuentra sin cambios el número, el total y las observaciones. [`ChainTest::test_regenerating_on_a_later_day_moves_the_dates_and_the_cufe_but_never_of_an_accepted_document`](../../../backend/tests/Integration/Dian/ChainTest.php) cubre lo que puede moverse: las fechas y el CUFE de un documento todavía no aceptado. `make test-backend` corre las dos. Ninguna prueba cambia un contacto, un ítem o un impuesto después de una emisión para mostrar que las copias se mantienen.
