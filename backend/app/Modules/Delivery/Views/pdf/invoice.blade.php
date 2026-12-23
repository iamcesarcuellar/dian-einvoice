{{-- The graphic representation of an invoice, as a whole HTML document for dompdf. Data: $r, an InvoiceRepresentation built from the frozen copies, and $qr, the QR code as base64 SVG. --}}
@php
    $issuerContact = array_filter([$r->company['phone'], $r->company['email']]);
    $issuerAddress = array_filter([$r->company['address'], $r->company['city']]);
    $customerLines = array_filter([$r->customer['address'], $r->customer['city'], $r->customer['email'], $r->customer['phone']]);

    // The space between a number and its symbol does not break.
    $whole = fn (string $text): string => (string) preg_replace('/(?<=\$) (?=[\d-])|(?<=\d) (?=[%‰])/u', "\u{A0}", $text);

    // The columns of the lines, with their widths in percent. The description has none: it takes what the others leave.
    $rows = [['position' => 4, 'code' => 9, 'description' => null, 'quantity' => 6, 'unit' => 7, 'unit_price' => 15, 'discount' => 6, 'tax' => 10, 'total' => 16]];
    $kinds = ['position' => '-muted', 'code' => '-muted', 'quantity' => '-r', 'unit_price' => '-r', 'discount' => '-r', 'total' => '-r'];

    // How long the longest text of a column is, and the longest word of its texts, in characters. In a word, the widest ones
    // count twice.
    $longest = fn (string $column): int => max([0, ...array_map(mb_strlen(...), array_column($r->lines, $column))]);
    $longestWord = fn (string $column): int => max([0, ...array_map(mb_strlen(...), preg_split('/[\s-]+/u', (string) preg_replace('/[MW@%]/', '$0$0', implode(' ', array_column($r->lines, $column)))) ?: [])]);

    // A column grows to hold its longest number, or its longest word up to the max-width of its cells. In percent of the width,
    // its padding takes 1.8, a character of a number about 0.95 and one of a word about 1.1.
    $taken = 0;

    foreach (array_filter($rows[0]) as $column => $width) {
        $taken += max($width, 1.8 + (($kinds[$column] ?? '') === '-r' ? 0.95 * $longest($column) : min(1.1 * $longestWord($column), 13.6)));
    }

    // The description needs 16 %, and more when it is long: a line never goes on in the next page, so it has to be lower than
    // one, in the widest letters too. When the other columns leave it less, each line takes two rows: its texts, and its
    // numbers under them.
    if (100 - $taken < max(16, 0.09 * $longest('description') - 1)) {
        $rows = [
            ['position' => 4, 'code' => 21, 'description' => null, 'tax' => 23],
            ['' => 4, 'quantity' => 21, 'unit' => null, 'unit_price' => 22, 'discount' => 10, 'total' => 23],
        ];
    }
@endphp
<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
<head>
    <meta charset="utf-8">
    <title>{{ $r->metadata['title'] }}</title>
    <style>
        @include('delivery::pdf.styles')
    </style>
