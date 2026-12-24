<?php

// The details of the error responses of payments, in Spanish.

return [

    'amount_mismatch' => 'El valor del pago debe ser igual a la suma aplicada a sus facturas, :total.',
    'amount_exceeds' => 'El pago suma :amount, más de los :limit que caben en un pago.',
    'exceeds_balance' => 'A la factura :number le quedan :balance por cobrar; no se le pueden aplicar :amount.',
    'zero_amount' => 'El valor que vas a aplicar debe ser mayor que cero.',
    'no_invoices' => 'Aplica el pago al menos a una factura.',
    'already_voided' => 'El pago :number ya está anulado.',
    'used_number' => 'El número :number ya lo lleva otro recibo de caja. Corrige el siguiente número de la numeración de los recibos de caja en Configuración → Numeración y registra el pago otra vez.',

];
