<?php

namespace Tests\Support;

use App\Modules\Delivery\Pdf\InvoiceRepresentation;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;

/**
 * Measures where the text of a document's PDF falls. poppler, a tool independent of the one that drew the PDF, reads each
 * word with its page and its box (pdftotext -bbox), in the order the PDF draws them (-raw). What the PDF has to show is
 * the document's InvoiceRepresentation and the values given to the API. RULES has what the measure checks. poppler leaves
 * out a character that falls whole outside the page, so its text is missing: rule 3 finds it.
 *
 * The watermark crosses every page on purpose. It is the only text the measure leaves out, known by its words: the last
 * ones of each page, before its number.
 *
 * Measure in the language of the document: the labels come from the translation keys of the PDF.
 */
final class PdfMeasure
{
    /** What the measure checks, by the number it gives to each rule. */
    public const array RULES = [
        1 => 'no word is outside the page or in its side margins',
        2 => 'no word is on top of another',
        3 => 'every text the document shows, and every value given to the API, is whole',
        4 => 'every amount, quantity, price and percentage is whole on one line, with its sign and its symbol, and so is the number of the document',
        5 => 'no line of the document is split between pages, and the pages that have lines, and only they, have their title row above them',
        6 => 'the header and the footer are the same on every page and fit in their zones, and no other text is there',
        7 => 'every page has its number, with the right total, and the PDF has the pages the delivery stored',
        8 => 'the summary (the amount in words, the notes, line by line, and the totals) is complete, and on one page when it fits on one',
    ];

    /** Points per millimetre. */
    private const float MM = 72 / 25.4;

    // The margins of the page, in millimetres (delivery::pdf.styles). The header is in the top one. The footer is in the
    // bottom one, in a box of 34 mm: it starts 46 mm above the edge of the page and ends 12 mm above it, over the page number.
    private const int SIDE = 20;

    private const int TOP = 27;

    private const int BOTTOM = 52;

    private const int FOOTER_START = 46;

    private const int FOOTER_END = 12;

    /** The space the summary leaves above it, in millimetres. */
    private const int ABOVE_SUMMARY = 7;

    /** Points a box may pass a limit by, for the rounding of the two tools. */
    private const float TOLERANCE = 0.5;

    /** The part of its height a word's box may share with the box of another line: the box is taller than the letters. */
    private const float LINE_OVERLAP = 0.1;

    private const array COLUMNS = ['position', 'code', 'description', 'quantity', 'unit', 'unit_price', 'discount', 'tax', 'total'];

    /** An amount with its symbol, and its minus sign when it has one; or a percentage, or a rate per thousand, with its symbol. */
    private const string NUMBER = '/(?:− )?\$ -?\d[\d.]*(?:,\d+)?|\d[\d.]*(?:,\d+)? [%‰]/u';

    /** @var array<int, list<string>> */
    private array $failures = [];

    private function __construct(private readonly InvoiceRepresentation $shown) {}

    /**
     * What breaks each rule in a PDF, by the number of the rule; empty when nothing does.
     *
     * @param  list<string>  $given  The values given to the API, as the PDF writes them.
     * @param  int|null  $stored  The pages the delivery stored.
     * @return array<int, list<string>>
     */
    public static function failures(string $pdf, InvoiceRepresentation $shown, array $given, ?int $stored): array
    {
        $measure = new self($shown);
        $measure->measure(self::pages($pdf), $given, $stored);
        ksort($measure->failures);

        return $measure->failures;
    }

    /**
     * The failures as a text to read: each rule broken, how many times and the first ones.
     *
     * @param  array<int, list<string>>  $failures
     */
    public static function report(array $failures, int $first = 5): string
    {
        $report = '';

        foreach ($failures as $rule => $broken) {
            $report .= sprintf("  Rule %d, %s: %d\n    %s\n", $rule, self::RULES[$rule] ?? '', count($broken), implode("\n    ", array_slice($broken, 0, $first)));
        }

        return $report;
    }

