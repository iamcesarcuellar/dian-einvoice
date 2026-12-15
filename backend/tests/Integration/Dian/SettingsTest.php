<?php

namespace Tests\Integration\Dian;

use App\Modules\Dian\Models\DianSetting;
use App\Modules\Dian\Models\SigningCertificate;
use App\Modules\Dian\Services\SigningCertificates;
use App\Support\Keys\KeyStoreEntry;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use OpenSSLAsymmetricKey;
use OpenSSLCertificate;
use Tests\IntegrationTestCase;

/**
 * Settings → DIAN through the API: the software's identifiers and PIN, and the signing certificate.
 * The PIN and the certificate's key sign every document, so neither ever comes back in a response,
 * a PIN left out stays as it was, and the environment can only be habilitación (2).
 */
final class SettingsTest extends IntegrationTestCase
{
    public function test_the_dian_settings_keep_the_pin_until_a_new_one_is_sent_and_never_return_it(): void
    {
        $company = $this->company();
        $pin = $this->text(DianSetting::current()->software_pin);
        $api = $this->signedIn($company->user, $company);
        $changes = $this->taxpayerChanges($company);

        $shown = $api->getJson('/api/v1/dian-settings')
            ->assertOk()
            ->assertJsonPath('data.environment', 2)
            ->assertJsonPath('data.environment_name', 'Test (habilitación)')
            ->assertJsonPath('data.software_pin_set', true)
            ->assertJsonMissingPath('data.software_pin');
        $this->assertStringNotContainsString($pin, (string) $shown->getContent());

        // Without a PIN, or with a blank one, the stored PIN stays.
        $softwareId = (string) Str::uuid();
        $testSetId = (string) Str::uuid();
        $api->patchJson('/api/v1/dian-settings', ['software_id' => $softwareId, 'test_set_id' => " {$testSetId} "])
            ->assertOk()
            ->assertJsonPath('data.software_id', $softwareId)
            ->assertJsonPath('data.test_set_id', $testSetId)
            ->assertJsonPath('data.software_pin_set', true);
        $api->patchJson('/api/v1/dian-settings', ['software_pin' => '   '])->assertOk()->assertJsonPath('data.software_pin_set', true);
        $settings = DianSetting::current();
        $this->assertSame([$softwareId, $testSetId, $pin], [$settings->software_id, $settings->test_set_id, $settings->software_pin]);

        $newPin = Str::random(12);
        $changed = $api->patchJson('/api/v1/dian-settings', ['software_pin' => $newPin])->assertOk()->assertJsonMissingPath('data.software_pin');
        $this->assertStringNotContainsString($newPin, (string) $changed->getContent());
        $this->assertSame($newPin, DianSetting::current()->software_pin);
        $this->assertStringNotContainsString($newPin, $this->text(DB::table('dian_settings')->where('company_id', $company->company->id)->value('software_pin')));
        // Each saved change registers the company again with the simulator.
        $this->assertSame($changes + 3, $this->taxpayerChanges($company));

        $refusals = [
            'environment' => [['environment' => 1], 'Only the test environment (2) is available. Production is not part of this project.'],
            'software_id' => [['software_id' => 'not-a-uuid'], 'The software ID is the identifier the DIAN assigned, such as 56f2ae4e-9812-4fad-9255-08fcfcd5ccb0.'],
            'test_set_id' => [['test_set_id' => 'not-a-uuid'], 'The test set ID is the identifier the DIAN assigned to the habilitación test set.'],
            'software_pin' => [['software_pin' => 'pin with spaces'], 'The software PIN cannot contain spaces.'],
        ];

        foreach ($refusals as $field => [$change, $message]) {
            $api->patchJson('/api/v1/dian-settings', $change)->assertStatus(422)->assertJsonPath("errors.{$field}", [$message]);
        }

        $settings = DianSetting::current();
        $this->assertSame([2, $softwareId, $testSetId, $newPin], [$settings->environment->value, $settings->software_id, $settings->test_set_id, $settings->software_pin]);
        $this->assertSame($changes + 3, $this->taxpayerChanges($company));

        $api->patchJson('/api/v1/dian-settings', ['environment' => 2])->assertOk()->assertJsonPath('data.environment', 2);
    }

