<?php

namespace App\Modules\Developers\Http\Middleware;

use App\Http\ProblemDetails;
use App\Modules\Developers\Idempotency\IdempotencyFingerprint;
use App\Modules\Developers\Idempotency\IdempotencyStore;
use App\Modules\Identity\Tenancy\CurrentCompany;
use Closure;
use Illuminate\Database\ConcurrencyErrorDetector;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response as HttpResponse;
use Illuminate\Support\Facades\DB;
use LogicException;
use RuntimeException;
use stdClass;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\HttpFoundation\InputBag;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Throwable;

/**
 * Idempotency-Key on any POST that names its company, optional, per company, except for the routes
 * whose response carries a secret, which opt out of it (the Developers module's routes.php). The
 * first request reserves the key, runs and keeps its answer (status and body) for 24 hours with a
 * fingerprint of the request: method, path and body (JSON compared by content, not by spacing or key
 * order; an upload by its fields and the content of its files). Then:
 *
 * - the same key with the same request gets the kept answer, with Idempotent-Replayed: true, and
 *   nothing runs again;
 * - the same key with another request answers 422;
 * - the same key while the first request is still running answers 409.
 *
 * The request runs inside one database transaction that holds the row of its key and ends by
 * writing the answer into it: what the request changed and the completed key are committed
 * together. When the database ends that transaction for a deadlock, the whole request runs again in
 * a new one, up to five attempts in all: its route finds its models and validates its input again,
 * and the key keeps the answer of the attempt that ends. A request that dies before its commit
 * leaves nothing behind but the row, which the next request with the key takes over; one that
 * answers 5xx is rolled back, the key is freed and the request can be tried again. Alias
 * "idempotency".
 */
final class HandleIdempotency
{
    public const string HEADER = 'Idempotency-Key';

    public const string REPLAYED = 'Idempotent-Replayed';

    /** Attempts when the database reports a deadlock, as many as an issue without a key has. */
    private const int ATTEMPTS = 5;

    /**
     * Routes that call another service before their commit, which each attempt would call again: the
     * key store asks KMS for the key that encrypts a new signing certificate, in the emulated cloud
     * and in production. They have one attempt.
     */
    private const array RUN_ONCE = ['dian-settings.certificate.store', 'dian-settings.certificate.test'];

    /** In the attributes of a request while it runs: the attempts it still has after this one. */
    private const string ATTEMPTS_LEFT = 'idempotency.attempts_left';

    public function __construct(
        private readonly IdempotencyStore $store,
        private readonly CurrentCompany $currentCompany,
    ) {}

    /**
     * @param  Closure(Request): Response  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->method() !== 'POST' || ! $request->headers->has(self::HEADER)) {
            return $next($request);
        }

        $key = trim((string) $request->headers->get(self::HEADER));

        if ($key === '' || strlen($key) > 255 || preg_match('/[^\x21-\x7E]/', $key) === 1) {
            throw new BadRequestHttpException(__('developers::errors.idempotency_key'));
        }

        [$outcome, $row] = $this->store->reserve($this->currentCompany->id(), $key, $this->fingerprint($request), $request->method(), $request->getPathInfo());

        return match ($outcome) {
            'mismatch' => ProblemDetails::response(422, __('developers::errors.idempotency_mismatch')),
            'in_progress' => $this->inProgress(),
            'replay' => $this->replay($row ?? throw new LogicException('A kept answer has its stored row.')),
            default => $this->run($request, $next, $this->reservedId($row)),
        };
    }

    /**
     * Whether the request runs again after this error. The pipeline of its route reports an error
     * before the request gets back here, and this one is not the end of it (bootstrap/app.php).
     */
    public static function runsAgain(Request $request, Throwable $error): bool
    {
        return $request->attributes->getInt(self::ATTEMPTS_LEFT) > 0 && (new ConcurrencyErrorDetector)->causedByConcurrencyError($error);
    }

    /**
     * The fingerprint of the request, from its body as it came. PHP takes the body of an upload apart
     * and leaves it empty, so a request with files counts by its fields and by the SHA-256 of each file.
     */
    private function fingerprint(Request $request): string
    {
        return $request->files->count() === 0
            ? IdempotencyFingerprint::of($request->method(), $request->getPathInfo(), (string) $request->getContent())
            : IdempotencyFingerprint::ofUpload($request->method(), $request->getPathInfo(), $request->request->all(), $this->digests($request->files->all()));
    }

