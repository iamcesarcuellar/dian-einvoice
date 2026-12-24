<?php

namespace Tests\Support;

use App\Modules\Catalog\Models\Contact;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use RuntimeException;

/**
 * The controller of a synthetic route, for the test of a request that runs again. Each attempt keeps what it found and then
 * changes it: the input, the contact of the route and the controller itself. The first attempt ends in a deadlock.
 */
final class SpoilsItsRequest
{
    public const string DEADLOCK = 'SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction';

    /** @var list<array{array<array-key, mixed>, string, int}> The input, the contact's name and the calls of the controller. */
    public static array $found = [];

    private int $calls = 0;

    public function __invoke(Request $request, Contact $contact): JsonResponse
    {
        self::$found[] = [$request->all(), $contact->legal_name, ++$this->calls];
        $attempt = count(self::$found);
        $request->merge(['note' => "Changed by attempt {$attempt}"]);
        $contact->fill(['legal_name' => "Changed by attempt {$attempt}"])->save();

        return $attempt === 1 ? throw new RuntimeException(self::DEADLOCK) : new JsonResponse(['data' => ['attempt' => $attempt]]);
    }
}
