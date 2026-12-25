<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\AuditLog\Application\ExportSources;
use App\Modules\Warehouses\ApiResource\WarehouseResource;
use App\Platform\Http\Export\CsvExportRenderer;
use App\Tests\Support\ExportRowFixture;
use App\Tests\Support\ExportRowFixtureRef;
use App\Tests\Support\GeneratedSpec;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **The export's columns (G6-C0; design Response H-2; final RED M-5).**
 *
 * - `theHeaderEqualsTheListItemSchemasLeaves` — per source, the header (derived from the SERIALIZER's metadata of the row
 *   class) equals, two-way, the dotted leaves of the generated OpenAPI item schema of its List, `$ref`s and nullable
 *   `anyOf`s resolved. The schema is the pin; the metadata is the run-time source. *Mutation:* derive the header from PHP
 *   property names (`getName()` instead of the serialized name) → `unit_of_measure_code` becomes `unitOfMeasureCode` → red.
 * - `everyRowHasExactlyTheHeadersColumns` — rendered row WIDTH (never the normalized key set): a null reference and a key
 *   the serializer omits (`SKIP_NULL_VALUES`, the `SalesReturnResource` shape) both render as empty cells, so every row is
 *   as wide as the header. *Mutation:* derive the header from the first row → the null reference shortens it → red.
 * - `renderingKeepsNothingOfARowItHasWritten` (BK-73). *Mutation:* the constant `iri` dropped from the renderer's context →
 *   the serializer keeps one cache entry per row → red.
 * - BK-48 (owner ruling Q-1(iii), 2026-12-02; notices N-1/N-4): the sets compared above are sorted, so the ORDER of the
 *   sales order and invoice headers' customer columns is pinned separately, and since BK-53 and BK-68 the shipment's, the
 *   return's and the credit note's too — `customer.id`, `customer.code`, `customer.name`, adjacent, in the serializer's (property) order. The new column shifts every later column one place.
 */
final class ExportCsvTest extends ApiTestCase
{
    #[Test]
    public function theHeaderEqualsTheListItemSchemasLeaves(): void
    {
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('booted in setUp()'));
        $byOperationId = [];
        foreach (GeneratedSpec::operations($spec) as $data) {
            $byOperationId[(string) ($data['operation']['operationId'] ?? '')] = $data['operation'];
        }

        $checked = 0;
        $customerColumnsOrdered = [];
        foreach ($this->sources()->all() as $resource => $source) {
            $operation = $byOperationId[$source->listOperationName()] ?? null;
            self::assertNotNull($operation, $resource.': its List operation is not in the generated spec.');

            $collection = self::resolve($spec, $operation['responses']['200']['content']['application/json']['schema']);
            $item = self::resolve($spec, $collection['properties']['items']['items']);
            $leaves = self::leaves($spec, $item, '');
            sort($leaves);

            $header = $this->renderer()->header($source->rowClass());
            $sortedHeader = $header;
            sort($sortedHeader);

            self::assertSame($leaves, $sortedHeader, $resource.': the export header and the List item schema\'s leaves differ.');
            self::assertSame(\count($header), \count(array_unique($header)), $resource.': the header names a column twice.');
            if (\in_array($resource, ['credit_note', 'fulfilment', 'invoice', 'sales_order', 'sales_return'], true)) {
                $at = array_search('customer.id', $header, true);
                self::assertIsInt($at, $resource.': the export header has no customer.id column.');
                self::assertSame(['customer.id', 'customer.code', 'customer.name'], \array_slice($header, $at, 3),
                    $resource.': the customer columns are not id, code, name in that order (BK-48 N-4).');
                $customerColumnsOrdered[] = $resource;
            }
            ++$checked;
        }