    /**
     * The files of a request, each as the SHA-256 of its content, or as its error when it did not
     * arrive whole, which the rules of the route refuse.
     *
     * @param  array<mixed>  $files
     * @return array<mixed>
     */
    private function digests(array $files): array
    {
        return array_map(fn (mixed $file): mixed => match (true) {
            is_array($file) => $this->digests($file),
            $file instanceof UploadedFile => $file->isValid() ? hash_file('sha256', $file->getPathname()) : $file->getError(),
            default => null,
        }, $files);
    }

    /**
     * Runs the request in one transaction with the row of its key locked, and commits its effect
     * with the answer, or nothing. A deadlock makes the transaction run again, by the same rule as
     * that of an issue, and the key is held meanwhile.
     *
     * @param  Closure(Request): Response  $next
     */
    private function run(Request $request, Closure $next, string $id): Response
    {
        if (! $this->store->hold($id)) {
            return $this->inProgress();
        }

        $attempts = $request->routeIs(...self::RUN_ONCE) ? 1 : self::ATTEMPTS;
        $left = $attempts;
        $json = $request->isJson() ? $request->json()->all() : null;
        $failed = null;

        try {
            return DB::transaction(function () use ($request, $next, $id, $json, &$left, &$failed): Response {
                $left--;
                $failed = null;
                $claim = $this->store->claim($id);

                if ($claim !== 'claimed') {
                    $row = $claim === 'completed' ? $this->store->find($id) : null;

                    return $row !== null ? $this->replay($row) : $this->inProgress();
                }

                $this->startOver($request, $json);
                $response = $this->attempt($request, $next, $left);

                if ($response->getStatusCode() >= 500) {
                    $failed = $response;

                    throw $this->error($response);
                }

                $this->store->complete($id, $response);

                return $response;
            }, $attempts);
        } catch (Throwable $exception) {
            // A server error: nothing the request did stays, and the key can be used again.
            $this->store->release($id);

            return $failed ?? throw $exception;
        } finally {
            $this->store->letGo($id);
        }
    }

    /**
     * @param  Closure(Request): Response  $next
     */
    private function attempt(Request $request, Closure $next, int $left): Response
    {
        $request->attributes->set(self::ATTEMPTS_LEFT, $left);

        try {
            return $next($request);
        } finally {
            $request->attributes->remove(self::ATTEMPTS_LEFT);
        }
    }

    /**
     * The request as it came, whatever a reverted attempt left in memory: the route finds its models
     * again, with a new controller, and the input is not the one its rules had prepared (a form
     * request shares the JSON of the request it is made from).
     *
     * @param  array<string, mixed>|null  $json
     */
    private function startOver(Request $request, ?array $json): void
    {
        $request->route()?->bind($request)->flushController();

        if ($json !== null) {
            $request->setJson(new InputBag($json));
        }
    }

    /** What a request answered 5xx for: the pipeline of its route keeps it with the answer. */
    private function error(Response $response): Throwable
    {
        $error = $response instanceof JsonResponse || $response instanceof HttpResponse ? $response->exception : null;

        return $error ?? new RuntimeException("The request answered {$response->getStatusCode()}.");
    }

    private function inProgress(): Response
    {
        return ProblemDetails::response(409, __('developers::errors.idempotency_running'));
    }

    /** The id of the row a reservation stored; the columns of a row read as text. */
    private function reservedId(?stdClass $row): string
    {
        $id = $row?->id;

        return is_string($id) ? $id : throw new LogicException('A reserved Idempotency-Key has its stored row.');
    }

    private function replay(stdClass $row): Response
    {
        $stored = $row->response_headers ?? null;
        $headers = is_string($stored) ? json_decode($stored, true) : [];
        $body = $row->response_body ?? null;
        $status = $row->response_status ?? null;

        return new HttpResponse(
            is_string($body) ? $body : '',
            is_numeric($status) ? (int) $status : 0,
            [...(is_array($headers) ? $headers : []), self::REPLAYED => 'true'],
        );
    }
}
