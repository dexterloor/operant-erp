<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Platform\Http\OptionalRequestBody;
use App\SharedKernel\ValueObject\AuditEvent;
use App\Tests\Support\ContractDocument;
use App\Tests\Support\GeneratedSpec;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-66: a person who sends `expected_version` confirms the order they read, or nothing.** The sales twin of
 * {@see PurchaseOrderApprovalVersionTest}, plus the one thing that differs: this request's body is optional
 * ({@see OptionalRequestBody}), so a caller that sends none still confirms.
 *
 * That the number moves on every change is {@see SalesOrderVersionTest}'s; the change that commits while the confirmation
 * waits for the order's lock is {@see PurchaseOrderRowLockTest}'s.
 */
final class SalesOrderConfirmVersionTest extends PurchaseOrderTestCase
{
    /** Spelled here on its own, so a reworded constant is not compared with itself. */
    private const REFUSAL = 'This sales order has changed since you last checked it, so it hasn\'t been confirmed. Check it again before you confirm it.';

    /**
     * T-5 (a): one request turns 10 × 3.0000 into 5 × 6.0000. The total ends where it was, so only the version can tell
     * the order from the one that was read.
     */
    #[Test]
    public function aLineChangedToTheSameTotalRefusesTheConfirmation(): void
    {
        [$order, $line] = $this->draftOfThirty();
        $read = $this->readOrder($order);

        $this->send('PATCH', '/sales-orders/'.$order.'/lines/'.$line, ['quantity' => '5', 'unit_price' => '6.0000']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->assertTheOldVersionIsRefused($order, $read);
    }

    /** T-5 (b): a line is deleted and another added, two requests that end at the same total. */
    #[Test]
    public function aLineReplacedAtTheSameTotalRefusesTheConfirmation(): void
    {
        [$order, $line] = $this->draftOfThirty();
        $read = $this->readOrder($order);

        $this->send('DELETE', '/sales-orders/'.$order.'/lines/'.$line);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $this->send('POST', '/sales-orders/'.$order.'/lines', [
            'inventory_item_id' => $this->seedItem(self::TENANT_A, 'SKU-SWAP'), 'quantity' => '10', 'unit_price' => '3.0000',
        ], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->assertTheOldVersionIsRefused($order, $read);
    }

    /** T-5 (c): the lines are as they were, and the goods would go somewhere else. */
    #[Test]
    public function aChangedShippingAddressRefusesTheConfirmation(): void
    {
        [$order, , $customer] = $this->draftOfThirty();
        $read = $this->readOrder($order);

        $this->changeTheAddress($order, $customer);

        $this->assertTheOldVersionIsRefused($order, $read);
    }

    /** T-6, then T-8: a repeat of the same confirmation hears that it already happened, not that the order changed. */
    #[Test]
    public function theVersionThatWasReadIsAcceptedOnceAndARepeatHearsItIsConfirmed(): void
    {
        [$order] = $this->draftOfThirty();
        $version = $this->readOrder($order)['version'];

        $this->confirm($order, ['expected_version' => $version]);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(SalesOrder::STATUS_CONFIRMED, $this->json()['status']);
        self::assertGreaterThan($version, $this->json()['version'], 'The confirmation is itself a change, and its answer must carry the number it left.');

        $this->confirm($order, ['expected_version' => $version]);
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('sales_order.status_transition_is_legal', $this->json()['rule']);
        self::assertSame('This sales order has already been confirmed.', $this->json()['detail']);
    }

    /** T-7: the field is optional, and leaving it out checks nothing. */
    #[Test]
    public function withoutAVersionAChangedOrderIsStillConfirmed(): void
    {
        $order = $this->changedDraft();

        $this->confirm($order, []);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    /** T-9: an order that changed is reported as changed, whatever else would refuse it. */
    #[Test]
    #[DataProvider('laterRefusals')]
    public function anOldVersionIsRefusedBeforeEveryLaterPrecondition(string $statement, string $of): void
    {
        [$order, $line, $customer] = $this->draftOfThirty();
        $version = $this->readOrder($order)['version'];
        $this->changeTheAddress($order, $customer);
        $this->executeAsOwnerForTenant(self::TENANT_A, $statement, [['line' => $line, 'customer' => $customer][$of]]);

        $this->confirm($order, ['expected_version' => $version]);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('sales_order.changed_since_read', $this->json()['rule']);
    }

    /** @return iterable<string, array{string, string}> */
    public static function laterRefusals(): iterable
    {
        yield 'no live line' => ['UPDATE sales_order_line SET deleted_at = now() WHERE id = ?::uuid', 'line'];
        yield 'archived customer' => ['UPDATE customer SET deleted_at = now() WHERE id = ?::uuid', 'customer'];
    }

    /** T-10. `null` is refused too: a client that lost the number must not skip the check unnoticed. */
    #[Test]
    #[DataProvider('notVersions')]
    public function aVersionThatIsNotAWholeNumberOfAtLeastOneIsRefused(mixed $version): void
    {
        [$order] = $this->draftOfThirty();

        $this->confirm($order, ['expected_version' => $version]);

        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([['/expected_version', 'not_an_integer']],
            array_map(static fn (array $e): array => [$e['pointer'], $e['code']], $this->json()['errors']));
        self::assertSame(SalesOrder::STATUS_DRAFT, $this->readOrder($order)['status']);
    }

    /** @return iterable<string, array{mixed}> */
    public static function notVersions(): iterable
    {
        yield 'null' => [null];
        yield 'a string' => ['2'];
        yield 'a fraction' => [2.5];
        yield 'zero' => [0];
        yield 'negative' => [-1];
    }

    /**
     * T-18: a request with no body confirms, unchecked, whatever `Content-Type` its client puts on it (multipart aside:
     * T-19). Browsers and HTTP libraries send each of these when they are given no body.
     */
    #[Test]
    #[DataProvider('requestsWithNoBody')]
    public function aRequestWithNoBodyStillConfirms(?string $contentType, ?string $sent): void
    {
        $order = $this->changedDraft();

        $this->sendRawBody('POST', '/sales-orders/'.$order.'/confirmation', null, contentType: $contentType);

        self::assertSame($sent, $this->client()->getRequest()->headers->get('CONTENT_TYPE'), 'The premise: the request carried this Content-Type.');
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(SalesOrder::STATUS_CONFIRMED, $this->json()['status']);
    }

    /** @return iterable<string, array{string|null, string|null}> what the test client is given, what the request then carries */
    public static function requestsWithNoBody(): iterable
    {
        yield 'no Content-Type' => ['', null];
        yield 'the form type' => [null, 'application/x-www-form-urlencoded'];
        yield 'JSON, zero bytes' => ['application/json', 'application/json'];
        yield 'another type, zero bytes' => ['text/plain', 'text/plain'];
    }

    /**
     * T-19: content the API does not read is refused, never taken for "no body": a version sent in a form would otherwise be
     * ignored and the order confirmed unchecked. PHP hands a multipart request over with its raw content empty, as the
     * second case does.
     */
    #[Test]
    #[DataProvider('contentThatIsNotJson')]
    public function contentThatIsNotJsonIsRefused(string $content, string $contentType): void
    {
        $order = $this->changedDraft();

        $this->sendRawBody('POST', '/sales-orders/'.$order.'/confirmation', $content, contentType: $contentType);

        self::assertSame(415, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(SalesOrder::STATUS_DRAFT, $this->readOrder($order)['status']);
    }

    /** @return iterable<string, array{string, string}> */
    public static function contentThatIsNotJson(): iterable
    {
        yield 'form-encoded' => ['expected_version=1', 'application/x-www-form-urlencoded'];
        yield 'multipart' => ['', 'multipart/form-data; boundary=x'];
        yield 'text' => ['expected_version=1', 'text/plain'];
    }

    /** T-20: no other operation takes an empty request, and the published contract says the same. */
    #[Test]
    public function onlyTheConfirmationHasAnOptionalBody(): void
    {
        $optional = [];
        foreach (TransactionBoundaryTest::contractOperations() as $name => $operation) {
            if (OptionalRequestBody::isOptional($operation)) {
                $optional[] = $name;
            }
        }
        self::assertSame(['ConfirmSalesOrder'], $optional, 'An operation with only a body description must write `required: true`.');

        $published = [];
        foreach (GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'))['paths'] as $path) {
            foreach ($path as $operation) {
                if (\is_array($operation) && isset($operation['requestBody']) && true !== ($operation['requestBody']['required'] ?? false)) {
                    $published[] = $operation['operationId'];
                }
            }
        }
        self::assertSame(['ConfirmSalesOrder'], $published);

        [$order] = $this->draftOfThirty();
        $this->sendRawBody('POST', '/sales-orders/'.$order.'/cancellation', null, contentType: null);
        self::assertSame(415, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        if (!ContractDocument::isAvailable()) {
            self::markTestSkipped('docs/API.md is gitignored and absent from this checkout, so §4.2\'s cell is not there to compare with.');
        }
        self::assertSame(['expected_version'], ContractDocument::acceptedFields('ConfirmSalesOrder'));
    }

    /** @param array<string, mixed> $read the order as it was read */
    private function assertTheOldVersionIsRefused(string $order, array $read): void
    {
        $now = $this->readOrder($order);
        self::assertSame($read['total_amount'], $now['total_amount'], 'The premise: the change left the total alone.');

        $this->confirm($order, ['expected_version' => $read['version']]);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('sales_order.changed_since_read', $this->json()['rule']);
        self::assertSame(self::REFUSAL, $this->json()['detail']);
        self::assertSame($now, $this->readOrder($order), 'A refused confirmation changed the order.');
        self::assertSame(SalesOrder::STATUS_DRAFT, $now['status']);
        self::assertNull($now['ordered_at']);
        self::assertSame([], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT id FROM audit_log WHERE event_type = ?', [AuditEvent::SALES_ORDER_CONFIRMED]),
            'A refused confirmation wrote a trail row.');
    }

    /**
     * A draft with one line of 10 × 3.0000 and the total a write would have left.
     *
     * @return array{string, string, string} order, line, customer
     */
    private function draftOfThirty(): array
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'Version Customer');
        $order = $this->seedSalesOrder(self::TENANT_A, 'SO-000001', $customer);
        $line = $this->seedSalesOrderLine(self::TENANT_A, $order, $this->seedItem(self::TENANT_A, 'SKU-READ'), unitPrice: '3.0000');
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE sales_order SET total_amount = 30 WHERE id = ?::uuid', [$order]);

        return [$order, $line, $customer];
    }

    /** A draft that changed after it was read, so a confirmation that succeeds was not checked. */
    private function changedDraft(): string
    {
        [$order, , $customer] = $this->draftOfThirty();
        $read = $this->readOrder($order);
        $this->changeTheAddress($order, $customer);
        self::assertGreaterThan($read['version'], $this->readOrder($order)['version'], 'The premise: the order changed after it was read.');

        return $order;
    }

    private function changeTheAddress(string $order, string $customer): void
    {
        $this->send('PATCH', '/sales-orders/'.$order, [
            'ship_to_address_id' => $this->seedCustomerAddress(self::TENANT_A, $customer, 'shipping', '1 Moved Street', 'York', 'YO1 1AA'),
        ]);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    /** @return array<string, mixed> */
    private function readOrder(string $order): array
    {
        $this->send('GET', '/sales-orders/'.$order);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertIsInt($this->json()['version']);

        return $this->json();
    }

    /** @param array<string, mixed> $body */
    private function confirm(string $order, array $body): void
    {
        $this->send('POST', '/sales-orders/'.$order.'/confirmation', $body);
    }
}
