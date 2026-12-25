<?php

namespace App\Modules\Developers\Idempotency;

/**
 * The fingerprint an Idempotency-Key is kept with: SHA-256 of the method, the path and the body,
 * a JSON body in a canonical form (objects with their keys sorted at every level, lists in their
 * order, no spacing), so the same request written another way is still the same request. An upload
 * counts by its fields and by the digests of its files. Pure PHP.
 */
final class IdempotencyFingerprint
{
    public static function of(string $method, string $path, string $content): string
    {
        $decoded = json_decode($content, true);
        $body = json_last_error() === JSON_ERROR_NONE && $content !== ''
            ? json_encode(self::canonical($decoded), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
            : $content;

        return hash('sha256', $method."\n".$path."\n".$body);
    }

    /**
     * The fingerprint of a request with files. Its fields are serialized, not written as JSON, which
     * would not take a value that is not UTF-8, such as a password typed in another encoding.
     *
     * @param  array<mixed>  $fields  Each field with its value.
     * @param  array<mixed>  $files  Each file's field, with the SHA-256 of the file's content.
     */
    public static function ofUpload(string $method, string $path, array $fields, array $files): string
    {
        return hash('sha256', $method."\n".$path."\n".serialize([self::canonical($fields), self::canonical($files)]));
    }

    private static function canonical(mixed $value): mixed
    {
        if (! is_array($value)) {
            return $value;
        }

        $value = array_map(self::canonical(...), $value);

        if (! array_is_list($value)) {
            ksort($value, SORT_STRING);
        }

        return $value;
    }
}