        self::assertGreaterThanOrEqual(3, $checked, 'Fewer sources than the Inventory family were checked.');
        self::assertSame(['credit_note', 'fulfilment', 'invoice', 'sales_order', 'sales_return'], $customerColumnsOrdered,
            'Not every export that names a customer was checked for the customer columns\' order.');
    }

    #[Test]
    public function renderingKeepsNothingOfARowItHasWritten(): void
    {
        $rows = static fn (int $n): array => array_map(static fn (int $i): WarehouseResource => new WarehouseResource(
            Uuid::v4()->toRfc4122(), 'WH-'.$i, 'Warehouse '.$i, 'PH', null), range(1, $n));

        // The first rows fill the caches that are kept once per class.
        $first = $rows(50);
        $this->renderer()->render(WarehouseResource::class, $first)->close();

        $many = $rows(4000);
        $before = memory_get_usage();
        $this->renderer()->render(WarehouseResource::class, $many)->close();
        self::assertLessThan(256 * 1024, memory_get_usage() - $before, 'Rendering kept something for every row.');
    }

    #[Test]
    public function everyRowHasExactlyTheHeadersColumns(): void
    {
        $header = $this->renderer()->header(ExportRowFixture::class);
        self::assertSame(['id', 'display_name', 'ref.id', 'ref.label', 'withheld', 'tags', 'count', 'active'], $header);

        $rows = [
            new ExportRowFixture('1', 'Has everything', new ExportRowFixtureRef('r1', 'Ref one'), 'shown', ['a', 'b'], 2, true),
            new ExportRowFixture('2', 'Null reference, withheld absent', null, null, [], 0, false),
        ];
        $file = $this->renderer()->render(ExportRowFixture::class, $rows);
        $csv = implode('', iterator_to_array($file->pieces(), false));
        self::assertSame(\strlen($csv), $file->bytes());
        $file->close();

        self::assertSame([], $rows, 'The renderer must release each row once written.');
        self::assertStringStartsWith(CsvExportRenderer::BOM, $csv);

        $handle = fopen('php://memory', 'w+b');
        \assert(false !== $handle);
        fwrite($handle, substr($csv, \strlen(CsvExportRenderer::BOM)));
        rewind($handle);
        $parsed = [];
        while (false !== ($row = fgetcsv($handle, null, ',', '"', ''))) {
            $parsed[] = $row;
        }

        self::assertSame([
            $header,
            ['1', 'Has everything', 'r1', 'Ref one', 'shown', '["a","b"]', '2', 'true'],
            ['2', 'Null reference, withheld absent', '', '', '', '[]', '0', 'false'],
        ], $parsed);
        foreach ($parsed as $row) {
            self::assertCount(\count($header), $row, 'A rendered row is not as wide as the header.');
        }
    }

    /**
     * **G-89 (c), T-7:** the `app_user` export carries `has_password` once in its header, and each row's cell is the
     * person's state: `true` for a person with a seal, `false` for one without.
     */
    #[Test]
    public function theUsersExportCarriesHasPassword(): void
    {
        $source = $this->sources()->get('app_user');
        $header = $this->renderer()->header($source->rowClass());
        self::assertSame(1, \count(array_keys($header, 'has_password', true)), 'The users export header does not carry has_password exactly once.');

        $insert = <<<'SQL'
            INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, password_mac)
            VALUES (gen_random_uuid(), ?::uuid, ?, 'not-a-hash', ?, ?)
            SQL;
        $seal = 'v1.'.str_repeat('0', 8).'.'.str_repeat('a', 64);
        $this->insertAsOwnerForTenant(self::TENANT_A, $insert, [self::TENANT_A, 'sealed-export@example.test', 'Sealed', $seal]);
        $this->insertAsOwnerForTenant(self::TENANT_A, $insert, [self::TENANT_A, 'unsealed-export@example.test', 'Unsealed', null]);

        $read = $this->tenantContext()->run(self::TENANT_A, static fn (): \App\Platform\Http\Export\ExportedRows => ($source->prepare([], 1000))());
        $rows = $read->rows;
        $file = $this->renderer()->render($source->rowClass(), $rows);
        $csv = implode('', iterator_to_array($file->pieces(), false));
        self::assertSame(\strlen($csv), $file->bytes());
        $file->close();
        $handle = fopen('php://memory', 'w+b');
        \assert(false !== $handle);
        fwrite($handle, substr($csv, \strlen(CsvExportRenderer::BOM)));
        rewind($handle);
        $parsed = [];
        while (false !== ($row = fgetcsv($handle, null, ',', '"', ''))) {
            $parsed[] = $row;
        }
        self::assertSame($header, array_shift($parsed), 'Control: the rendered header is not the renderer\'s header.');
        $email = (int) array_search('email', $header, true);
        $hasPassword = (int) array_search('has_password', $header, true);
        $byEmail = array_column(array_map(static fn (array $row): array => [$row[$email], $row[$hasPassword]], $parsed), 1, 0);
        self::assertSame('true', $byEmail['sealed-export@example.test'] ?? null, 'A person with a seal does not export has_password true.');
        self::assertSame('false', $byEmail['unsealed-export@example.test'] ?? null, 'A person without a seal does not export has_password false.');
    }

    /**
     * @param array<string, mixed> $spec
     * @param array<string, mixed> $schema
     *
     * @return array<string, mixed>
     */
    private static function resolve(array $spec, array $schema): array
    {
        if (isset($schema['$ref'])) {
            $name = substr((string) $schema['$ref'], \strlen('#/components/schemas/'));

            return self::resolve($spec, $spec['components']['schemas'][$name] ?? throw new \LogicException('Dangling $ref '.$schema['$ref']));
        }

        foreach (['anyOf', 'oneOf'] as $keyword) {
            if (isset($schema[$keyword])) {
                $branches = array_values(array_filter($schema[$keyword], static fn (array $b): bool => 'null' !== ($b['type'] ?? null)));
                self::assertCount(1, $branches, 'A nullable schema with more than one non-null branch has no single set of leaves.');

                return self::resolve($spec, $branches[0]);
            }
        }

        return $schema;
    }

    /**
     * @param array<string, mixed> $spec
     * @param array<string, mixed> $schema
     *
     * @return list<string>
     */
    private static function leaves(array $spec, array $schema, string $prefix): array
    {
        $leaves = [];
        foreach ($schema['properties'] ?? [] as $name => $property) {
            $resolved = self::resolve($spec, $property);
            $type = $resolved['type'] ?? null;
            $isObject = 'object' === $type || (\is_array($type) && \in_array('object', $type, true));
            if ($isObject && isset($resolved['properties'])) {
                array_push($leaves, ...self::leaves($spec, $resolved, $prefix.$name.'.'));
            } else {
                $leaves[] = $prefix.$name;
            }
        }

        return $leaves;
    }

    private function sources(): ExportSources
    {
        $sources = self::getContainer()->get(ExportSources::class);
        \assert($sources instanceof ExportSources);

        return $sources;
    }

    private function renderer(): CsvExportRenderer
    {
        $renderer = self::getContainer()->get(CsvExportRenderer::class);
        \assert($renderer instanceof CsvExportRenderer);

        return $renderer;
    }
}
