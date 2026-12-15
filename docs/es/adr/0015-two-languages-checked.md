# 15. Dos idiomas, con revisiones

[English](../../adr/0015-two-languages-checked.md) · **Español**

<!-- Traducción de docs/adr/0015-two-languages-checked.md con SHA-256 428f60c706487d6c1afd6afa7dd08d1defaffa4bb836c61807bfae6499244b00. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.1.0

## Contexto

Las empresas y sus clientes trabajan en español de Colombia, y los términos de la DIAN están en español. Los desarrolladores pueden preferir el inglés. Los textos que se llevan en dos idiomas se separan.

## Opciones consideradas

1. Inglés y español de Colombia, con revisiones de cada traducción.
2. Solo inglés.
3. Los dos idiomas, a la par a mano.

## Decisión

La opción 1. El inglés es el idioma por defecto. La aplicación web envía su idioma en `Accept-Language`, y los mensajes de la API lo siguen ([`NegotiateLanguage.php`](../../../backend/app/Http/Middleware/NegotiateLanguage.php)). Cada empresa elige el idioma de sus documentos: el PDF, el correo al cliente y los textos que guarda su cadena ([`Language.php`](../../../backend/app/Support/Language.php)). Todo documento tiene su traducción al español; cada una escrita a mano lleva el SHA-256 de su original. La referencia de la API tiene una copia en español, cuyos textos salen de un solo catálogo ([`es.json`](../../../backend/resources/api-reference/es.json)).

## Consecuencias

Lo que se gana: una empresa trabaja y envía sus documentos en su idioma, y un integrador lee cualquiera de los dos. Una llave que falta, un marcador de posición perdido o una traducción desactualizada hacen fallar una revisión antes de llegar a un lector. Solo inglés no les sirve a las personas que trabajan en español; a mano, un cambio en un idioma pasa inadvertido en el otro. Lo que cuesta: cada texto dos veces, y un documento en inglés que cambia hace fallar `make docs-check` hasta que su traducción lo sigue y `make docs-stamp` la sella.

## Confirmación

[`i18n.test.ts`](../../../frontend/src/i18n/i18n.test.ts) y [`TranslationFilesTest`](../../../backend/tests/Unit/Support/TranslationFilesTest.php) fallan cuando los idiomas difieren en una llave, un marcador de posición o una forma plural. [`LanguageTest`](../../../backend/tests/Integration/Security/LanguageTest.php) cubre la API, y [`spanish.spec.ts`](../../../e2e/tests/spanish.spec.ts), la aplicación web, el PDF y el correo. `make test` y `make e2e` las corren. `make docs-check` mantiene cada traducción fiel al código, los enlaces, las cifras y la estructura de su original ([`translations.mjs`](../../../e2e/docs/translations.mjs)), y la referencia en español fiel al contrato en inglés ([`reference.mjs`](../../../e2e/docs/reference.mjs)). Ninguna revisión juzga si una traducción quiere decir lo mismo que su original.
