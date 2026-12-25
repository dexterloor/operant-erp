<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Sales\Application\CreditNoteWriter;
use App\Modules\Sales\Application\SalesReturnWriter;
use App\Tests\Support\GeneratedSpec;
use PHPUnit\Framework\Attributes\Test;

/**
 * **BK-59 — a sales return's and a credit note's `reason` are served as enums** (`docs/design/owed-to-backend.md` BK-59).
 * `OrderStatusSchemaTest` is the shape this follows.
 *
 * Held here:
 *  - `SalesReturn.reason` and `CreditNote.reason` serve exactly the values the live `*_reason_values` CHECK admits — read
 *    off the server, never only compared with the constant the attribute is generated from. Both reads pass the stored
 *    column through unchanged, so what the CHECK admits is what a caller can receive;
 *  - each served enum is the one its request side serves: a return's is `CreateSalesReturn`'s, and a credit note's is
 *    `IssueCreditNote`'s and `IssueAdjustmentCreditNote`'s together, with no reason in both;
 *  - every `reason` property in the regenerated spec is a pinned site of a pinned kind, two-way, so a future plain-string
 *    `reason` is red until somebody decides it, and so is a pinned enum whose attribute was removed.
 */
final class CreditFamilyReasonSchemaTest extends ApiTestCase
{
    /** schema name => [the writer's constant, table, CHECK name, a reason the CHECK must admit (a control)] */
    private const DOCUMENTS = [
        'SalesReturn' => [SalesReturnWriter::REASONS, 'sales_return', 'sales_return_reason_values', 'recorded_in_error'],
        'CreditNote' => [CreditNoteWriter::REASONS, 'credit_note', 'credit_note_reason_values', 'goods_returned'],
    ];

    /** schema name => the request schemas whose `reason` enums together make its own */
    private const REQUESTS = [
        'SalesReturn' => ['SalesReturn.CreateSalesReturnInput'],
        'CreditNote' => ['CreditNote.IssueCreditNoteInput', 'CreditNote.IssueAdjustmentCreditNoteInput'],
    ];

    /**
     * Every `properties.reason` under `components.schemas`, with the kind it must be served as. `text` and
     * `text or null` are a person's own words, which no list can hold. `StockMovement` is the one decided exception: its
     * reason is a fixed vocabulary (`StockMovement::REASON_*`) still served as a plain string, and typing it is not filed.
     */
    private const SITES = [
        'SalesReturn' => 'enum',
        'SalesReturn.CreateSalesReturnInput' => 'enum',
        'SalesReturn/properties/lines/items/properties/undecided_adjustments/items' => 'enum',
        'CreditNote' => 'enum',
        'CreditNote.IssueCreditNoteInput' => 'enum',
        'CreditNote.IssueAdjustmentCreditNoteInput' => 'enum',
        'Invoice.ReverseInvoicePaymentInput' => 'text',
        'Invoice.VoidInvoiceInput' => 'text',
        'PurchaseOrder.CancelPurchaseOrderInput' => 'text or null',
        'SalesOrder.CancelSalesOrderInput' => 'text or null',
        'RoleGrantProposal' => 'text or null',
        'RoleGrantProposal.RejectRoleGrantProposalInput' => 'text or null',
        'StockMovement' => 'text',
    ];

    /** T-1. The served enum is the live CHECK, as a set, and the writer's constant, in order; never null, no default. */
    #[Test]
    public function theServedReasonIsTheLiveCheckAndTheWritersList(): void
    {
        $schemas = $this->spec()['components']['schemas'];

        foreach (self::DOCUMENTS as $name => [$reasons, $table, $constraint, $known]) {
            $live = $this->checkValues($table, $constraint);
            self::assertContains($known, $live, 'Control: '.$constraint.' does not admit '.$known.'; the read is not the real CHECK.');
            self::assertGreaterThanOrEqual(3, \count($live), 'Control: '.$constraint.' read back fewer than three reasons.');

            $sorted = $reasons;
            sort($sorted);
            self::assertSame($live, $sorted, $name.': the writer\'s REASONS is not the live '.$constraint.' CHECK, as a set. A reason '
                .'added to the CHECK or to the writer needs both, in one commit.');
            self::assertSame(\count($reasons), \count(array_unique($reasons)), $name.': the writer\'s REASONS repeats a reason.');

            $reason = $schemas[$name]['properties']['reason'] ?? null;
            self::assertIsArray($reason, $name.'.reason is not served.');
            self::assertSame('string', $reason['type'] ?? null, $name.'.reason is not served as a plain (non-null) string.');
            self::assertArrayNotHasKey('anyOf', $reason, $name.'.reason admits a second branch (null?).');
            self::assertArrayNotHasKey('oneOf', $reason, $name.'.reason admits a second branch (null?).');
            self::assertFalse($reason['nullable'] ?? false, $name.'.reason is marked nullable.');
            self::assertArrayNotHasKey('default', $reason, $name.'.reason serves a default; a response reason has none.');

            $enum = $reason['enum'] ?? null;
            self::assertIsArray($enum, $name.'.reason serves no enum (BK-59): the ApiProperty attribute is missing.');
            self::assertSame($reasons, $enum, $name.'.reason does not serve the writer\'s REASONS, in order.');
            sort($enum);
            self::assertSame($live, $enum, $name.'.reason does not serve the live '.$constraint.' CHECK, as a set.');
        }
    }

