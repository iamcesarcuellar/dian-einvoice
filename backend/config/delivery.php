<?php

// Delivery of accepted documents to the customer: AttachedDocument, PDF and the email with both in a zip.
return [

    // The local development mailbox (compose service mail, Mailpit), a development tool: the web
    // interface people open, and the API the backend reads (make seed clears it, delivery:check reads it).
    'mailbox' => [
        'url' => env('LOCAL_MAILBOX_URL', 'http://localhost:8603'),
        'api_url' => env('LOCAL_MAILBOX_API_URL', 'http://mail:8025'),
        'timeout' => (float) env('LOCAL_MAILBOX_TIMEOUT', 3),
    ],

    // The most memory PHP may take while it draws a PDF, and only then: DompdfDocumentRenderer raises PHP's limit to this
    // one, and leaves a higher limit as it is. dompdf holds the whole document in memory, so it takes more with each page.
    // It is what the largest invoice of the checks takes (200 lines, with every text at its limit), and at least a quarter
    // more: PdfLayoutTest draws that invoice and checks it, and WorkerMemoryTest checks that the worker of compose.yaml has
    // room for it.
    'pdf_memory_limit' => '768M',

    // Largest zip one email may carry (annex 1.9, section 9.1: 2 MB per delivery).
    'max_package_bytes' => 2 * 1024 * 1024,

];
