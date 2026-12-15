# 9. Ports and adapters

**English** · [Español](../es/adr/0009-ports-and-adapters.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

The backend runs in the local stack, with a disk and Redis, and in the emulated cloud, as Lambda functions with S3, KMS, SNS, SQS and DynamoDB. The DIAN is always the local simulator, over SOAP. The business code must not change between them.

## Considered options

1. Ports and adapters: an interface the application defines for each dependency, with an adapter for each place, chosen by configuration.
2. The AWS SDK in the business code, and the emulator under the local stack.
3. The framework's own drivers for every dependency.

## Decision

Option 1. Four ports have a local and an AWS adapter, which [`config/adapters.php`](../../backend/config/adapters.php) chooses: [`DocumentStorage.php`](../../backend/app/Support/Storage/DocumentStorage.php), a private disk or S3; [`KeyStore.php`](../../backend/app/Support/Keys/KeyStore.php), APP_KEY or KMS envelope encryption; [`OutboxPublisher.php`](../../backend/app/Support/Outbox/OutboxPublisher.php), the Redis queue or SNS; [`WindowLimiter.php`](../../backend/app/Modules/Developers/RateLimits/WindowLimiter.php), Redis or DynamoDB, through Laravel's rate limiter. The functions take the AWS ones ([`serverless.yml`](../../infra/functions/serverless.yml)). [`DocumentRenderer.php`](../../backend/app/Modules/Delivery/Pdf/DocumentRenderer.php) (dompdf), [`DianGateway.php`](../../backend/app/Modules/Dian/Transmission/DianGateway.php) and [`TaxpayerRegistry.php`](../../backend/app/Modules/Dian/Simulator/TaxpayerRegistry.php) (the simulator) have one adapter each. Mail, the queue, the cache and the sessions are Laravel's own ports.

## Consequences

The gain: one business code in both places, and adapters that can be tested alone. Option 2 ties the local stack to the emulator; Laravel's ports cover neither KMS, SNS nor the DIAN. The cost: an interface and a binding for each dependency, even with one adapter, and an adapter's own behavior shows only where it runs.

## Confirmation

[`CloudAdaptersTest`](../../backend/tests/Integration/Operations/CloudAdaptersTest.php) runs the AWS adapters with the SDK responding from memory, and [`AwsServicesTest`](../../backend/tests/Unit/Support/AwsServicesTest.php) checks that [`services.json`](../../backend/resources/aws/services.json) lists exactly the AWS services they call. `make test-backend` runs both; its other tests use the local adapters. `make cloud-check` runs the AWS adapters on the emulator. No test keeps the business code away from the AWS SDK.