    /** T-2. What a document can say is what its write operations accept: their served request enums, joined, no overlap. */
    #[Test]
    public function theServedReasonIsWhatTheWriteOperationsAccept(): void
    {
        $schemas = $this->spec()['components']['schemas'];

        foreach (self::REQUESTS as $name => $requests) {
            $accepted = [];
            foreach ($requests as $request) {
                $enum = $schemas[$request]['properties']['reason']['enum'] ?? null;
                self::assertIsArray($enum, 'Control: '.$request.'.reason serves no enum.');
                self::assertNotSame([], $enum, 'Control: '.$request.'.reason serves an empty enum.');
                self::assertSame([], array_values(array_intersect($accepted, $enum)),
                    $request.' accepts a reason another operation writes: a credit note\'s reason must say which operation issued it.');
                $accepted = [...$accepted, ...$enum];
            }

            $served = $schemas[$name]['properties']['reason']['enum'] ?? null;
            self::assertIsArray($served, $name.'.reason serves no enum (BK-59): the ApiProperty attribute is missing.');
            sort($accepted);
            sort($served);
            self::assertSame($accepted, $served, $name.'.reason is not what '.implode(' and ', $requests).' accept.');
        }
    }

    /**
     * T-3. Every `properties.reason` in the regenerated spec is a pinned site of its pinned kind, two-way. The walk is
     * `OrderStatusSchemaTest`'s: generic, over `components.schemas` AND `paths`, never following a `$ref`.
     */
    #[Test]
    public function everyServedReasonIsAPinnedSiteOfItsKind(): void
    {
        $spec = $this->spec();

        $pinned = self::SITES;
        ksort($pinned);
        self::assertSame($pinned, self::sites($spec['components']['schemas'] ?? []),
            'The reason properties under components.schemas, with their kinds, are not CreditFamilyReasonSchemaTest::SITES. A new '
            .'reason property must be decided (an enum, or a person\'s own words) and pinned in the same commit; an enum site '
            .'that went back to a plain string has lost its ApiProperty attribute.');
        self::assertSame([], self::sites($spec['paths'] ?? []), 'An inline schema under paths serves a reason property; it is not a pinned site.');

        // Positive control (components): a planted nested site is reported.
        $planted = $spec;
        self::assertArrayHasKey('Warehouse', $planted['components']['schemas'], 'Control: Warehouse is not served, so the plant below would prove nothing.');
        $planted['components']['schemas']['Warehouse']['properties']['planted'] = ['type' => 'object', 'properties' => ['reason' => ['type' => 'string']]];
        self::assertSame('text', self::sites($planted['components']['schemas'])['Warehouse/properties/planted'] ?? null,
            'Control: a reason planted inside Warehouse was not reported; the walk is blind to nested schemas.');

        // Positive control (paths): a planted inline response schema is reported, so the empty `paths` set above can fail.
        self::assertArrayHasKey('200', $planted['paths']['/api/v1/warehouses']['get']['responses'] ?? [],
            'Control: GET /api/v1/warehouses has no 200, so the plant below would prove nothing.');
        $planted['paths']['/api/v1/warehouses']['get']['responses']['200']['content']['application/json']['schema'] =
            ['type' => 'object', 'properties' => ['reason' => ['type' => 'string']]];
        self::assertCount(1, self::sites($planted['paths']),
            'Control: a reason planted on an inline response schema under paths was not reported; the walk is blind to paths.');
    }

    /**
     * @param array<int|string, mixed> $root
     *
     * @return array<string, string> the path, joined by `/`, => the kind served there, by path
     */
    private static function sites(array $root): array
    {
        $found = [];
        self::walk($root, [], $found);
        ksort($found);

        return $found;
    }

    /**
     * @param list<int|string>      $path
     * @param array<string, string> $found
     */
    private static function walk(mixed $node, array $path, array &$found): void
    {
        if (!\is_array($node)) {
            return;
        }
        if (\is_array($node['properties'] ?? null) && \array_key_exists('reason', $node['properties'])) {
            $found[implode('/', $path)] = self::kindOf($node['properties']['reason']);
        }
        foreach ($node as $key => $child) {
            self::walk($child, [...$path, $key], $found);
        }
    }

    /** `enum` = a string with a non-empty enum; `text` = a string with none; `text or null`; anything else is named. */
    private static function kindOf(mixed $schema): string
    {
        $type = \is_array($schema) ? $schema['type'] ?? null : null;
        $hasEnum = \is_array($schema) && \array_key_exists('enum', $schema);

        return match (true) {
            'string' === $type && $hasEnum && \is_array($schema['enum']) && [] !== $schema['enum'] => 'enum',
            'string' === $type && !$hasEnum => 'text',
            ['string', 'null'] === $type && !$hasEnum => 'text or null',
            default => 'other: '.json_encode($schema, \JSON_THROW_ON_ERROR),
        };
    }

    /**
     * The values a `*_reason_values` CHECK admits, read off the server, unique and sorted.
     *
     * @return list<string>
     */
    private function checkValues(string $table, string $constraint): array
    {
        $definition = (string) $this->owner()->fetchOne(
            'SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = ?::regclass AND conname = ?',
            [$table, $constraint],
        );
        self::assertNotSame('', $definition, $constraint.' is not on '.$table.', so this test has no domain.');

        preg_match_all("/'([a-z_]+)'/", $definition, $matches);
        $values = array_values(array_unique($matches[1]));
        sort($values);

        return $values;
    }

    /** @return array<string, mixed> */
    private function spec(): array
    {
        static $memo = null;

        return $memo ??= GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));
    }
}
