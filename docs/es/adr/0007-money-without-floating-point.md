# 7. Dinero sin punto flotante

[English](../../adr/0007-money-without-floating-point.md) · **Español**

<!-- Traducción de docs/adr/0007-money-without-floating-point.md con SHA-256 dab421c7cdd204b41aa881392aa8fb2219311776e3867a65dd51a572457ec4e0. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Los valores de una factura van a la DIAN, cuyas reglas revisan cada total contra sus líneas, y al cliente. El punto flotante binario no puede guardar con exactitud la mayoría de los valores decimales: las sumas se desvían, y un valor justo en la mitad puede redondearse para cualquier lado. El anexo pide redondear la mitad al par, a dos decimales.

## Opciones consideradas

1. Columnas decimales, cadenas decimales en la API, y aritmética con `BigDecimal`.
2. Números de punto flotante, redondeados al final.
3. Centavos enteros en columnas de enteros.

## Decisión

La opción 1. Los valores son columnas `decimal(18,2)`, y las cantidades y los precios unitarios `decimal(18,6)`. Viajan por la API como cadenas decimales. [`DocumentCalculator.php`](../../../backend/app/Modules/Billing/Domain/DocumentCalculator.php) calcula las líneas, los impuestos, las retenciones y los totales de un documento con el `BigDecimal` de brick/math. Redondea la mitad al par, a dos decimales, como lo pide la sección 5.2.1 del anexo: la base de cada línea, su descuento y su impuesto. Cada total es la suma exacta de sus líneas. El XML, el CUFE y el QR suman valores guardados, también con `BigDecimal`. El editor de facturas muestra las cifras de la API, y el editor de pagos suma los valores digitados en centavos enteros ([`money.ts`](../../../frontend/src/lib/money.ts)). [dian-conformance.md](../dian-conformance.md#redondeo) da las reglas del anexo.

## Consecuencias

Lo que se gana: los totales siempre cuadran, y las reglas de la DIAN sobre ellos se cumplen con exactitud. El punto flotante se desvía, y los centavos enteros no alcanzan para precios de seis decimales. Lo que cuesta: los cálculos del backend pasan por una librería, no por los operadores del lenguaje, salvo el tablero, que suma en SQL. Un subtotal de impuesto puede diferir de su base por su tarifa en medio centavo por línea, y un documento tiene como máximo 200 líneas: dentro de la tolerancia de dos pesos del anexo.

## Confirmación

[`DocumentCalculatorTest`](../../../backend/tests/Unit/Billing/DocumentCalculatorTest.php): `test_the_line_base_rounds_half_to_even` redondea 0,125 a 0,12 y 0,135 a 0,14, y `test_the_identities_of_the_totals_always_hold` revisa los totales de 300 documentos aleatorios. `make test-backend` las corre.
