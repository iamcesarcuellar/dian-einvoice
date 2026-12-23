<?php

namespace Tests\Support;

/**
 * Words of a PDF in the order it draws them, searched as one text without spaces and in lower case: a text that wraps, or
 * a long word broken between two lines, is still whole in it, and the labels the template writes in capitals are found
 * too. Places in it are offsets of that text.
 */
final class PdfText
{
    private readonly string $text;

    /** @var list<int> Where each word starts. */
    private readonly array $starts;

    /**
     * @param  list<PdfWord>  $words
     */
    public function __construct(public readonly array $words)
    {
        $text = '';
        $starts = [];

        foreach ($words as $word) {
            $starts[] = strlen($text);
            $text .= self::compact($word->text);
        }

        $this->text = $text;
        $this->starts = $starts;
    }

    /** A text without its spaces, the ones that never break included, in lower case. */
    public static function compact(string $text): string
    {
        return mb_strtolower(preg_replace('/[\s\x{A0}\x{202F}]+/u', '', $text) ?? $text);
    }

    public function length(): int
    {
        return strlen($this->text);
    }

    /** Where the text is whole, from a place on; null when it is not. */
    public function find(string $text, int $from = 0): ?int
    {
        $place = strpos($this->text, self::compact($text), min($from, $this->length()));

        return $place === false ? null : $place;
    }

    /** The compact text of a stretch. */
    public function stretch(int $from, int $length): string
    {
        return substr($this->text, $from, $length);
    }

    /**
     * The words of a stretch, a word the stretch only holds a part of included.
     *
     * @return list<PdfWord>
     */
    public function wordsOf(int $from, int $length): array
    {
        if ($length <= 0) {
            return [];
        }

        // The last word that starts at the place or before it.
        [$low, $high] = [0, count($this->starts) - 1];

        while ($low < $high) {
            $middle = intdiv($low + $high + 1, 2);
            [$low, $high] = $this->starts[$middle] <= $from ? [$middle, $high] : [$low, $middle - 1];
        }

        $words = [];

        for ($index = $low; $index < count($this->starts) && $this->starts[$index] < $from + $length; $index++) {
            $words[] = $this->words[$index];
        }

        return $words;
    }

    /**
     * The words a text takes, and the text that is left without them; null when the text is not whole.
     *
     * @return array{list<PdfWord>, self}|null
     */
    public function take(string $text): ?array
    {
        $place = $this->find($text);

        return $place === null ? null : $this->split($place, strlen(self::compact($text)));
    }

    /**
     * The words the text ends with, and the text that is left without them; null when it ends with another text.
     *
     * @return array{list<PdfWord>, self}|null
     */
    public function takeEnd(string $text): ?array
    {
        $length = strlen(self::compact($text));

        return str_ends_with($this->text, self::compact($text)) ? $this->split($this->length() - $length, $length) : null;
    }

    /**
     * @return array{list<PdfWord>, self}
     */
    private function split(int $from, int $length): array
    {
        $words = $this->wordsOf($from, $length);
        $taken = array_flip(array_map(spl_object_id(...), $words));

        return [$words, new self(array_values(array_filter($this->words, fn (PdfWord $word): bool => ! isset($taken[spl_object_id($word)]))))];
    }
}
