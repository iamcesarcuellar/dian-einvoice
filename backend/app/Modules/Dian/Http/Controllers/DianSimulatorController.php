<?php

namespace App\Modules\Dian\Http\Controllers;

use App\Modules\Dian\Http\Requests\SimulatorModeRequest;
use App\Modules\Dian\Simulator\DianSimulator;
use App\Modules\Dian\Simulator\SimulatorUnavailable;
use App\Modules\Identity\Tenancy\CurrentCompany;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;

/**
 * The local DIAN simulator, a development tool, as seen by one company: the failure mode that
 * applies to the requests of its NIT and the recent requests it received from it. The browser
 * never talks to the simulator; only this API does. Owners and admins only.
 */
final class DianSimulatorController
{
    public function __construct(
        private readonly DianSimulator $simulator,
        private readonly CurrentCompany $currentCompany,
    ) {}

    /**
     * The current failure mode of the company, the modes available and the simulator's rules, each with
     * its kind: a reject mode can only force a rejection rule.
     */
    public function mode(): JsonResponse
    {
        return $this->answer(fn (): array => [
            'mode' => $this->simulator->mode($this->nit()),
            'modes' => DianSimulator::MODES,
            'rules' => $this->simulator->rules(),
        ]);
    }

    /**
     * Change the failure mode for the requests of the company: normal; reject, with a rejection rule;
     * no response; error 500; slow, with a delay in milliseconds; or intermittent, with a failure
     * percentage. count limits it to the next N requests; without it the mode stays until changed.
     */
    public function updateMode(SimulatorModeRequest $request): JsonResponse
    {
        return $this->answer(function () use ($request): array {
            $mode = $request->mode();

            if ($mode['mode'] === 'reject') {
                $this->checkRule((string) $mode['rule']);
            }

            return ['mode' => $this->simulator->setMode($this->nit(), $mode)];
        });
    }

    /**
     * A reject mode forces its rule on the company's next documents, so the rule must be one of the
     * rules mode() offers, and a rejection rule. A notification, such as ZD05, rejects no document,
     * and the simulator refuses to force it.
     */
    private function checkRule(string $code): void
    {
        $rule = Arr::first($this->simulator->rules(), fn (array $rule): bool => ($rule['code'] ?? null) === $code);

        if ($rule === null) {
            throw ValidationException::withMessages(['rule' => [__('dian::errors.unknown_rule')]]);
        }

        if (($rule['kind'] ?? null) !== 'rejection') {
            throw ValidationException::withMessages(['rule' => [__('dian::errors.unforceable_rule')]]);
        }
    }

    /**
     * The last requests the simulator received from the company, newest first: time, operation,
     * document, result and duration. ?limit= up to 200, 50 by default.
     */
    public function requests(Request $request): JsonResponse
    {
        $request->validate(['limit' => ['sometimes', 'integer', 'min:1', 'max:200']]);
        $limit = $request->integer('limit', 50);

        return $this->answer(fn (): array => $this->simulator->requests($this->nit(), $limit));
    }

    private function nit(): string
    {
        return $this->currentCompany->company()->identification_number;
    }

    /**
     * @param  Closure(): array<mixed>  $callback
     */
    private function answer(Closure $callback): JsonResponse
    {
        try {
            return response()->json(['data' => $callback()]);
        } catch (SimulatorUnavailable $exception) {
            throw new ServiceUnavailableHttpException(null, __('dian::errors.simulator_down'), $exception);
        }
    }
}
