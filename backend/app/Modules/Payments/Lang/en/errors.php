<?php

// The details of the error responses of payments.
return [

    'amount_mismatch' => 'The payment amount must equal the sum applied to its invoices, :total.',
    'amount_exceeds' => 'The payment adds up to :amount, more than the :limit a payment can hold.',
    'exceeds_balance' => 'Invoice :number has :balance left to collect; :amount cannot be applied to it.',
    'zero_amount' => 'The amount to apply must be greater than zero.',
    'no_invoices' => 'Apply the payment to at least one invoice.',
    'already_voided' => 'Payment :number is already voided.',
    'used_number' => "The number :number already belongs to another receipt. Correct the payment receipt numbering's next number in Settings → Numbering, and record the payment again.",

];