    /**
     * The pages of a PDF, each with its size and its words.
     *
     * @return list<array{width: float, height: float, words: list<PdfWord>}>
     */
    public static function pages(string $pdf): array
    {
        $file = storage_path('framework/testing/'.bin2hex(random_bytes(6)).'.pdf');
        File::ensureDirectoryExists(dirname($file));
        file_put_contents($file, $pdf);

        try {
            $output = Process::run(['pdftotext', '-raw', '-bbox', $file, '-'])->throw()->output();
        } finally {
            File::delete($file);
        }

        $pages = [];

        foreach (array_slice(explode('<page ', $output), 1) as $index => $page) {
            preg_match('/^width="([\d.]+)" height="([\d.]+)">/', $page, $size);
            preg_match_all('/<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">(.*)<\/word>/', $page, $words, PREG_SET_ORDER);
            $pages[] = [
                'width' => (float) ($size[1] ?? 0),
                'height' => (float) ($size[2] ?? 0),
                'words' => array_map(fn (array $word): PdfWord => new PdfWord(html_entity_decode($word[5], ENT_QUOTES | ENT_XML1), $index + 1, (float) $word[1], (float) $word[2], (float) $word[3], (float) $word[4]), $words),
            ];
        }

        return $pages;
    }

    /**
     * @param  list<array{width: float, height: float, words: list<PdfWord>}>  $pages
     * @param  list<string>  $given
     */
    private function measure(array $pages, array $given, ?int $stored): void
    {
        $header = $this->shown->testMark.$this->shown->testNotice.$this->shown->title.$this->shown->number;
        $legends = $this->shown->footer;
        $footer = $legends['key_label'].$legends['cufe'].$legends['validation'].$legends['authorization'].$legends['representation'].$legends['software'];
        $first = null;
        $bodies = [];

        if (count($pages) !== $stored) {
            $this->fail(7, sprintf('the PDF has %d pages and the delivery stored %s', count($pages), $stored ?? 'none'));
        }

        foreach ($pages as $index => $page) {
            $number = $index + 1;
            $left = new PdfText($page['words']);

            // Drawn last, in this order: the watermark and the page number.
            [$pageNumber, $left] = $left->takeEnd($text = (string) __('delivery::pdf.page', ['page' => $number, 'pages' => count($pages)])) ?? [[], $left];
            [, $left] = $left->takeEnd($this->shown->watermark) ?? [[], $left];
            $this->boxes($page['width'], $page['height'], [...$left->words, ...$pageNumber]);

            if ($pageNumber === []) {
                $this->fail(7, "page {$number} does not end with \"{$text}\"");
            }

            [$headerWords, $left] = $left->take($header) ?? [[], $left];
            [$footerWords, $left] = $left->take($footer) ?? [[], $left];
            $running = array_map(fn (PdfWord $word): array => [$word->text, round($word->left, 1), round($word->top, 1)], [...$headerWords, ...$footerWords]);
            $first ??= $running;

            if ($running !== $first) {
                $this->fail(6, "the header or the footer of page {$number} is not the one of page 1");
            }

            $this->zones($number, $page['height'], $headerWords, $footerWords, $left->words);
            $bodies[] = $left;
            $first = $first === [] ? null : $first;
        }

        $this->body($bodies, $given, new PdfText($pages[0]['words'] ?? []), $pages[0]['width'] ?? 0.0, $pages[0]['height'] ?? 0.0);
    }

    /**
     * Rules 1 and 2, on the words of a page.
     *
     * @param  list<PdfWord>  $words
     */
    private function boxes(float $width, float $height, array $words): void
    {
        foreach ($words as $word) {
            if ($word->left < self::SIDE * self::MM - self::TOLERANCE || $word->right > $width - self::SIDE * self::MM + self::TOLERANCE || $word->top < 0 || $word->bottom > $height) {
                $this->fail(1, $word->described());
            }
        }

        usort($words, fn (PdfWord $one, PdfWord $other): int => $one->top <=> $other->top);

        foreach ($words as $index => $word) {
            for ($next = $index + 1; $next < count($words) && $words[$next]->top < $word->bottom; $next++) {
                $other = $words[$next];
                $across = min($word->right, $other->right) - max($word->left, $other->left);
                $down = min($word->bottom, $other->bottom) - $other->top;

                if ($across > self::TOLERANCE && $down > self::LINE_OVERLAP * min($word->height(), $other->height())) {
                    $this->fail(2, $word->described().' and '.$other->described());
                }
            }
        }
    }