    public function test_a_certificate_is_uploaded_with_its_chain_refused_without_an_rsa_key_and_removed(): void
    {
        $company = $this->company();
        $generated = SigningCertificate::query()->firstOrFail();
        $password = Str::random(24);
        [$bundle, $leaf, $intermediate, $root] = $this->chainedBundle($password);
        $api = $this->signedIn($company->user, $company);
        $upload = fn (string $contents, string $with) => $api->post('/api/v1/dian-settings/certificate', ['file' => UploadedFile::fake()->createWithContent('signing.p12', $contents), 'password' => $with]);

        // The new certificate replaces the generated one, with its key, and only its metadata comes back.
        $uploaded = $upload($bundle, $password)
            ->assertCreated()
            ->assertJsonPath('data.subject', 'CN=Synthetic Signer, O=Synthetic Signer SAS, L=Medellín, ST=Antioquia, C=CO')
            ->assertJsonPath('data.issuer', 'CN=Synthetic Intermediate CA, O=Synthetic Test Authority, L=Medellín, ST=Antioquia, C=CO')
            ->assertJsonPath('data.fingerprint_sha256', openssl_x509_fingerprint($leaf, 'sha256'))
            ->assertJsonPath('data.status', 'valid')
            ->assertJsonPath('data.is_test', false);
        $this->assertStringNotContainsString($password, (string) $uploaded->getContent());

        $certificate = SigningCertificate::query()->sole();
        $this->assertSame($uploaded->json('data.id'), $certificate->id);
        $this->assertNull(KeyStoreEntry::query()->find($generated->key_reference));
        $this->assertSame([$certificate->key_reference], KeyStoreEntry::query()->pluck('id')->all());
        $this->assertStringNotContainsString($password, $this->text(DB::table('key_store_entries')->where('id', $certificate->key_reference)->value('payload')));

        // Its chain is read back from the issuer of the signing certificate up, whatever the bundle's order.
        $credentials = app(SigningCertificates::class)->credentials($certificate);
        $this->assertSame($this->fingerprints([$intermediate, $root]), $this->fingerprints($credentials->chainPems));

        // A bundle whose key is not RSA is refused, and the certificate stays.
        $api->post('/api/v1/dian-settings/certificate', ['file' => UploadedFile::fake()->createWithContent('signing.p12', $this->ellipticBundle($password)), 'password' => $password])
            ->assertStatus(422)
            ->assertJsonPath('errors.file', ['The private key must be an RSA key.']);
        $this->assertSame($certificate->id, SigningCertificate::query()->sole()->id);
        $this->assertSame([$certificate->key_reference], KeyStoreEntry::query()->pluck('id')->all());

        // Removed with its key; removing it again changes nothing.
        $api->deleteJson('/api/v1/dian-settings/certificate')->assertNoContent();
        $this->assertSame(0, SigningCertificate::query()->count());
        $this->assertSame(0, KeyStoreEntry::query()->count());
        $api->getJson('/api/v1/dian-settings/certificate')->assertOk()->assertJsonPath('data', null);
        $api->deleteJson('/api/v1/dian-settings/certificate')->assertNoContent();
    }

    /**
     * A PKCS#12 bundle whose signing certificate an intermediate authority issued, with the root's and
     * the intermediate's certificates, which read back in that order, the reverse of the chain. All
     * synthetic, made here.
     *
     * @return array{string, string, string, string} The bundle, and the PEM of the signing certificate, the intermediate and the root.
     */
    private function chainedBundle(string $password): array
    {
        $rootKey = $this->rsaKey();
        $root = $this->signed(['organizationName' => 'Synthetic Test Authority', 'commonName' => 'Synthetic Root CA'], $rootKey, null, $rootKey);
        $intermediateKey = $this->rsaKey();
        $intermediate = $this->signed(['organizationName' => 'Synthetic Test Authority', 'commonName' => 'Synthetic Intermediate CA'], $intermediateKey, $root, $rootKey);
        $leafKey = $this->rsaKey();
        $leaf = $this->signed(['organizationName' => 'Synthetic Signer SAS', 'commonName' => 'Synthetic Signer'], $leafKey, $intermediate, $intermediateKey);
        [$leafPem, $intermediatePem, $rootPem] = [$this->pem($leaf), $this->pem($intermediate), $this->pem($root)];

        $this->assertTrue(openssl_pkcs12_export($leaf, $bundle, $leafKey, $password, ['extracerts' => [$intermediatePem, $rootPem]]));
        $this->assertIsString($bundle);
        // OpenSSL reads the extra certificates back in the reverse order: the root first.
        $this->assertTrue(openssl_pkcs12_read($bundle, $parts, $password));
        $this->assertIsArray($parts);
        $this->assertSame($this->fingerprints([$rootPem, $intermediatePem]), $this->fingerprints(array_values(array_filter((array) ($parts['extracerts'] ?? []), is_string(...)))));

        return [$bundle, $leafPem, $intermediatePem, $rootPem];
    }

    /** A self-signed PKCS#12 bundle whose key is an elliptic curve key, not an RSA one. */
    private function ellipticBundle(string $password): string
    {
        $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        $this->assertNotFalse($key);
        $certificate = $this->signed(['commonName' => 'Synthetic Elliptic Signer'], $key, null, $key);
        $this->assertTrue(openssl_pkcs12_export($certificate, $bundle, $key, $password));
        $this->assertIsString($bundle);

        return $bundle;
    }

    private function rsaKey(): OpenSSLAsymmetricKey
    {
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $this->assertNotFalse($key);

        return $key;
    }

    /**
     * A certificate for the name and key, in Medellín, valid for a year, signed by the issuer's key;
     * self-signed without an issuer. The place is given whole, so OpenSSL adds none of its defaults.
     *
     * @param  array<string, string>  $name
     */
    private function signed(array $name, OpenSSLAsymmetricKey $key, ?OpenSSLCertificate $issuer, OpenSSLAsymmetricKey $issuerKey): OpenSSLCertificate
    {
        // openssl_csr_new() takes the key by reference.
        $requestKey = $key;
        $request = openssl_csr_new(['countryName' => 'CO', 'stateOrProvinceName' => 'Antioquia', 'localityName' => 'Medellín', ...$name], $requestKey, ['digest_alg' => 'sha256']);
        $this->assertNotFalse($request);
        $this->assertNotTrue($request);
        $certificate = openssl_csr_sign($request, $issuer, $issuerKey, 365, ['digest_alg' => 'sha256'], random_int(1, PHP_INT_MAX));
        $this->assertNotFalse($certificate);

        return $certificate;
    }

    private function pem(OpenSSLCertificate $certificate): string
    {
        $this->assertTrue(openssl_x509_export($certificate, $pem));
        $this->assertIsString($pem);

        return $pem;
    }

    /**
     * @param  list<string>  $certificates
     * @return list<string|false>
     */
    private function fingerprints(array $certificates): array
    {
        return array_map(fn (string $pem): string|false => openssl_x509_fingerprint($pem, 'sha256'), $certificates);
    }
}
