<?php

namespace App\Modules\Delivery\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * The one check of an email address the delivery sends to: the customer's address, the reply-to
 * address of the company and the address of a send again. The delivery applies it to what it reads,
 * and the API to what it takes, so an address the API takes is one the delivery uses. A refused
 * address gets the email field's own message.
 */
final class DeliverableEmail implements ValidationRule
{
    /** The address, trimmed, when the delivery sends to it; null otherwise. */
    public static function address(mixed $value): ?string
    {
        $email = is_string($value) ? trim($value) : '';

        return $email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) !== false ? $email : null;
    }

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (self::address($value) === null) {
            $fail(__('validation.email'));
        }
    }
}
