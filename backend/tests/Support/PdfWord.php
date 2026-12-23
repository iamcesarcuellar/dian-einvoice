<?php

namespace Tests\Support;

/** A word poppler reads in a PDF: its text, its page, from 1 on, and its box, in points from the page's top left corner. */
final readonly class PdfWord
{
    public function __construct(
        public string $text,
        public int $page,
        public float $left,
        public float $top,
        public float $right,
        public float $bottom,
    ) {}

    public function height(): float
    {
        return $this->bottom - $this->top;
    }

    /** The word and where it is, as the failures of the measure name it. */
    public function described(): string
    {
        return sprintf('"%s" (page %d, x %.1f to %.1f, y %.1f to %.1f)', $this->text, $this->page, $this->left, $this->right, $this->top, $this->bottom);
    }
}