</head>
<body>
    @include('delivery::pdf.header')
    @include('delivery::pdf.footer')

    {{-- The company, the customer and the summary are not in tables: a row of one never goes on in the next page, and with long values, or many withholdings, each of the three may be taller than a page. --}}
    <div class="masthead">
        <div class="document">
            <div class="doc-label">{{ $r->title }}</div>
            <div class="doc-number">{{ $r->number }}</div>
            <div class="doc-test">{{ $r->testMark }}</div>
        </div>
        <div class="issuer">
            <div class="issuer-name">{{ $r->company['legal_name'] }}</div>
            <div class="issuer-line">{{ $r->company['nit'] }}</div>
            @if ($issuerAddress !== [])
                <div class="issuer-line">{{ implode(' · ', $issuerAddress) }}</div>
            @endif
            @if ($issuerContact !== [])
                <div class="issuer-line">{{ implode(' · ', $issuerContact) }}</div>
            @endif
            <div class="regime">{{ $r->company['regime'] }}</div>
        </div>
    </div>

    <div class="parties">
        <div class="facts">
            {{-- 38 % holds the longest label, Spanish "Fecha de vencimiento", on one line, and leaves the values room for the longest one, an English issue date in May. --}}
            <table>
                @foreach ($r->details as $detail)
                    <tr>
                        <td class="fact-label" style="width: 38%;"><span class="label">{{ $detail['label'] }}</span></td>
                        <td class="fact-value">{{ $detail['value'] }}</td>
                    </tr>
                @endforeach
            </table>
        </div>
        {{-- What follows starts under the taller of the two: each row of the dates and the payment is 7.32 mm high. --}}
        <div class="party" style="min-height: {{ 7.32 * count($r->details) }}mm;">
            <div class="label">{{ __('delivery::pdf.bill_to') }}</div>
            <div class="party-name">{{ $r->customer['name'] }}</div>
            <div>{{ $r->customer['identification'] }}</div>
            @foreach ($customerLines as $line)
                <div class="muted">{{ $line }}</div>
            @endforeach
        </div>
    </div>

    @if ($r->reference !== null)
        <div class="reference">
            <div class="label">{{ $r->reference['title'] }}</div>
            <table>
                <tr>
                    <td class="reference-main" style="width: 50%;"><b>{{ $r->reference['invoice'] }}</b></td>
                    <td class="reference-concept" style="width: 50%;">{{ $r->reference['concept'] }}</td>
                </tr>
            </table>
            <div class="reference-label">{{ $r->reference['cufe_label'] }}</div>
            <div class="cufe">{{ $r->reference['cufe'] }}</div>
            @if ($r->reference['description'] !== '')
                <div class="reference-text">{{ $r->reference['description'] }}</div>
            @endif
        </div>
    @endif

    <table>
        <thead>
            @foreach ($rows as $row)
                <tr class="titles {{ $loop->last ? '' : 'texts' }}">
                    @foreach ($row as $column => $width)
                        <th class="{{ ($kinds[$column] ?? '') === '-r' ? 'col-r' : 'col' }}" colspan="{{ $column === 'description' && count($rows) > 1 ? 3 : 1 }}" style="{{ $width === null ? '' : "width: {$width}%;" }}">{{ $column === '' ? '' : __("delivery::pdf.columns.{$column}") }}</th>
                    @endforeach
                </tr>
            @endforeach
        </thead>
        <tbody>
            @foreach ($r->lines as $line)
                @foreach ($rows as $row)
                    <tr class="line {{ $loop->last ? '' : 'texts' }} {{ $loop->first ? '' : 'numbers' }}">
                        @foreach ($row as $column => $width)
                            <td class="cell{{ $kinds[$column] ?? '' }} {{ $column }}" colspan="{{ $column === 'description' && count($rows) > 1 ? 3 : 1 }}">{{ $whole($line[$column] ?? '') }}</td>
                        @endforeach
                    </tr>
                @endforeach
            @endforeach
        </tbody>
    </table>

    <div class="summary">
        <div class="totals">
            {{-- Three columns. The label of most rows takes two and its value one; for the total and the net, in larger letters, it is the other way round. --}}
            <table>
                @foreach ($r->totals as $row)
                    <tr>
                        @if (in_array($row['kind'], ['total', 'net'], true))
                            <td class="t-label-{{ $row['kind'] }}" style="width: 34%;">{{ $row['label'] }}</td>
                            <td class="t-value-{{ $row['kind'] }}" colspan="2">{{ $row['value'] }}</td>
                        @else
                            <td class="t-label" colspan="2">
                                {{ $whole($row['label']) }}
                                @if ($row['detail'] !== null)
                                    <br><span class="t-detail">{{ $whole($row['detail']) }}</span>
                                @endif
                            </td>
                            <td class="t-value" style="width: 44%;">{{ $row['kind'] === 'deduction' ? '− ' : '' }}{{ $row['value'] }}</td>
                        @endif
                    </tr>
                @endforeach
            </table>
        </div>
        <div class="words">
            <div class="label">{{ __('delivery::pdf.in_words') }}</div>
            <div class="words-text">{{ $r->amountInWords }}</div>
            @if ($r->notes !== null)
                <div class="notes">
                    <div class="label">{{ __('delivery::pdf.notes') }}</div>
                    <div class="notes-text">{!! nl2br(e($r->notes)) !!}</div>
                </div>
            @endif
        </div>
    </div>
</body>
</html>
