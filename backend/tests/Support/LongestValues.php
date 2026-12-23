<?php

namespace Tests\Support;

/**
 * The longest values the API accepts for what the PDF of a document shows. Each constant is the limit of a rule, named with
 * its file (in backend/app/Modules), and each text made here is exactly as long as its limit. What is one word, such as an
 * email or a code, has no spaces; what is a sentence has spaces and, among its words, one that is longer than the boxes of
 * the PDF. All the words are invented.
 */
final class LongestValues
{
    /** legal_name of a company and of a customer: Identity/Http/Requests/CompanyRules.php and Catalog/Http/Requests/ContactRequest.php. */
    public const int LEGAL_NAME = 200;

    /** address, in the same two files. */
    public const int ADDRESS = 200;

    /** phone, in the same two files. */
    public const int PHONE = 30;

    /**
     * identification_number of a company, a NIT, in digits. Identity/Http/Requests/CompanyRules.php takes 15, but the local
     * simulator rejects the documents of a company whose NIT has more than 10: the name of the file it receives has ten
     * digits for it (annex 1.9, section 6.5.8; simulator/src/server.ts).
     */
    public const int NIT = 10;

    /** identification_number of a customer that is not a NIT, in letters and digits: Catalog/Http/Requests/ContactRequest.php. */
    public const int IDENTIFICATION = 20;

    /**
     * email, in the same two files. Their rules take 255 characters, but app/Rules/DeliverableEmail.php applies PHP's
     * FILTER_VALIDATE_EMAIL, which takes 254, 64 of them before the @.
     */
    public const int EMAIL = 254;

    private const int EMAIL_NAME = 64;

    /** A label of the domain of an email: FILTER_VALIDATE_EMAIL takes 63 characters, and Laravel's email rule 62 after the first. */
    private const int EMAIL_LABEL = 62;

    /** name of a tax and of a withholding: Catalog/Http/Requests/RateRequest.php. */
    public const int RATE_NAME = 100;

    /** resolution_number: Billing/Http/Requests/NumberTemplateRequest.php. */
    public const int RESOLUTION = 30;

    /** prefix, of 1 to 4 capital letters or digits, in the same file: the widest letter. */
    public const string PREFIX = 'WWWW';

    /** from_number, to_number and next_number, in the same file (MAX_NUMBER). */
    public const int NUMBER = 9_999_999_999;

    /** lines of a document (MAX_LINES): Billing/Http/Requests/DocumentRequest.php. */
    public const int LINES = 200;

    /** lines.*.code, in the same file. */
    public const int CODE = 50;

    /** lines.*.description, in the same file. */
    public const int DESCRIPTION = 500;

    /** notes, in the same file. */
    public const int NOTES = 2000;

    /** reason_text of a note, in the same file. */
    public const int REASON = 5000;

    /** lines.*.quantity and lines.*.unit_price, in the same file: DecimalString(12, 6). */
    public const string DECIMAL = '999999999999.999999';

    /** DECIMAL as the PDF writes it. */
    public const string DECIMAL_WRITTEN = '999.999.999.999,999999';

    /**
     * lines.*.discount_rate, in the same file, and rate of a tax or a withholding, in Catalog/Http/Requests/RateRequest.php:
     * DecimalString(3, 4, max: '100'). 100 is larger, but 99.9999 is wider.
     */
    public const string PERCENT = '99.9999';

    /** PERCENT as the PDF writes it. */
    public const string PERCENT_WRITTEN = '99,9999 %';

    /** rate of a ReteICA withholding, which takes three decimals: Catalog/Http/Requests/RateRequest.php. */
    public const string PER_THOUSAND = '99.999';

    /** PER_THOUSAND as the PDF writes it, per thousand. */
    public const string PER_THOUSAND_WRITTEN = '999,99 ‰';

    /** The largest amount a document can carry: its columns are decimal(18, 2), in the migration 2026_11_17_200002 of Billing. */
    public const string AMOUNT = '9999999999999999.99';

    /** AMOUNT as the PDF writes it. */
    public const string AMOUNT_WRITTEN = '$ 9.999.999.999.999.999,99';

    private const string WORDS = 'lórem ípsum dólor sit ámet consectétur adipíscing élit sed do eiúsmod témpor incidídunt ut labóre et dolóre mágna aliqúa múñera ';

    private const string LETTERS = 'lóremípsumdólorsitámetconsectéturadipíscingélitseddoeiúsmodtémporincidíduntutlabóreetdolóremágnaaliqúamúñera';

    /** The longest word of a sentence, wider than any box of the PDF at the size of its text. */
    private const int LONG_WORD = 130;

    /**
     * A sentence of exactly the length given that starts with the words given: one long word, which takes half of a short
     * sentence, and invented words up to the end.
     */
    public static function sentence(string $start, int $length): string
    {
        $long = mb_substr(str_repeat(self::LETTERS, 2), 0, min(self::LONG_WORD, intdiv($length, 2)));
        $text = mb_substr($start.' '.$long.' '.str_repeat(self::WORDS, intdiv($length, mb_strlen(self::WORDS)) + 1), 0, $length);

        return str_ends_with($text, ' ') ? mb_substr($text, 0, -1).'a' : $text;
    }

    /**
     * A sentence of exactly the length given in the widest letter, in words of the size given; the first one starts with the
     * word given.
     */
    public static function widest(string $start, int $length, int $size = 10): string
    {
        $text = substr(str_pad($start, $size, 'W').str_repeat(' '.str_repeat('W', $size), intdiv($length, $size + 1) + 1), 0, $length);

        return str_ends_with($text, ' ') ? substr($text, 0, -1).'W' : $text;
    }

    /** One word of exactly the length given, in capital letters and digits, that starts with the word given. */
    public static function code(string $start, int $length): string
    {
        return substr($start.str_repeat('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', intdiv($length, 36) + 1), 0, $length);
    }

    /** Exactly the digits given, starting with the ones given. */
    public static function digits(string $start, int $length): string
    {
        return substr($start.str_repeat('0123456789', intdiv($length, 10) + 1), 0, $length);
    }

    /** An email of exactly EMAIL characters: 64 before the @, and labels of the letters given before the domain of the examples. */
    public static function email(string $start, string $letters = 'loremipsumdolorsitametconsecteturadipiscingelitseddoeiusmodtemporincididunt'): string
    {
        $letters = str_repeat($letters, self::EMAIL_NAME);
        $name = substr($start.$letters, 0, self::EMAIL_NAME);
        $domain = '.example.com';
        $left = self::EMAIL - strlen($name.'@'.$domain);
        $labels = [];

        while ($left > 0) {
            $labels[] = substr($letters, 0, min(self::EMAIL_LABEL, $left));
            // The label and the dot before the next one.
            $left -= self::EMAIL_LABEL + 1;
        }

        return $name.'@'.implode('.', $labels).$domain;
    }

    /** Notes of exactly NOTES characters in as many lines as they take with a character in each: 1,000, the last one of two. */
    public static function shortLines(): string
    {
        $lines = implode("\n", str_split(self::code('', intdiv(self::NOTES, 2))));

        return $lines.str_repeat('Z', self::NOTES - strlen($lines));
    }
}
