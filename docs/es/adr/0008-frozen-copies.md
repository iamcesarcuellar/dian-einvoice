# 8. Copias congeladas

[English](../../adr/0008-frozen-copies.md) · **Español**

<!-- Traducción de docs/adr/0008-frozen-copies.md con SHA-256 1d79e01fb5ded0a94a2ec8731096de0486236308e1356d605816d8a9ba1c3edd. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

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

[`IssueTest::test_an_issued_document_cannot_be_issued_again_changed_or_deleted`](../../../backend/tests/Integration/Billing/IssueTest.php) recibe 409 para una edición y un borrado, y encuentra sin cambios el número, el total y las observaciones. [`ChainTest::test_regenerating_on_a_later_day_moves_the_dates_and_the_cufe_but_never_of_an_accepted_document`](../../../backend/tests/Integration/Dian/ChainTest.php) cubre lo que puede moverse: las fechas y el CUFE de un documento todavía no aceptado. [`IssueTest::test_an_issued_document_keeps_its_copies_after_its_customer_item_and_tax_change`](../../../backend/tests/Integration/Billing/IssueTest.php) cambia el contacto, el ítem y la tarifa del impuesto después de una emisión. La API, el XML firmado y el destinatario del correo conservan lo que tenía el documento al emitirse. [`IssueTest::test_a_draft_whose_tax_rate_changed_is_refused_until_it_is_saved_again`](../../../backend/tests/Integration/Billing/IssueTest.php) recibe 422 para un borrador cuya tarifa cambió después de guardarlo. Guardado otra vez, el borrador toma la tarifa vigente. [`IssueTest::test_a_note_keeps_the_tax_rates_of_its_invoice`](../../../backend/tests/Integration/Billing/IssueTest.php) emite una nota crédito con la tarifa de su factura después de que esa tarifa cambió. `make test-backend` las corre. Ninguna prueba lee el PDF ni el texto del correo después de un cambio así, y ninguna revisa la copia de la empresa o de la numeración después de que cambian.
