<?php

namespace Tests\Integration\Delivery;

use App\Modules\Identity\Enums\Role;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\IntegrationTestCase;

/**
 * The local development mailbox as Settings → DIAN shows it: the address of its web interface,
 * whether it responds, how many emails it holds and its version. The tests do not start the mailbox,
 * so each one fakes its API; showing the card only reads it and never deletes an email.
 */
final class LocalMailboxTest extends IntegrationTestCase
{
    public function test_the_card_shows_the_mailbox_address_how_many_emails_it_holds_and_its_version_to_owners_and_admins(): void
    {
        $company = $this->company();
        $api = $this->text(config('delivery.mailbox.api_url'));
        Http::fake([
            "{$api}/api/v1/messages*" => Http::response(['total' => 3, 'count' => 1, 'messages' => [['ID' => 'synthetic-1']]]),
            "{$api}/api/v1/info" => Http::response(['Version' => 'v1.0.0-synthetic']),
        ]);
        $shown = ['data' => ['url' => config('delivery.mailbox.url'), 'reachable' => true, 'messages' => 3, 'version' => 'v1.0.0-synthetic']];

        $this->signedIn($company->user, $company)->getJson('/api/v1/local-mailbox')->assertOk()->assertExactJson($shown);
        $this->signedIn($this->member($company, Role::Admin), $company)->getJson('/api/v1/local-mailbox')->assertOk()->assertExactJson($shown);

        // Two reads for each card, and no email deleted.
        Http::assertSentCount(4);
        Http::assertSent(fn (Request $request): bool => $request->method() === 'GET' && $request->url() === "{$api}/api/v1/messages?limit=1");
        Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');

        // Members do not see it, and the mailbox is not asked.
        $this->signedIn($this->member($company, Role::Member), $company)->getJson('/api/v1/local-mailbox')->assertForbidden();
        Http::assertSentCount(4);
    }

    public function test_a_mailbox_that_does_not_respond_or_returns_an_error_shows_as_unreachable(): void
    {
        $company = $this->company();
        $api = $this->text(config('delivery.mailbox.api_url'));
        // First the connection fails, then the mailbox returns HTTP 500.
        Http::fake(["{$api}/*" => Http::sequence()->pushFailedConnection()->push(['error' => 'synthetic failure'], 500)]);
        $unreachable = ['data' => ['url' => config('delivery.mailbox.url'), 'reachable' => false, 'messages' => null, 'version' => null]];
        $owner = $this->signedIn($company->user, $company);

        $owner->getJson('/api/v1/local-mailbox')->assertOk()->assertExactJson($unreachable);
        $owner->getJson('/api/v1/local-mailbox')->assertOk()->assertExactJson($unreachable);

        // Each card stops at the first read that fails.
        Http::assertSentCount(2);
        Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
    }
}
