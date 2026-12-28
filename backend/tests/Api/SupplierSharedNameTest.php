<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Suppliers\Application\SupplierWriter;
use App\SharedKernel\ValueObject\AuditEvent;
use App\SharedKernel\ValueObject\SharedNameSwitch;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **The shared supplier-name refusal** (`CustomerSharedNameTest`'s twin). `CreateSupplier`, `UpdateSupplier` and
 * `RestoreSupplier` refuse 409 `supplier.name_is_shared` when another supplier in the workspace, live or archived, has the
 * same name apart from capitals and outer spaces, unless the request carries `?allow_shared_name=true`.
 *
 * Unlike customers, two live suppliers can never have exactly the same name, so that refusal comes first and the switch
 * never skips it. The question comes last of all: it is offered only when going ahead would work.
 *
 * Each refusal sent through `refusedWithoutAWrite()` is also asserted to have issued no `INSERT INTO supplier` / `UPDATE supplier`: a write that fails on an index
 * answers the same 409, and only the recorder tells the two apart. The first create test, the rename test and the restore
 * test end by sending a request that succeeds and asserting the pattern sees it.
 */
final class SupplierSharedNameTest extends PurchaseOrderTestCase
{
    private const SUPPLIER_WRITE = '/\b(INSERT\s+INTO|UPDATE)\s+supplier\b/i';

    private const ON = '?allow_shared_name=true';

    /** The question, its literal sentence, no row and no trail row; then the switch lets the same request through. */
    #[Test]
    public function aCreateBesideANearNamesakeAsksAndTheSwitchLetsItThrough(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Acme Ltd');

        $this->refusedWithoutAWrite(fn () => $this->create('S-NEW', 'ACME LTD'));

        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_CREATE);
        self::assertSame('Another supplier, live or archived, has this name or one that differs only in capitals or outer spaces. To create this one anyway, send the request again with allow_shared_name=true.', $this->json()['detail']);
        self::assertSame([], $this->auditRowsOf(AuditEvent::SUPPLIER_CREATED), 'A refused create wrote a trail row.');

        $this->recorder()->start();
        $this->create('S-NEW', 'ACME LTD', self::ON);
        $this->recorder()->stop();
        self::assertSame(201, $this->httpStatus(), $this->responseContent());
        self::assertCount(1, $this->recorder()->matching(self::SUPPLIER_WRITE), 'The recorder did not see the create\'s INSERT.');
        self::assertCount(1, $this->auditRowsOf(AuditEvent::SUPPLIER_CREATED));
    }

    /** @return iterable<string, array{string, string}> stored name => sent name */
    public static function nearlyTheSame(): iterable
    {
        yield 'lower case' => ['Acme Ltd', 'acme ltd'];
        yield 'capitals and outer spaces' => ['Acme Ltd', ' ACME Ltd '];
        yield 'outer space and tab only' => ['Acme Ltd', " Acme Ltd\t"];
        yield 'trailing line feed' => ['Acme Ltd', "Acme Ltd\n"];
        yield 'vertical tab and carriage return' => ['Acme Ltd', "\x0BAcme Ltd\r"];
        yield 'the stored name is the padded one' => [" Acme Ltd\t", 'acme ltd'];
        // The database's `lower('İ')` is `i`, PHP's is `i` + U+0307: a comparison made in PHP would miss this one.
        yield 'dotted capital I' => ['Istanbul Ltd', 'İstanbul Ltd'];
    }

    #[Test]
    #[DataProvider('nearlyTheSame')]
    public function capitalsAndOuterSpacesDoNotMakeANewName(string $stored, string $sent): void
    {
        $this->seedSupplier(self::TENANT_A, $stored);

        $this->refusedWithoutAWrite(fn () => $this->create('S-NEW', $sent));

        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_CREATE);
    }

    /** @return iterable<string, array{string, string}> stored name => sent name */
    public static function differentNames(): iterable
    {
        yield 'a trailing no-break space' => ['Acme Ltd', "Acme Ltd\u{00A0}"];
        yield 'a doubled inner space' => ['Acme Ltd', 'Acme  Ltd'];
        yield 'sharp s against SS' => ['STRASSE', 'Straße'];
    }

    /** The comparison's limits, pinned as customers' are: widening it is a decision. */
    #[Test]
    #[DataProvider('differentNames')]
    public function theComparisonsLimitsArePinned(string $stored, string $sent): void
    {
        $this->seedSupplier(self::TENANT_A, $stored);

        $this->create('S-NEW', $sent);

        self::assertSame(201, $this->httpStatus(), $this->responseContent());
    }

    /** An archived namesake counts, the exactly equal one included, on each of the three operations. */
    #[Test]
    public function anArchivedNamesakeAsksOnEveryOperation(): void
    {
        $this->archived('Acme Ltd', 'S-OLD-1');

        $this->refusedWithoutAWrite(fn () => $this->create('S-NEW', 'Acme Ltd'));
        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_CREATE);

        $other = $this->seedSupplier(self::TENANT_A, 'Other');
        $this->refusedWithoutAWrite(fn () => $this->update($other, ['name' => 'acme ltd']));
        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_UPDATE);

        $twin = $this->archived('Acme Ltd', 'S-OLD-2');
        $this->refusedWithoutAWrite(fn () => $this->restore($twin));
        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_RESTORE);
    }

    /** The check is scoped to the workspace by row security. */
    #[Test]
    public function anotherWorkspacesNamesakeDoesNotCount(): void
    {
        $this->seedSupplier(self::TENANT_B, 'Acme Ltd');

        $this->create('S-NEW', 'ACME LTD');

        self::assertSame(201, $this->httpStatus(), $this->responseContent());
    }

    /** A live supplier's exact name stays refused, with the switch too, and nothing is written. */
    #[Test]
    public function theSwitchNeverAllowsALiveSuppliersExactName(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Acme Ltd');
        $other = $this->seedSupplier(self::TENANT_A, 'Other');
        $archived = $this->archived('Acme Ltd', 'S-OLD');

        foreach (['', self::ON] as $query) {
            $this->refusedWithoutAWrite(fn () => $this->create('S-NEW', 'Acme Ltd', $query));
            $this->assertRefused('supplier.name_is_unique_per_workspace', SupplierWriter::NAME_TAKEN_ON_CREATE);
            $this->refusedWithoutAWrite(fn () => $this->update($other, ['name' => 'Acme Ltd'], $query));
            $this->assertRefused('supplier.name_is_unique_per_workspace', SupplierWriter::NAME_TAKEN_ON_UPDATE);
            $this->refusedWithoutAWrite(fn () => $this->restore($archived, $query));
            $this->assertRefused('supplier.name_is_unique_per_workspace', SupplierWriter::NAME_TAKEN_ON_RESTORE);
        }
    }

    /** The code is named first: before the exact name, and before the question, with and without the switch. */
    #[Test]
    public function aTakenCodeIsAnsweredFirst(): void
    {
        $holder = $this->seedSupplier(self::TENANT_A, 'Acme Ltd');
        $code = $this->stored($holder)['code'];
        $other = $this->seedSupplier(self::TENANT_A, 'Other');
        $archived = $this->archived('ACME LTD', $code);

        foreach (['', self::ON] as $query) {
            foreach (['Acme Ltd', 'ACME LTD'] as $name) {
                $this->refusedWithoutAWrite(fn () => $this->create($code, $name, $query));
                $this->assertRefused('supplier.code_is_unique_per_workspace', SupplierWriter::CODE_TAKEN_ON_CREATE);
                $this->refusedWithoutAWrite(fn () => $this->update($other, ['code' => $code, 'name' => $name], $query));
                $this->assertRefused('supplier.code_is_unique_per_workspace', SupplierWriter::CODE_TAKEN_ON_UPDATE);
            }
            $this->refusedWithoutAWrite(fn () => $this->restore($archived, $query));
            $this->assertRefused('supplier.code_is_unique_per_workspace', SupplierWriter::CODE_TAKEN_ON_RESTORE);
        }
    }

    /** A rename asks only when the name changes apart from capitals and outer spaces; the switch lets it through. */
    #[Test]
    public function aRenameAsksOnlyWhenTheNameReallyChanges(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Acme Ltd');
        $other = $this->seedSupplier(self::TENANT_A, 'Other');

        $this->refusedWithoutAWrite(fn () => $this->update($other, ['name' => 'ACME LTD']));
        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_UPDATE);
        self::assertSame('Another supplier, live or archived, has this name or one that differs only in capitals or outer spaces. To save it anyway, send the request again with allow_shared_name=true.', $this->json()['detail']);
        self::assertSame([], $this->auditRowsOf(AuditEvent::SUPPLIER_UPDATED), 'A refused rename wrote a trail row.');

        $this->recorder()->start();
        $this->update($other, ['name' => 'ACME LTD'], self::ON);
        $this->recorder()->stop();
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        self::assertCount(1, $this->recorder()->matching(self::SUPPLIER_WRITE), 'The recorder did not see the rename\'s UPDATE.');

        // Now a near-twin: its own capitals or outer spaces, and any other field, are saved without a question.
        foreach ([['name' => 'acme ltd'], ['name' => ' acme ltd '], ['payment_terms_days' => 45], ['name' => ' acme ltd ', 'payment_terms_days' => 60]] as $body) {
            $this->update($other, $body);
            self::assertSame(200, $this->httpStatus(), json_encode($body).': '.$this->responseContent());
        }
        self::assertSame(' acme ltd ', $this->stored($other)['name']);
    }

    /** A supplier never meets its own name. */
    #[Test]
    public function changingOnlyASuppliersOwnCapitalsIsSaved(): void
    {
        $id = $this->seedSupplier(self::TENANT_A, 'Acme');

        $this->update($id, ['name' => 'ACME']);
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        self::assertSame('ACME', $this->stored($id)['name']);

        $archived = $this->archived('Only One', 'S-ONLY');
        $this->restore($archived);
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
    }

    /** A change of capitals alone can still land on a live supplier's exact name: refused as taken, with the switch too. */
    #[Test]
    public function aCapitalsOnlyRenameOntoALiveTwinsExactNameIsRefused(): void
    {
        $id = $this->seedSupplier(self::TENANT_A, 'Acme');
        $this->seedSupplier(self::TENANT_A, 'ACME');

        foreach (['', self::ON] as $query) {
            $this->refusedWithoutAWrite(fn () => $this->update($id, ['name' => 'ACME'], $query));
            $this->assertRefused('supplier.name_is_unique_per_workspace', SupplierWriter::NAME_TAKEN_ON_UPDATE);
        }
    }

    /** Every refusal the switch can't pass comes before the question: a fixed currency, an unsupported country. */
    #[Test]
    public function everyOtherRefusalComesBeforeTheQuestion(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Acme Ltd');
        $priced = $this->seedSupplier(self::TENANT_A, 'Priced');
        $this->seedSupplierProduct(self::TENANT_A, $priced, $this->seedItem(self::TENANT_A, 'SKU-SHARED-1'));

        foreach (['', self::ON] as $query) {
            $this->refusedWithoutAWrite(fn () => $this->update($priced, ['name' => 'ACME LTD', 'currency_code' => 'USD'], $query));
            $this->assertRefused('supplier.currency_is_fixed_while_terms_exist', SupplierWriter::CURRENCY_FIXED);

            $this->refusedWithoutAWrite(fn () => $this->update($priced, ['name' => 'ACME LTD', 'country_code' => 'ZZ'], $query));
            self::assertSame(422, $this->httpStatus(), $this->responseContent());
            self::assertSame(['/country_code'], array_column($this->json()['errors'], 'pointer'));

            $this->refusedWithoutAWrite(fn () => $this->send('POST', '/suppliers'.$query, ['code' => 'S-ZZ', 'name' => 'ACME LTD', 'country_code' => 'ZZ', 'currency_code' => 'GBP'], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]));
            self::assertSame(422, $this->httpStatus(), $this->responseContent());
        }
    }

    /** A restore asks, and with the switch it restores. */
    #[Test]
    public function aRestoreBesideANearNamesakeAsksAndTheSwitchLetsItThrough(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Acme Ltd');
        $archived = $this->archived('ACME LTD', 'S-OLD');

        $this->refusedWithoutAWrite(fn () => $this->restore($archived));
        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_RESTORE);
        self::assertSame('Another supplier, live or archived, has this supplier\'s name or one that differs only in capitals or outer spaces. To restore it anyway, send the request again with allow_shared_name=true.', $this->json()['detail']);
        self::assertNotNull($this->stored($archived)['deleted_at']);
        self::assertSame([], $this->auditRowsOf(AuditEvent::SUPPLIER_RESTORED), 'A refused restore wrote a trail row.');

        $this->recorder()->start();
        $this->restore($archived, self::ON);
        $this->recorder()->stop();
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        self::assertNull($this->stored($archived)['deleted_at']);
        self::assertCount(1, $this->recorder()->matching(self::SUPPLIER_WRITE), 'The recorder did not see the restore\'s UPDATE.');
    }

    /** Someone who may only create suppliers is asked too, and learns nothing about the other supplier. */
    #[Test]
    public function someoneWhoMayOnlyCreateIsAskedAndToldNothingAboutTheOther(): void
    {
        $other = $this->archived('Acme Ltd', 'S-SECRET');
        $this->actAs(self::TENANT_A, ['supplier.create']);

        $this->create('S-NEW', 'ACME LTD');

        $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_CREATE);
        $keys = array_keys($this->json());
        sort($keys);
        self::assertSame(['detail', 'message', 'rule', 'status', 'title', 'type'], $keys, 'The refusal carries a member beyond the house business-rule shape.');
        foreach ([$other, 'S-SECRET', 'Acme Ltd'] as $secret) {
            self::assertStringNotContainsString($secret, $this->responseContent());
        }
    }

    /** @return iterable<string, array{string}> */
    public static function malformedSwitches(): iterable
    {
        yield 'yes' => ['allow_shared_name=yes'];
        yield 'empty' => ['allow_shared_name='];
        yield 'two' => ['allow_shared_name=2'];
        yield 'the array form' => ['allow_shared_name[]=1'];
    }

    #[Test]
    #[DataProvider('malformedSwitches')]
    public function aMalformedSwitchIsRefusedOnEveryOperation(string $query): void
    {
        $target = $this->seedSupplier(self::TENANT_A, 'Target');
        $archived = $this->archived('Archived One', 'S-ARCH');

        foreach ([
            'create' => fn () => $this->create('S-NEW', 'Fresh Name', '?'.$query),
            'update' => fn () => $this->update($target, ['name' => 'Renamed'], '?'.$query),
            'restore' => fn () => $this->restore($archived, '?'.$query),
        ] as $operation => $send) {
            $this->refusedWithoutAWrite($send);
            self::assertSame(422, $this->httpStatus(), $operation.': '.$this->responseContent());
            self::assertSame([['pointer' => '?allow_shared_name', 'code' => 'not_a_boolean', 'message' => 'allow_shared_name must be true or false.']], $this->json()['errors'], $operation);
        }
    }

    /** One 422 names both: the body's errors first, then the switch's. */
    #[Test]
    public function aMalformedSwitchJoinsTheBodysErrors(): void
    {
        $this->create('S-NEW', '', '?allow_shared_name=yes');

        self::assertSame(422, $this->httpStatus(), $this->responseContent());
        self::assertSame(['/name', '?allow_shared_name'], array_column($this->json()['errors'], 'pointer'));
        self::assertSame(['blank', 'not_a_boolean'], array_column($this->json()['errors'], 'code'));
    }

    /** `1` is on; `0` and `false` are off, and accepted on each operation. */
    #[Test]
    public function theSwitchsOtherValues(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Acme Ltd');
        foreach (['0', 'false'] as $i => $off) {
            $this->create('S-OFF', 'ACME LTD', '?allow_shared_name='.$off);
            $this->assertRefused('supplier.name_is_shared', SupplierWriter::NAME_SHARED_ON_CREATE);

            $this->create('S-FRESH-'.$i, 'Fresh '.$i, '?allow_shared_name='.$off);
            self::assertSame(201, $this->httpStatus(), $this->responseContent());
            $this->update($this->json()['id'], ['name' => 'Fresher '.$i], '?allow_shared_name='.$off);
            self::assertSame(200, $this->httpStatus(), $this->responseContent());
            $this->restore($this->archived('Gone '.$i, 'S-GONE-'.$i), '?allow_shared_name='.$off);
            self::assertSame(200, $this->httpStatus(), $this->responseContent());
        }

        $this->create('S-ON', 'ACME LTD', '?allow_shared_name=1');
        self::assertSame(201, $this->httpStatus(), $this->responseContent());
    }

    /** The characters trimmed are the same in the column as in the constant the statements bind, read from the catalogue. */
    #[Test]
    public function theStoredNormalisationIsTheConstantsTrimSet(): void
    {
        $characters = mb_str_split(SharedNameSwitch::NAME_TRIM_CHARACTERS);
        $set = ' ' === $characters[0] ? "' '::text" : 'chr('.mb_ord($characters[0]).')';
        foreach (\array_slice($characters, 1) as $character) {
            $set = '('.$set.' || chr('.mb_ord($character).'))';
        }

        $expression = $this->fetchAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            SELECT pg_get_expr(d.adbin, d.adrelid) AS expression
              FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
             WHERE d.adrelid = 'supplier'::regclass AND a.attname = 'name_normalised' AND a.attgenerated = 's'
            SQL)[0]['expression'] ?? null;

        self::assertSame('lower(btrim(name, '.$set.'))', $expression);
    }

    /** The same by behaviour, from a FIXED list never derived from the constant: form feed and no-break space survive. */
    #[Test]
    public function theStoredNormalisationMatchesTheStatementsOnAFixedList(): void
    {
        $names = array_map(static fn (string $c): string => $c.'Acme Ltd'.$c, [' ', "\t", "\n", "\r", "\x0B", "\x0C", "\u{00A0}"]);
        $names[] = 'MiXeD Case Ltd';
        $names[] = 'İstanbul Ltd';
        foreach ($names as $name) {
            $this->seedSupplier(self::TENANT_A, $name);
        }

        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT name, name_normalised, name_normalised IS NOT DISTINCT FROM lower(btrim(name, ?::text)) AS same FROM supplier ORDER BY name',
            [SharedNameSwitch::NAME_TRIM_CHARACTERS]);
        self::assertCount(\count($names), $rows);
        foreach ($rows as $row) {
            self::assertTrue($row['same'], 'Stored and statement normalisation differ for '.json_encode($row['name']).': '.json_encode($row['name_normalised']));
        }
        $stored = array_column($rows, 'name_normalised', 'name');
        self::assertSame("\x0Cacme ltd\x0C", $stored["\x0CAcme Ltd\x0C"], 'A form feed was trimmed: the trim set grew.');
        self::assertSame("\u{00A0}acme ltd\u{00A0}", $stored["\u{00A0}Acme Ltd\u{00A0}"], 'A no-break space was trimmed: the trim set grew.');
        self::assertSame('acme ltd', $stored["\x0BAcme Ltd\x0B"], 'A vertical tab was not trimmed.');
    }

    // -----------------------------------------------------------------------

    private function assertRefused(string $rule, string $detail): void
    {
        self::assertSame([409, $rule, $detail], [$this->httpStatus(), $this->json()['rule'] ?? null, $this->json()['detail'] ?? null], $this->responseContent());
    }

    /** The request `$send` makes issues no `INSERT INTO supplier` / `UPDATE supplier`, seen before it runs. */
    private function refusedWithoutAWrite(callable $send): void
    {
        $this->recorder()->start();
        $send();
        $this->recorder()->stop();

        self::assertSame([], $this->recorder()->matching(self::SUPPLIER_WRITE), 'A refused request issued a supplier write.');
    }

    private function create(string $code, string $name, string $query = ''): void
    {
        $this->send('POST', '/suppliers'.$query, ['code' => $code, 'name' => $name, 'country_code' => 'GB', 'currency_code' => 'GBP'], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
    }

    /** @param array<string, mixed> $body */
    private function update(string $id, array $body, string $query = ''): void
    {
        $this->send('PATCH', '/suppliers/'.$id.$query, $body);
    }

    private function restore(string $id, string $query = ''): void
    {
        $this->send('POST', '/suppliers/'.$id.'/restoration'.$query);
    }

    /** An archived supplier. Inserted archived, so a live supplier may already have its name or code. */
    private function archived(string $name, string $code): string
    {
        $id = Uuid::v4()->toRfc4122();
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "INSERT INTO supplier (id, tenant_id, name, code, country_code, currency_code, deleted_at) VALUES (?::uuid, ?::uuid, ?, ?, 'GB', 'EUR', now())",
            [$id, self::TENANT_A, $name, $code]);

        return $id;
    }

    /** @return array{code: string, name: string, deleted_at: ?string} */
    private function stored(string $id): array
    {
        return $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT code, name, deleted_at FROM supplier WHERE id = ?::uuid', [$id])[0];
    }
}
