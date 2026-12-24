<?php

namespace App\Modules\Billing\Domain;

use Brick\Math\BigDecimal;

/**
 * The largest amount the database keeps: every amount is stored in a decimal(18, 2) column. The values of a request keep
 * to limits of their own, but what the server calculates from them can come to more, so it is checked here before it is
 * stored or returned.
 */
final class AmountLimit
{
    public const string LARGEST = '9999999999999999.99';

    /** Whether an amount fits, by its absolute value: a net to receive or a balance can be negative. */
    public static function fits(BigDecimal $amount): bool
    {
        return $amount->abs()->isLessThanOrEqualTo(self::LARGEST);
    }
}
