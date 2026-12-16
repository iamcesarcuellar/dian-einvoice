<?php

namespace Tests\Integration\Dian;

use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Dian\Simulator\DianSimulator;
use Tests\IntegrationTestCase;

/**
 * The local DIAN simulator as Settings → DIAN shows it to one company: the failure mode for the
 * requests of its NIT, set in the simulator itself, and the last requests the simulator received
 * from it. A mode set for the wrong NIT, or one that kept settings of another mode, would make the
 * simulator fail where nobody asked it to. Each test works on a synthetic NIT of its own, and
 * tearDown() makes the simulator forget it with its mode, even when the test fails.
 */
final class SimulatorTest extends IntegrationTestCase
{
    public function test_a_companys_failure_mode_is_set_in_the_simulator_applies_to_its_next_request_and_its_requests_are_listed(): void
    {
        $company = $this->company();
        $nit = $company->company->identification_number;
        $api = $this->signedIn($company->user, $company);

        $shown = $api->getJson('/api/v1/dian-simulator/mode')
            ->assertOk()
            ->assertJsonPath('data.mode.nit', $nit)
            ->assertJsonPath('data.mode.mode', 'normal')
            ->assertJsonPath('data.mode.scope', 'default')
            ->assertJsonPath('data.modes', DianSimulator::MODES);
        $codes = $shown->json('data.rules.*.code');
        $this->assertIsArray($codes);
        $this->assertContains('FAU02', $codes);

        // The mode keeps its own settings and its count, not those of another mode.
        $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'reject', 'rule' => 'FAU02', 'delay_ms' => 500, 'count' => 1])
            ->assertOk()
            ->assertJsonPath('data.mode.mode', 'reject')
            ->assertJsonPath('data.mode.rule', 'FAU02')
            ->assertJsonPath('data.mode.delay_ms', null)
            ->assertJsonPath('data.mode.remaining', 1)
            ->assertJsonPath('data.mode.scope', 'company');
        $mode = $this->simulator()->mode($nit);
        $this->assertSame(['reject', 'FAU02', null, 1], [$mode['mode'] ?? null, $mode['rule'] ?? null, $mode['delay_ms'] ?? null, $mode['remaining'] ?? null]);

        // The next document of this NIT is rejected with that rule, and the mode is used up.
        $invoice = $this->acceptedInvoice($company);
        $this->assertSame(ElectronicStatus::Rejected, $invoice->electronic_status);
        $this->assertContains('FAU02', array_column($invoice->dian_messages ?? [], 'rule'));
        $this->assertSame('default', $this->simulator()->mode($nit)['scope'] ?? null);

        // The one after it goes through, and the requests of this NIT come newest first.
        $accepted = $this->acceptedInvoice($company);
        $this->assertSame(ElectronicStatus::Accepted, $accepted->electronic_status);

        $requests = $api->getJson('/api/v1/dian-simulator/requests')
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.*.document', [$accepted->full_number, $invoice->full_number])
            ->assertJsonPath('data.*.operation', ['SendBillSync', 'SendBillSync'])
            ->assertJsonPath('data.*.nit', [$nit, $nit])
            ->assertJsonPath('data.*.mode', [null, 'reject']);
        // With the notification on the synthetic certificate that every document of the tests gets.
        $rules = $requests->json('data.1.rules');
        $this->assertIsArray($rules);
        $this->assertContains('FAU02', $rules);
        $api->getJson('/api/v1/dian-simulator/requests?limit=1')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.document', $accepted->full_number);

        $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'slow', 'delay_ms' => 1500, 'rule' => 'FAU02', 'count' => 2])
            ->assertOk()
            ->assertJsonPath('data.mode.mode', 'slow')
            ->assertJsonPath('data.mode.delay_ms', 1500)
            ->assertJsonPath('data.mode.rule', null)
            ->assertJsonPath('data.mode.remaining', 2);
        $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'intermittent', 'failure_rate' => 30])
            ->assertOk()
            ->assertJsonPath('data.mode.failure_rate', 30)
            ->assertJsonPath('data.mode.remaining', null);
        // Back to normal, which takes no count.
        $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'normal', 'count' => 3])
            ->assertOk()
            ->assertJsonPath('data.mode.mode', 'normal')
            ->assertJsonPath('data.mode.scope', 'default');

        $refusals = [
            'rule' => [['mode' => 'reject', 'rule' => 'XYZ99'], 'The local simulator does not implement this rule.'],
            'delay_ms' => [['mode' => 'slow', 'delay_ms' => 50], null],
            'failure_rate' => [['mode' => 'intermittent'], null],
            'mode' => [['mode' => 'sideways'], null],
        ];

        foreach ($refusals as $field => [$change, $message]) {
            $refused = $api->putJson('/api/v1/dian-simulator/mode', $change)->assertStatus(422)->assertJsonValidationErrors([$field]);

            if ($message !== null) {
                $refused->assertJsonPath("errors.{$field}", [$message]);
            }
        }

        $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'reject'])->assertStatus(422)->assertJsonValidationErrors(['rule']);
        $api->getJson('/api/v1/dian-simulator/requests?limit=500')->assertStatus(422)->assertJsonValidationErrors(['limit']);
        $this->assertSame(['normal', 'default'], [$this->simulator()->mode($nit)['mode'] ?? null, $this->simulator()->mode($nit)['scope'] ?? null]);
    }

    public function test_a_reject_mode_takes_only_a_rule_the_simulator_can_force(): void
    {
        $company = $this->company();
        $nit = $company->company->identification_number;
        $api = $this->signedIn($company->user, $company);

        // The rules the API offers, each with its kind. A rejection rule rejects the document. A
        // notification, such as ZD05, rejects nothing, so the simulator cannot force it.
        $rules = $api->getJson('/api/v1/dian-simulator/mode')->assertOk()->json('data.rules');
        $this->assertIsArray($rules);
        [$rejections, $notifications] = [[], []];

        foreach ($rules as $rule) {
            $this->assertIsArray($rule);
            [$code, $kind] = [$rule['code'] ?? null, $rule['kind'] ?? null];
            $this->assertIsString($code);
            $this->assertContains($kind, ['rejection', 'notification']);

            if ($kind === 'rejection') {
                $rejections[] = $code;
            } else {
                $notifications[] = $code;
            }
        }

        $this->assertContains('ZD05', $notifications);

        foreach ($notifications as $code) {
            $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'reject', 'rule' => $code])
                ->assertStatus(422)
                ->assertJsonPath('errors.rule', ['The local simulator can only force a rejection rule, and this one is a notification.']);
        }

        $this->assertSame(['normal', 'default'], [$this->simulator()->mode($nit)['mode'] ?? null, $this->simulator()->mode($nit)['scope'] ?? null]);

        // Every rejection rule it offers can still be forced.
        foreach ($rejections as $code) {
            $api->putJson('/api/v1/dian-simulator/mode', ['mode' => 'reject', 'rule' => $code])
                ->assertOk()
                ->assertJsonPath('data.mode.rule', $code);
        }
    }

    public function test_a_simulator_that_does_not_respond_gives_503_and_its_mode_does_not_change(): void
    {
        $company = $this->company();
        $nit = $company->company->identification_number;
        $simulator = $this->simulator();
        $api = $this->signedIn($company->user, $company);

        // A simulator at a port where nothing listens, for this test only; the real one is back
        // before tearDown(), even when the test fails.
        $this->app->instance(DianSimulator::class, new DianSimulator('http://127.0.0.1:9', 'no-token', 1.0));

        try {
            foreach ([['GET', 'mode'], ['PUT', 'mode'], ['GET', 'requests']] as [$method, $path]) {
                $api->json($method, "/api/v1/dian-simulator/{$path}", $method === 'PUT' ? ['mode' => 'error_500'] : [])
                    ->assertStatus(503)
                    ->assertJsonPath('detail', 'The local DIAN simulator is not responding. Start it with make up.');
            }
        } finally {
            $this->app->instance(DianSimulator::class, $simulator);
        }

        $this->assertSame(['normal', 'default'], [$this->simulator()->mode($nit)['mode'] ?? null, $this->simulator()->mode($nit)['scope'] ?? null]);
    }
}
