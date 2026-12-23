{{-- Running footer of every page (a fixed element): QR code (annex 1.9, 11.7), CUFE or CUDE, validation, numbering authorization and software. The page number is drawn below it by the renderer. --}}
@php
    $legends = [$r->footer['validation'], $r->footer['authorization'], "{$r->footer['representation']} {$r->footer['software']}"];

    // The most lines the legends take. A word that does not fit in what is left of a line starts the next one, and a word
    // wider than a line goes on in as many as it needs. In ems, of which a line has 65: a letter counts as the widest of its
    // kind (W, M, @ and %; the other capitals, m and w; and the rest).
    $lines = 0;

    foreach ($legends as $legend) {
        $left = 0;

        foreach (preg_split('/\s+/', $legend) as $word) {
            $width = 0.65 * mb_strlen($word) + 0.23 * preg_match_all('/[\p{Lu}mw@%]/u', $word) + 0.11 * preg_match_all('/[WM@%]/', $word);

            if ($width > $left) {
                $left = 65 * ceil($width / 65);
                $lines += $left / 65;
            }

            $left -= $width + 0.29;
        }
    }

    // The box holds six, and a long company name takes up to eleven. From the seventh on, the lines are closer together: 10.66
    // lines of height 1 fill the box, of which the title and the CUFE are 1.97.
    $closer = $lines > 6;
    $height = max(0.82, min(1.18, 10.66 / ($lines + 1.97)));
@endphp
<div class="running-footer">
    <table>
        <tr>
            <td class="foot-qr"><img src="data:image/svg+xml;base64,{{ $qr }}" alt="{{ __('delivery::pdf.qr_label') }}" style="width: 25mm; height: 25mm;"></td>
            <td class="foot-text {{ $closer ? 'closer' : '' }}" style="line-height: {{ $height }};">
                <div class="label">{{ $r->footer['key_label'] }}</div>
                <div class="cufe">{{ $r->footer['cufe'] }}</div>
                <div class="validation">{{ $legends[0] }}</div>
                <div>{{ $legends[1] }}</div>
                <div>{{ $legends[2] }}</div>
            </td>
        </tr>
    </table>
</div>