    /**
     * Rule 6, on a page: its header, its footer and the words of its body, where they are.
     *
     * @param  list<PdfWord>  $header
     * @param  list<PdfWord>  $footer
     * @param  list<PdfWord>  $body
     */
    private function zones(int $page, float $height, array $header, array $footer, array $body): void
    {
        $top = self::TOP * self::MM;
        $bottom = $height - self::BOTTOM * self::MM;

        if ($header === []) {
            $this->fail(6, "the header of page {$page} is not whole");
        }

        if ($footer === []) {
            $this->fail(6, "the footer of page {$page} is not whole");
        }

        foreach ($header as $word) {
            if ($word->bottom > $top + self::TOLERANCE) {
                $this->fail(6, 'out of the zone of the header: '.$word->described());
            }
        }

        foreach ($footer as $word) {
            if ($word->top < $height - self::FOOTER_START * self::MM - self::TOLERANCE || $word->bottom > $height - self::FOOTER_END * self::MM + self::TOLERANCE) {
                $this->fail(6, 'out of the zone of the footer: '.$word->described());
            }
        }

        foreach ($body as $word) {
            if ($word->top < $top - self::TOLERANCE || $word->bottom > $bottom + self::TOLERANCE) {
                $this->fail(6, 'in the zone of the header or the footer: '.$word->described());
            }
        }
    }

    /**
     * Rules 3, 4, 5 and 8, on what is left of the pages without their headers and footers: one text after another.
     *
     * @param  list<PdfText>  $pages
     * @param  list<string>  $given
     */
    private function body(array $pages, array $given, PdfText $firstPage, float $width, float $height): void
    {
        $titles = array_map($this->titles(...), $pages);
        $order = array_values(array_filter($titles))[0]['order'] ?? self::COLUMNS;
        $words = array_merge(...array_map(fn (PdfText $page): array => $page->words, $pages));
        $repeated = array_merge(...array_column(array_filter($titles), 'words'));
        $place = 0;

        // The title rows, and what is on the right of the company and of the customer, come between the parts of what goes on in
        // the next page. They are taken out, so what is left reads one text after another.
        $body = new PdfText(array_values(array_filter($words, fn (PdfWord $word): bool => ! in_array($word, $repeated, true))));

        foreach ($this->sides() as $side => $texts) {
            [$words, $body] = $body->take(implode('', $texts)) ?? [[], $body];

            if ($words === []) {
                $missing = array_filter($texts, fn (string $text): bool => $body->find($text) === null);
                $this->fail(3, 'not whole: "'.implode('", "', $missing === [] ? $texts : $missing).'"');
            } elseif ($side === 'document') {
                // Its number comes after its title.
                $this->numbers(new PdfText($words), strlen(PdfText::compact($this->shown->title)), $this->shown->number, 'the document', plain: true);
            }
        }

        foreach ($this->parties() as $text) {
            $found = $body->find($text, $place);

            if ($found === null) {
                $this->fail(3, "not whole: \"{$text}\"");
            } else {
                $place = $found + strlen(PdfText::compact($text));
            }
        }

        $place = $this->lines($body, $place, $order, $titles);

        // The summary follows the lines, in two columns that go on in the next page each on its side: the amount in words and
        // the notes on the left half of the page, the totals on the right one. So they are read apart.
        [$left, $right] = [[], []];

        foreach ($body->wordsOf($place, $body->length() - $place) as $word) {
            $word->left < $width / 2 - self::TOLERANCE ? $left[] = $word : $right[] = $word;
        }

        [$left, $right] = [new PdfText($left), new PdfText($right)];
        $this->summary($left, $right, $height - (self::TOP + self::BOTTOM + self::ABOVE_SUMMARY) * self::MM);

        foreach ($given as $value) {
            // The numbering is in the header and the footer, which the first page still has.
            if (array_filter([$body, $left, $right, $firstPage], fn (PdfText $text): bool => $text->find($value) !== null) === []) {
                $this->fail(3, "given to the API and not whole: \"{$value}\"");
            }
        }
    }

    /**
     * What the document shows on the right of the company, which is the document itself, and on the right of the customer: the
     * dates and the payment.
     *
     * @return array{document: list<string>, terms: list<string>}
     */
    private function sides(): array
    {
        return [
            'document' => [$this->shown->title, $this->shown->number, $this->shown->testMark],
            'terms' => array_merge(...array_map(fn (array $detail): array => [$detail['label'], $detail['value']], $this->shown->details)),
        ];
    }

    /**
     * What the document shows before its lines, in the order it is drawn: the company, the customer and the invoice a note
     * corrects.
     *
     * @return list<string>
     */
    private function parties(): array
    {
        $company = $this->shown->company;
        $customer = $this->shown->customer;
        $reference = $this->shown->reference;

        return array_values(array_filter([
            $company['legal_name'],
            $company['nit'],
            implode(' · ', array_filter([$company['address'], $company['city']])),
            implode(' · ', array_filter([$company['phone'], $company['email']])),
            $company['regime'],
            (string) __('delivery::pdf.bill_to'),
            $customer['name'],
            $customer['identification'],
            $customer['address'],
            $customer['city'],
            $customer['email'],
            $customer['phone'],
            ...($reference === null ? [] : [$reference['title'], $reference['invoice'], $reference['concept'], $reference['cufe_label'], $reference['cufe'], $reference['description']]),
        ], fn (?string $text): bool => $text !== null && $text !== ''));
    }

    /**
     * The title row of the lines on a page and the order of its titles, which is the one the cells of a line are drawn in;
     * null when the page has none.
     *
     * @return array{words: list<PdfWord>, order: list<string>}|null
     */
    private function titles(PdfText $page): ?array
    {
        $titles = [];

        foreach (self::COLUMNS as $column) {
            $titles[$column] = PdfText::compact((string) __("delivery::pdf.columns.{$column}"));
        }

        $length = strlen(implode('', $titles));

        for ($from = 0; ($place = $page->find($titles['position'], $from)) !== null; $from = $place + 1) {
            $order = self::order($page->stretch($place, $length), $titles);

            if ($order !== null) {
                return ['words' => $page->wordsOf($place, $length), 'order' => $order];
            }
        }

        return null;
    }

    /**
     * The order that makes a text out of parts, each of them once; null when they do not make it.
     *
     * @param  array<string, string>  $parts
     * @return list<string>|null
     */
    private static function order(string $text, array $parts): ?array
    {
        if ($parts === []) {
            return $text === '' ? [] : null;
        }

        foreach ($parts as $name => $part) {
            $rest = str_starts_with($text, $part) ? self::order(substr($text, strlen($part)), array_diff_key($parts, [$name => $part])) : null;

            if ($rest !== null) {
                return [$name, ...$rest];
            }
        }

        return null;
    }

    /**
     * The lines of the document, one after another: whole, each number on one line and none split between pages, with the
     * title row above them. Returns the place after the last one.
     *
     * @param  list<string>  $order
     * @param  list<array{words: list<PdfWord>, order: list<string>}|null>  $titles
     */
    private function lines(PdfText $body, int $place, array $order, array $titles): int
    {
        /** @var array<int, PdfWord> $firsts The first word of the lines of each page. */
        $firsts = [];

        foreach ($this->shown->lines as $line) {
            $cells = [];

            foreach ($order as $column) {
                $cells[$column] = $line[$column] ?? '';
            }

            $found = $body->find(implode('', $cells), $place);

            if ($found === null) {
                $missing = array_filter($cells, fn (string $cell): bool => $body->find($cell, $place) === null);

                foreach ($missing as $column => $cell) {
                    $this->fail(3, "line {$line['position']}, {$column} not whole: \"{$cell}\"");

                    if (in_array($column, ['quantity', 'unit_price', 'discount', 'total'], true)) {
                        $this->fail(4, "line {$line['position']}, {$column} not whole: \"{$cell}\"");
                    }
                }

                // The text of a cell may also be further down, in another line or in the totals.
                if ($missing === []) {
                    $this->fail(3, "line {$line['position']} not whole: \"".implode('", "', $cells).'"');
                }

                continue;
            }

            $words = $body->wordsOf($found, strlen(PdfText::compact(implode('', $cells))));
            $pages = array_values(array_unique(array_map(fn (PdfWord $word): int => $word->page, $words)));
            $place = $found;

            foreach ($cells as $column => $cell) {
                $this->numbers($body, $place, $cell, "line {$line['position']}, {$column}", $column === 'quantity');
                $place += strlen(PdfText::compact($cell));
            }

            if (count($pages) > 1) {
                $this->fail(5, "line {$line['position']} is split between the pages ".implode(' and ', $pages));
            }

            foreach ($words as $word) {
                if (! isset($firsts[$word->page]) || $word->top < $firsts[$word->page]->top) {
                    $firsts[$word->page] = $word;
                }
            }
        }

        foreach ($firsts as $page => $word) {
            $title = $titles[$page - 1] ?? null;

            if ($title === null) {
                $this->fail(5, "page {$page} has lines and not their title row");
            } elseif (max(0, ...array_map(fn (PdfWord $word): float => $word->bottom, $title['words'])) > $word->top + self::TOLERANCE) {
                $this->fail(5, "the title row of page {$page} is not above its lines");
            }
        }

        foreach (array_keys(array_filter($titles)) as $index) {
            if (! isset($firsts[$index + 1])) {
                $this->fail(5, 'page '.($index + 1).' has the title row and no lines under it');
            }
        }

        return $place;
    }

    /**
     * The summary, which follows the lines: whole, each number on one line, and on one page when it fits in the space given.
     * Its two columns are read apart, for each one goes on in the next page: the amount in words and the notes, on the left
     * half of the page, and the totals, on the right one.
     */
    private function summary(PdfText $left, PdfText $right, float $space): void
    {
        $words = [];
        $place = 0;

        foreach ([[__('delivery::pdf.in_words'), $this->shown->amountInWords], [__('delivery::pdf.notes'), $this->shown->notes]] as [$label, $text]) {
            if ($text === null) {
                continue;
            }

            $found = $left->find($label.$text, $place);

            if ($found === null) {
                $this->fail(8, "not whole: \"{$label}\", \"{$text}\"");

                continue;
            }

            $length = strlen(PdfText::compact($label.$text));
            $words = [...$words, ...$left->wordsOf($found, $length)];
            $place = $found + $length;
            $this->breaks($left, $place - strlen(PdfText::compact($text)), $text);
        }

        $place = 0;

        foreach ($this->shown->totals as $row) {
            $parts = [$row['label'], (string) $row['detail'], ($row['kind'] === 'deduction' ? '− ' : '').$row['value']];
            $found = $right->find(implode('', $parts), $place);

            if ($found === null) {
                $this->fail(8, 'not whole: "'.implode('", "', array_filter($parts)).'"');

                continue;
            }

            $words = [...$words, ...$right->wordsOf($found, strlen(PdfText::compact(implode('', $parts))))];
            $place = $found;

            foreach ($parts as $part) {
                $this->numbers($right, $place, $part, $row['label']);
                $place += strlen(PdfText::compact($part));
            }
        }

        $pages = [];

        foreach ($words as $word) {
            [$top, $bottom] = $pages[$word->page] ?? [$word->top, $word->bottom];
            $pages[$word->page] = [min($top, $word->top), max($bottom, $word->bottom)];
        }

        $height = array_sum(array_map(fn (array $ends): float => $ends[1] - $ends[0], $pages));

        if (count($pages) > 1 && $height <= $space) {
            $this->fail(8, sprintf('split between the pages %s, and its %.0f points fit in the %.0f of one', implode(' and ', array_keys($pages)), $height, $space));
        }
    }

    /** Rule 8, on a text found at a place: each of the lines it was written in starts a line of the PDF. */
    private function breaks(PdfText $body, int $place, string $text): void
    {
        $previous = null;

        foreach (preg_split('/\R/', $text) ?: [] as $line) {
            $length = strlen(PdfText::compact($line));
            $words = $body->wordsOf($place, $length);
            $place += $length;

            if ($words === []) {
                continue;
            }

            if ($previous !== null && $words[0]->page === $previous->page && $words[0]->top <= $previous->top + self::TOLERANCE) {
                $this->fail(8, 'does not start a line, as it was written: '.$words[0]->described());
            }

            $previous = $words[count($words) - 1];
        }
    }

    /**
     * Rule 4, on the numbers of a text found at a place: each one written as it is, its words one after another on one line.
     *
     * @param  bool  $plain  The whole text is a number with no symbol: a quantity, or the number of the document.
     */
    private function numbers(PdfText $body, int $place, string $text, string $name, bool $plain = false): void
    {
        preg_match_all(self::NUMBER, $text, $matches, PREG_OFFSET_CAPTURE);

        foreach ($plain ? [[$text, 0]] : $matches[0] as [$number, $offset]) {
            $words = $body->wordsOf($place + strlen(PdfText::compact(substr($text, 0, $offset))), strlen(PdfText::compact($number)));
            $written = implode(' ', array_map(fn (PdfWord $word): string => $word->text, $words));

            if ($written !== $number) {
                $this->fail(4, "{$name}: \"{$number}\" reads \"{$written}\"");

                continue;
            }

            foreach ($words as $index => $word) {
                $previous = $words[$index - 1] ?? $word;

                if ($word->page !== $previous->page || abs($word->top - $previous->top) > self::TOLERANCE || $word->left - $previous->right > $word->height()) {
                    $this->fail(4, "{$name}: \"{$number}\" is not on one line");

                    break;
                }
            }
        }
    }

    private function fail(int $rule, string $failure): void
    {
        $this->failures[$rule][] = $failure;
    }
}
