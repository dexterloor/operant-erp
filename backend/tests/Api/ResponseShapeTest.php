<?php

declare(strict_types=1);

namespace App\Tests\Api;

use ApiPlatform\Metadata\HttpOperation;
use App\Platform\Http\Rfc3339Timestamp;
use App\Platform\Tenancy\SchemaManifest;
use App\Tests\Support\ContractDocument;
use App\Tests\Support\GeneratedSpec;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Serializer\Attribute\Ignore;
use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Uid\Uuid;

/**
 * API-23 and API-23a (`docs/API.md` §4.4.3) — the anti-vacuity probe §15 item 11
 * names second.
 *
 * ---------------------------------------------------------------------------
 * The defect this exists for
 * ---------------------------------------------------------------------------
 * A read resource's declared field list is **derived**: the accepted fields of
 * its `Create*` row (minus a parent `_id` the path already implies), plus `id`,
 * plus `archived_at` for a soft-deleted table, plus the resource's row in
 * §4.4.3's additions table. Revision 2 shipped `StockMovement` with a `Create*`
 * row under a different resource name, deletion class `none` and no additions
 * row, so its whole derived response was `{id}` — and **a two-directional
 * comparison of an empty expectation against an empty shape passes in both
 * directions.** This probe is the check that the expectation has content before
 * anything is compared against it.
 *
 * ---------------------------------------------------------------------------
 * Scope, and one reading taken here
 * ---------------------------------------------------------------------------
 * The domain is the **built read shapes**: the resource each `GET` operation in
 * `TransactionBoundaryTest::contractOperations()` reads, named by that
 * operation's §4.2 `Verb / Resource` cell (`List / Items` → `Item`). It widens by
 * itself as reads are built. `::everyDeclaredFieldIsDerivedOrDeclaredAsAnAddition`
 * is the comparison this probe protects, and both read one derivation,
 * {@see self::derivation()}, and one additions parser, {@see self::declaredAdditions()}.
 *
 * **The assertion is slightly stronger than "not `{id}` alone"**: steps 1 and 4
 * must contribute at least one field, so `{id, archived_at}` is vacuous too. Step
 * 3 only ever adds `archived_at`, and without this a soft-deleted resource whose
 * §4.2 and §4.4.3 reads both came back empty would pass — the parser failing
 * silently is the same vacuity arriving by a different road. Step 3 is therefore
 * not computed here: it cannot rescue an expectation.
 */
final class ResponseShapeTest extends PurchaseOrderTestCase
{
    use OperationSuccessRecipes;

    /** The fields every row may get without §4.2 or §4.4.3 saying anything about it. */
    private const FREE_FIELDS = ['id', 'archived_at'];

    /**
     * **Step 1's third exception, and its closed membership** — owner ruling O-1, 2026-09-19
     * (`docs/session11/output9-sales-1-ruling.md`, *"⚖ OWNER RULING — O-1 and F-10"*): *a create field
     * that is a **snapshot source** (an `x_id` the row copies from and does not store) derives the
     * snapshot fields the additions row declares, not `x`*.
     *
     * The rule is **not** read from this constant — {@see self::snapshotSourceExceptions()} decides it
     * from §4.2, §4.4.3 and the live catalogue, and this is the two-way pin on what that decision
     * returns. It is here for the reason `ResponseStatusTest::DECLARED_ROW_URIS` is there: an exception
     * to one of the few totally-checked rules in this project must not be able to grow by itself. A
     * resource that starts qualifying, or stops, is a reviewed edit to this file.
     *
     * `SalesOrder` is its only member, which is what the ruling says. The mechanical facts behind that
     * membership: `CreateSalesOrder` accepts `ship_to_address_id`, `sales_order` has no such column, and
     * §4.4.3's additions row declares `ship_to_line`, `ship_to_city`, `ship_to_postal_code` and
     * `ship_to_country_code`, all four of which **are** columns of that table.
     *
     * @var array<string, list<string>>
     */
    private const SNAPSHOT_SOURCE_EXCEPTIONS = [
        'SalesOrder' => ['ship_to_address_id'],
    ];

    /**
     * **Step 2's one exception, and its closed membership** — owner ruling Q3+Q4 of roles slice 1,
     * 2026-09-23 (`docs/session13/roles-s1-ruling.md`): *`Permission` is `{code, module, description}`,
     * with no `id`*, because the `permission` table has none (its primary key is `code`) and a synthetic
     * `id` would be a second name for one value.
     *
     * **The pin is the domain; the database is the check.** Only a member loses step 2's `id` — every other
     * resource keeps it, tableless ones included (`CurrentUser`, `PickList`), which is why this is a pin and
     * not a general *"the table has an `id`"* rule: that rule would throw on both shipped reads (RED F2).
     * For each member {@see self::noIdDefects()} resolves the table by snake case and asserts from
     * `pg_attribute` that it **exists** and has **no `id` column**, so the exception goes red the day the
     * table gains one, and cannot be granted to a resource that has no table at all.
     *
     * `Password`'s §4.4.3 row states the same exception in prose, but it has no `GET`, so it never reaches
     * this test and is deliberately not a member — a member with no subject would be vacuous.
     */
    private const NO_ID_RESOURCES = ['Permission'];

    /**
     * **Step 2's second exception: a singleton addressed by no id** (remaining-ops G7a, 2026-10-21; fresh RED H-2 in
     * `docs/session13/cursor-g7a-red.md`). `Settings` is the caller's own workspace: its tables (`tenant`,
     * `tenant_settings`) HAVE an `id`, so {@see self::NO_ID_RESOURCES}' ground does not apply — but serving one would put a
     * tenant identifier on the wire (API-6, P-6, T-1) and nothing addresses the resource by it. A separate pin with its
     * own ground, never a widening of the no-table-`id` one: {@see self::singletonDefects()} requires every read of a member
     * to be at a path with no `{…}` variable, so the exception cannot be granted to a resource a client addresses by id.
     *
     * **Second ground, added 2026-10-22 (remaining-ops G3-C1; `docs/session13/g3-g7b-final-red.md` F-L4): a tableless
     * per-tenant aggregate addressed by no id** — `ReorderSummary` (`/forecast/reorder/summary`), a count with no row to
     * identify. The tenant-identifier ground above does not fit it (it has no table); this one does, and the same path check
     * holds it: a member read at a `{…}` path is refused whichever ground it was admitted on. `AssistantTopics` (`/ai/topics`)
     * stands on it too: it is what the caller can ask about, with no table and no row.
     */
    private const SINGLETON_RESOURCES = ['AssistantTopics', 'ReorderSummary', 'Settings'];

    /**
     * **Owner ruling Q-H (2026-09-30, sales step 7; `API.md` §4.4.3's Q1(d) deferral, discharged as a ruling):** a
     * `fulfilment_line` has no display field — no `name`, `code`, `sku`, document number or `line_number` — so the
     * derivation has nothing to offer and a reference to one fails above unless it is named here. The ruled shape, by
     * table and by name, never derived: `{id, sales_order_line = {id, line_number}, inventory_item = {id, sku, name}}`
     * plus, **on a return line**, the bin it left from `storage_location = {id, code}` (one order line may ship from two
     * bins). The credit-note line's form (`+ quantity`, binless) joins at C1 with its first consumer. Each nested member is
     * itself walked as a reference, so its own expansion is checked by the rule above.
     *
     * @var array<string, list<list<string>>>
     */
    /**
     * **Child collections a read SERVES that no accepted cell declares** (G-29 / G-30 part 3 C1, 2026-10-05): the decision
     * rows, served on both parents — `adjustment_decisions[]` on a return line, `return_decisions[]` on an adjustment's
     * credit-note line (`API.md` §4.4.1's branch-5 sentence: "a deliberate child fact served on both parents"). Each
     * element is a ROW (its own `id`, written by `CreateAdjustmentDecision`), not a reference; its `credit_note` /
     * `sales_return` / `recorded_by` members are references and are walked as such.
     *
     * `undecided_adjustments[]` on a return line (BK-70) isn't a list of decisions: each element is a CREDIT NOTE LINE still
     * to be compared with the return line, so its `id` is that line's, as `CreditNote.lines[].id` is. Its `credit_note` and
     * `shipped_from` are references and are walked as such.
     *
     * @var list<string>
     */
    private const SERVED_CHILD_COLLECTIONS = ['adjustment_decisions', 'return_decisions', 'undecided_adjustments'];

    /**
     * **Lists of VALUES whose `id` is not a table row's** (roles slice 4 C0, 2026-10-07): `Permission.sod_rows[]` is
     * `{id, half}` where `id` names an ADR-008 §2 SoD row (`SoD-1`…), held in `SeparationOfDuty`, not in any table — so it is
     * neither a reference (nothing to expand, no display field) nor a row of this tenant. `API.md` §4.4.3's Permission row
     * says so in terms. Walked like a child collection: its elements are not judged as expansions, and a bare `_id` inside
     * one would still be caught.
     *
     * @var list<string>
     */
    private const VALUE_COLLECTIONS = ['sod_rows'];

    /**
     * **`_id` members that name a SIBLING row of the same served child collection, not a foreign table to expand**
     * (G-29 / G-30 part 3 C1): `reverses_decision_id` — a reversal row names the decision row it undid, which is served
     * beside it in the same list (a reversal is always on its target's pair), and a decision row has no display field.
     *
     * @var list<string>
     */
    private const SIBLING_ROW_IDS = ['reverses_decision_id'];

    private const RULED_DISPLAY_SHAPES = [
        // The return side (R2, with the bin the goods left from) and the money side (C0's invoice lines, C1's credit-note
        // lines: binless, with the shipped quantity) — both owner ruling Q-H.
        'fulfilment_line' => [['id', 'inventory_item', 'sales_order_line', 'storage_location'], ['id', 'inventory_item', 'quantity', 'sales_order_line']],
    ];

    /**
     * **The probe.** No built read resource's derived expectation is empty
     * beyond `id` and `archived_at`.
     *
     * The controls are inside this method: a sibling test does not protect a
     * `--filter` run of this one.
     *
     * It reads the same {@see self::derivation()} the comparison below reads, with
     * step 3 excluded (no soft tables passed), so there is one derivation.
     *
     * **Mutation (empty an expectation):** make {@see self::derivation()} ignore
     * the additions; `CurrentUser`, which has no `Create*` row and whose
     * additions row is its whole shape, derives to `{id}`; red. **Mutation
     * (delete a branch of the derivation):** delete the `CurrentUser` row from
     * §4.4.3's table in `docs/API.md`; red, by name — this is the built-surface
     * form of the `StockMovement` mutation item 11 names, which becomes runnable
     * when Output 9 builds `StockMovement`.
     */
    /**
     * **H-1's planted control (audit reads C1):** a `List` cell's plural resolves to its singular through ONE rule in both
     * lookups — {@see self::resourceOf()} (which resource a read names) and {@see self::listsResource()} (which envelope
     * {@see self::dtoClassOf()} reads the DTO beside). `-ies → -y` is the case the old `s?$` envelope match missed.
     * Mutation M13 (revert `dtoClassOf()` to its own `s?$` match): `everyDeclaredFieldIsDerivedOrDeclaredAsAnAddition`
     * goes red with *"AuditLogEntry is not serialized from exactly one DTO class: [] and no AuditLogEntryResource…"*.
     */
    #[Test]
    public function theListSingularisationIsOneRuleForBothLookups(): void
    {
        self::assertSame('XEntry', self::resourceOf('List / XEntries', ['XEntry', 'Item']));
        self::assertSame('Item', self::resourceOf('List / Items', ['XEntry', 'Item']));
        self::assertTrue(self::listsResource('List / XEntries', 'XEntry'));
        self::assertTrue(self::listsResource('List / Items', 'Item'));
        self::assertTrue(self::listsResource('List / Addresses', 'Address'));
        self::assertTrue(self::listsResource('List / Stock', 'Stock'), 'An uncountable list name names itself.');
        self::assertFalse(self::listsResource('List / XEntries', 'XEntr'), 'A stem that is no singular candidate is not the singular.');
        self::assertFalse(self::listsResource('Get / Item', 'Item'), 'Only a List cell is a list envelope.');
        self::assertFalse(self::listsResource('List / Items', 'Ite'), 'A prefix of the singular is not the singular.');
    }

    #[Test]
    public function everyReadResourceHasANonEmptyExpectation(): void
    {
        if (!ContractDocument::isAvailable()) {
            self::markTestSkipped('docs/API.md is gitignored; the derivation reads §4.2 and §4.4.3 and has nothing to read without it.');
        }

        $rows = ContractDocument::operationRows();
        $additions = self::declaredAdditions();

        // Control 1 — both documents the derivation reads were actually read.
        self::assertNotSame([], $rows, '§4.2 yielded no operation rows.');
        self::assertNotSame([], $additions, '§4.4.3\'s additions table yielded no rows, so every expectation below would be Create-only.');

        // Control 2 — the detector fires on the defect's own shape: a resource
        // with no Create row and no additions row derives to {id} and is vacuous.
        self::assertSame(['id'], array_keys(self::derivation('ResourceNoRowDescribes', $rows, $additions, [])));
        self::assertTrue(self::isVacuous(['id']), 'An expectation of {id} alone was not recognised as vacuous, so the assertion below cannot go red.');

        $known = self::knownResources($rows, $additions);
        $resources = [];

        foreach (TransactionBoundaryTest::contractOperations() as $name => $operation) {
            if ('GET' !== $operation->getMethod()) {
                continue;
            }
            self::assertArrayHasKey($name, $rows, \sprintf('%s is a built read with no §4.2 row, so its resource cannot be named.', $name));
            $resources[self::resourceOf($rows[$name]['verbResource'], $known)][] = $name;
        }

        // Control 3 — the domain is not empty.
        self::assertNotSame([], $resources, 'The registry produced no read operation, so the probe examined nothing.');

        $vacuous = [];
        foreach ($resources as $resource => $operations) {
            $expectation = array_keys(self::derivation($resource, $rows, $additions, []));
            if (self::isVacuous($expectation)) {
                $vacuous[] = \sprintf('%s (read by %s) derives to {%s}', $resource, implode(', ', $operations), implode(', ', $expectation));
            }
        }

        self::assertSame([], $vacuous,
            'A built read resource has a derived expectation with nothing beyond id and archived_at. API-23a requires an '
            .'additions row for a resource with no Create* row, or with a Create* row under a different Resource name.');
    }

    /**
     * **API-23 in both directions — every field a built read DTO serializes is
     * derivable by steps 1–3 or listed in §4.4.3, and every field the derivation
     * yields is on the DTO.** Also API-23a: a resource with no `Create*` row under
     * its own name has an additions row. **And one level down:** every entry of an
     * embedded nested list carries exactly what step 1 derives for it plus the
     * additions sentence's members.
     *
     * Domain: the resources the built `GET`s read, as the probe above names them.
     * The DTO is the output class of every registry operation whose §4.2 cell
     * names the resource with a non-`List` verb (they must agree on one class);
     * its fields are its public properties under their `#[SerializedName]`.
     *
     * **The derivation, as applied here, with the readings it takes:**
     * 1. the `Create / <Resource>` row's accepted fields, minus a parent `_id`
     *    the path implies; a remaining `x_id` is expected as `x`, because
     *    API-23b returns it expanded; a `lines[].*` token is `lines`, **and step
     *    1's sub-list exception** (owner ruling Q1(a), 2026-09-15) drops a nested
     *    `n[]` that {@see self::subListedChild()} names — a bounded `List` at the
     *    `Get` path + `/n`, a `Create` at that path, and every `n[].f` accepted
     *    there. A nested field that is kept is an **embedded** list;
     * 2. `id`;
     * 3. `archived_at` iff the resource's table is `soft`. The resource → table
     *    tie is §4.2's `Restore / <Resource>` row (`guard:<table>.deleted_at`),
     *    held equal to `SchemaManifest::softDeletedTables()` in both directions
     *    first, so it is a derivation and not a guess;
     * 4. §4.4.3's additions, read by {@see self::declaredAdditions()}.
     *
     * An embedded entry is expected to carry `{id}` ∪ its `n[].f` sub-fields
     * (a trailing `_id` stripped: API-23b expands it) ∪ the nested additions
     * (`**R also carries `n[].member`**`). Step 3 is not applied to an entry, which
     * has no resource of its own. Every entry of `$.n` in every driven body of a
     * non-`List` operation on the resource is compared.
     *
     * Mutations: `docs/session10/progress-Q1Q2.md` (C4); the first run of row 10
     * is `docs/session9/progress-C5B.md`.
     */
    #[Test]
    public function everyDeclaredFieldIsDerivedOrDeclaredAsAnAddition(): void
    {
        if (!ContractDocument::isAvailable()) {
            self::markTestSkipped('docs/API.md is gitignored; the derivation reads §4.2 and §4.4.3 and has nothing to read without it.');
        }

        $rows = ContractDocument::operationRows();
        $additions = self::declaredAdditions($nestedAdditions);
        $softResources = ContractDocument::restoreGuardTables();
        $operations = TransactionBoundaryTest::contractOperations();

        // Step 1's sub-list exception, as the rule text states it.
        $section = (string) preg_replace('/\s+/', ' ', ContractDocument::sectionBetween('#### 4.4.3 ', '#### 4.4.4 '));
        self::assertStringContainsString('**and except** a nested', $section, '§4.4.3 step 1 no longer states the sub-list exception.');
        self::assertStringContainsString('not an implied part of the parent', $section, '§4.4.3 step 1 no longer grounds the sub-list exception.');

        // Step 1's third exception (O-1, 2026-09-19), as the rule text states it. Asserted before the
        // exception is applied, so the code cannot except a field the document has stopped excepting.
        self::assertStringContainsString('**and except** a create field that is a **snapshot source**', $section,
            '§4.4.3 step 1 no longer states the snapshot-source exception, which owner ruling O-1 put there.');
        self::assertStringContainsString('copies from and does not store', $section,
            '§4.4.3 step 1 no longer states what makes a create field a snapshot source.');

        // The exception's membership, decided from §4.2 + §4.4.3 + the live catalogue and held to the
        // pin in both directions. A resource that starts or stops qualifying is red here.
        $snapshotSources = $this->snapshotSourceExceptions($rows, $additions, $softResources);
        ksort($snapshotSources);
        $snapshotPin = self::SNAPSHOT_SOURCE_EXCEPTIONS;
        ksort($snapshotPin);
        self::assertSame($snapshotPin, $snapshotSources,
            'Step 1\'s snapshot-source exception does not apply to the resources ResponseShapeTest::SNAPSHOT_SOURCE_EXCEPTIONS '
            .'names, or applies to one it does not. Owner ruling O-1 gave the exception one member; widening it is a reviewed '
            .'edit to this file, not something a new create row grants itself.');

        // Control — **clause 2 is decisive, not decoration.** Re-run the predicate against a catalogue in
        // which `sales_order` DOES store `ship_to_address_id`: the field is then a real reference API-23b
        // expands, and the exception must refuse it. Without this control clause 2 is unprovable — no
        // resource in §4.2 today exercises it, so deleting it leaves every assertion green, which was
        // measured before this control existed.
        self::assertSame([], $this->snapshotSourceExceptions($rows, $additions, $softResources,
            fn (string $table): array => [...$this->columnsOf($table), 'ship_to_address_id']),
            'The snapshot-source exception still fires when the table STORES the _id. An `x_id` the row keeps is an '
            .'ordinary reference and API-23b returns it expanded; excepting it would delete a real field from the '
            .'derived shape with nothing to notice.');

        // Control — **clause 3 is decisive too.** With the snapshot fields removed from the additions row
        // there is nothing for the source to derive *into*, and a bare `x_id` would vanish from the shape
        // entirely rather than being replaced.
        self::assertSame([], $this->snapshotSourceExceptions($rows, array_map(
            static fn (array $fields): array => array_values(array_filter($fields,
                static fn (string $field): bool => !str_starts_with($field, 'ship_to_'))),
            $additions), $softResources),
            'The snapshot-source exception still fires when the additions row declares no snapshot field under the '
            .'source\'s prefix, so the excepted field would be derived into nothing at all.');

        // Control 0 — the exception is not vacuous. Without it the derivation really does yield the
        // field the exception removes, so this is the difference the rule makes and not a no-op.
        foreach ($snapshotPin as $exceptedResource => $sources) {
            $without = self::derivation($exceptedResource, $rows, $additions, $softResources);
            $with = self::derivation($exceptedResource, $rows, $additions, $softResources, $snapshotSources);
            foreach ($sources as $source) {
                $derived = substr($source, 0, -3);
                self::assertArrayHasKey($derived, $without,
                    \sprintf('Step 1 does not derive `%s` for %s even without the exception, so the exception removes nothing.', $derived, $exceptedResource));
                self::assertArrayNotHasKey($derived, $with,
                    \sprintf('The snapshot-source exception did not remove `%s` from %s\'s derivation.', $derived, $exceptedResource));
            }
        }

        // Step 2's exception (Q3+Q4, 2026-09-23), as the rule text states it. Asserted before the exception
        // is applied, so the code cannot drop an `id` the document has stopped excepting.
        self::assertStringContainsString('ResponseShapeTest::NO_ID_RESOURCES', $section,
            '§4.4.3 step 2 no longer points at the pinned no-`id` exception that owner ruling Q3+Q4 put there.');

        // Controls for the no-`id` exception, each a planted column list or a planted member.
        self::assertSame([], self::noIdDefects(self::NO_ID_RESOURCES, $this->attributesOf(...)),
            'A NO_ID_RESOURCES member\'s table is missing or has an `id` column, so the exception is stale.');
        self::assertSame(['Permission: its table `permission` has an `id` column, so the no-`id` exception is stale'],
            self::noIdDefects(['Permission'], fn (string $table): array => [...$this->attributesOf($table), 'id']),
            'The no-`id` check accepted a table that has an `id` column.');
        self::assertSame(['CurrentUser: no table `current_user` exists, so the no-`id` exception has nothing to check it against'],
            self::noIdDefects(['CurrentUser'], $this->attributesOf(...)),
            'The no-`id` check accepted a planted member that has no table.');

        // Step 2's singleton exception (G7a), named by the rule text, and its control: a planted member read at an
        // `{id}` path is refused.
        self::assertStringContainsString('ResponseShapeTest::SINGLETON_RESOURCES', $section,
            '§4.4.3 step 2 no longer points at the pinned singleton exception (G7a, RED H-2).');
        self::assertSame(['Role: GetRole reads it at /roles/{id}, a path with a variable, so it is not a singleton'],
            self::singletonDefects(['Role'], $operations, $rows),
            'The singleton check accepted a planted member that is addressed by id.');
        self::assertSame([], self::singletonDefects(self::SINGLETON_RESOURCES, $operations, $rows),
            'A SINGLETON_RESOURCES member is read at a path with a variable, so the exception is stale.');

        // Control 1 — the resource → table tie covers the soft set exactly.
        $tied = array_values($softResources);
        sort($tied);
        $manifest = SchemaManifest::softDeletedTables();
        sort($manifest);
        self::assertNotSame([], $manifest, 'SchemaManifest declares no soft table.');
        self::assertSame($manifest, $tied, '§4.2\'s Restore guards and SchemaManifest\'s soft tables disagree, so step 3 cannot be derived.');
        self::assertNotSame([], $additions, '§4.4.3\'s additions table yielded no rows.');

        // Control 2 — the comparison reports both directions.
        self::assertSame(['carries `extra`', 'lacks `missing`'],
            self::compare(['id' => 'step 2', 'missing' => 'probe'], ['id', 'extra']),
            'The comparison does not report both directions, so the assertion below cannot go red on one of them.');

        $known = self::knownResources($rows, $additions);
        $resources = [];
        foreach ($operations as $name => $operation) {
            if ('GET' === $operation->getMethod()) {
                self::assertArrayHasKey($name, $rows, $name.' is a built read with no §4.2 row.');
                $resources[self::resourceOf($rows[$name]['verbResource'], $known)][] = $name;
            }
        }

        // Control 3 — the domain is not empty.
        self::assertNotSame([], $resources, 'The registry produced no read operation, so nothing was compared.');

        $defects = [];

        // Orphans — a nested addition names a list the derivation keeps embedded.
        foreach ($nestedAdditions as $resource => $lists) {
            $embedded = [];
            self::derivation($resource, $rows, $additions, $softResources, embedded: $embedded);
            foreach (array_keys($lists) as $nested) {
                if (!\array_key_exists($nested, $embedded)) {
                    $defects[] = \sprintf('%s\'s additions name %s[].%s, but %s is not an embedded field of %s', $resource, $nested,
                        implode(', '.$nested.'[].', $lists[$nested]), $nested, $resource);
                }
            }
        }

        $bodies = null;
        $entriesExamined = 0;
        $noIdSeen = [];
        $singletonSeen = [];
        foreach ($resources as $resource => $readers) {
            $class = self::dtoClassOf($resource, $rows, $operations);
            $embedded = [];
            $expected = self::derivation($resource, $rows, $additions, $softResources, $snapshotSources, $defects, $embedded);
            if (\in_array($resource, self::NO_ID_RESOURCES, true)) {
                // Control — the pin is what makes the difference: without it the DTO really lacks `id`.
                self::assertContains('lacks `id`', self::compare($expected, self::serializedFields($class)),
                    $resource.' is in NO_ID_RESOURCES but its DTO carries `id`, so the exception excepts nothing.');
                unset($expected['id']);
                $noIdSeen[] = $resource;
            }
            if (\in_array($resource, self::SINGLETON_RESOURCES, true)) {
                self::assertContains('lacks `id`', self::compare($expected, self::serializedFields($class)),
                    $resource.' is in SINGLETON_RESOURCES but its DTO carries `id`, so the exception excepts nothing.');
                unset($expected['id']);
                $singletonSeen[] = $resource;
            }

            $hasCreate = [] !== array_filter($rows, static fn (array $row): bool => 'Create / '.$resource === $row['verbResource']);
            if (!$hasCreate && !\array_key_exists($resource, $additions)) {
                $defects[] = $resource.' has no Create row under its own name and no additions row (API-23a)';
            }

            foreach (self::compare($expected, self::serializedFields($class)) as $difference) {
                $field = (string) preg_replace('/^.*`([^`]+)`$/', '$1', $difference);
                $defects[] = \sprintf('%s (%s, read by %s) %s%s', $resource, $class, implode(', ', $readers), $difference,
                    str_starts_with($difference, 'lacks') ? ', which '.$expected[$field].' declares' : ', which is neither derivable by steps 1–3 nor listed in §4.4.3');
            }

            // The nested half: every entry of each embedded list, in every driven
            // body of a non-List operation on this resource.
            foreach ($embedded as $nested => $createOperation) {
                $entry = ['id' => 'step 2'];
                foreach (ContractDocument::nestedAcceptedFields($createOperation, $nested) as $sub) {
                    $entry[str_ends_with($sub, '_id') ? substr($sub, 0, -3) : $sub] ??= 'step 1';
                }
                foreach ($nestedAdditions[$resource][$nested] ?? [] as $member) {
                    $entry[$member] ??= 'the additions sentence';
                }

                $bodies ??= $this->drivenBodies();
                $observed = 0;
                foreach ($operations as $name => $operation) {
                    if (1 !== preg_match('/^(?!List )[A-Za-z]+ \/ '.$resource.'$/', $rows[$name]['verbResource'] ?? '')) {
                        continue;
                    }
                    foreach ((array) (($bodies[$name] ?? [])[$nested] ?? []) as $item) {
                        ++$observed;
                        foreach (self::compare($entry, array_keys((array) $item)) as $difference) {
                            $member = (string) preg_replace('/^.*`([^`]+)`$/', '$1', $difference);
                            $defects[] = \sprintf('%s %s[] entry (%s) %s%s', $resource, $nested, $name, $difference,
                                str_starts_with($difference, 'lacks')
                                    ? ', which '.$entry[$member].' declares'
                                    : ', which step 1 does not derive and no additions sentence adds');
                        }
                    }
                }
                $entriesExamined += $observed;
                if (0 === $observed) {
                    $defects[] = \sprintf('%s %s[]: no entry was observed in any driven body, so the nested half compared nothing', $resource, $nested);
                }
            }
        }

        self::assertSame([], $defects, 'API-23: a built read DTO and its derived field list disagree.');
        self::assertSame(self::NO_ID_RESOURCES, $noIdSeen, 'A NO_ID_RESOURCES member is not a built read resource, so its exception has no subject.');
        self::assertSame(self::SINGLETON_RESOURCES, $singletonSeen, 'A SINGLETON_RESOURCES member is not a built read resource, so its exception has no subject.');
        self::assertGreaterThan(0, $entriesExamined, 'No embedded list entry was compared, so the nested half had no subject.');
    }

    /**
     * **API-23b — no response field ending `_id` is returned unexpanded (other
     * than `subject_id` and `source_id`), and an expansion carries the id and the
     * display field only.**
     *
     * Subject: the serialized body of every operation in the registry, each driven
     * to success by {@see OperationSuccessRecipes}, walked at every depth. An
     * **expansion** is an object-valued member (or an object in a list member)
     * carrying `id`, other than the envelope's `items` and a nested collection §4.2
     * declares as `name[].field` (`lines`) — those are the resource's own rows, not
     * references. The display field is derived, not chosen: the referenced row is
     * found by its id in the schema's tables, and {@see self::displayMembers()}
     * applies the chain to that table's columns — `name` where it has one, else
     * `code`, else `sku`, else its document number, else `display_name`.
     * **Reading taken:** `app_user` has no `name` column and its name column is
     * `display_name`, which is what §4.4.3 writes for `created_by`.
     *
     * **Document numbers are derived from the schema, not from a `*_number`
     * suffix:** {@see self::documentNumberColumns()} reads the live-unique
     * `*_number_live` / `*_number_unique` indexes, which are exactly `IA.md` R-1's
     * five, so `line_number` or a future `tax_number` earns nothing from the
     * suffix. **Clause (ii) is owner ruling Q-A (2026-09-15, "Yes, everywhere"):**
     * every reference to the one table the clause names — read from §4.4.3's text,
     * never written here — also carries `sku`, unless `sku` is already its display
     * field. It is keyed on that table's name, so another table with a `sku`
     * column gains nothing. **Clause (iii) is owner ruling Q-1(iii) (2026-12-02,
     * BK-48):** every reference to the one table it names (read from the text the
     * same way, never written here) also carries the one column it names — today
     * `customer` and `code` — and no other table gains that column.
     *
     * **Clause (i) is owner ruling Q1(b) (2026-09-15):** a reference to a row of a
     * sub-listed line table displays `{id, line_number}` and nothing else, and it
     * takes precedence over clause (ii). The set is
     * {@see self::subListedLineTables()}'s, derived from §4.2 and the schema. No
     * bare reference is excused: until that ruling a goods receipt's
     * `lines[].purchase_order_line_id` was, by a registry this test no longer has.
     *
     * Controls inside this method: recipes equal the registry and each answered its
     * success status; at least one expansion was examined and resolved to a table;
     * the walker flags a planted bare `supplier_id` and a planted three-member
     * expansion; clause (i)'s set contains `purchase_order_line`, and its
     * guardless mapping throws on a planted missing table and a planted
     * `line_number` column; clause (i)'s rule text is present; clause (ii)'s table is read from the document
     * exactly once and has a `sku` column; clause (iii)'s table and member are read from the document exactly once
     * and the table has that column; the document-number indexes are
     * exactly six; and planted calls of the pure rule pin each branch.
     *
     * **What this does not check:** the display **values** and the key names (the
     * expansion's key is the `_id` field's name less `_id`). Both are pinned per
     * operation where the expansion is built (`GoodsReceiptCreateTest` for
     * `storage_location`, `PurchaseOrderReadTest` for a line's `inventory_item`).
     *
     * Mutations: `docs/session9/progress-C5B.md` row 11; `docs/session10/progress-R1.md`.
     */
    #[Test]
    public function everyReferenceIsExpanded(): void
    {
        if (!ContractDocument::isAvailable()) {
            self::markTestSkipped('docs/API.md is gitignored; the nested collections §4.2 declares are read from it.');
        }

        $nested = self::nestedCollections();
        self::assertNotSame([], $nested, '§4.2 declares no nested collection, so the sub-row carve-out was read from nothing.');

        $planted = [];
        self::walkReferences(['supplier_id' => 'x', 'supplier' => ['id' => 'x', 'name' => 'n', 'code' => 'c']], '$', $nested, $planted);
        self::assertCount(1, array_filter($planted, static fn (array $p): bool => 'bare' === $p[0]), 'The walker missed a planted bare supplier_id.');
        self::assertCount(1, array_filter($planted, static fn (array $p): bool => 'expansion' === $p[0]), 'The walker missed a planted expansion.');

        // Control — the opaque-`metadata` exemption (audit reads C1, M-3) is by PATH: an entry's `metadata` is skipped, a
        // `metadata_x` beside it and a `metadata` outside `$.items[n]` are still walked (mutation M15 narrows it → red).
        $planted = [];
        self::walkReferences(['items' => [['metadata' => ['customer_id' => 'x', 'role' => ['id' => 'r']], 'metadata_x' => ['customer_id' => 'x']]],
            'metadata' => ['customer_id' => 'x']], '$', $nested, $planted);
        self::assertSame(['$.items[0].metadata_x.customer_id', '$.metadata.customer_id'],
            array_column(array_filter($planted, static fn (array $p): bool => 'bare' === $p[0]), 1),
            'The opaque-metadata exemption is not exactly $.items[n].metadata.');
        self::assertSame([], array_filter($planted, static fn (array $p): bool => 'expansion' === $p[0]),
            'An object inside an entry\'s opaque metadata was read as a reference expansion.');

        // Clause (ii)'s table, read from the ruling's own text rather than written
        // here. This match is also clause (ii)'s rule-text assertion.
        $section = (string) preg_replace('/\s+/', ' ', ContractDocument::sectionBetween('#### 4.4.3 ', '#### 4.4.4 '));
        self::assertSame(1, preg_match_all('/\*\*\(ii\) Every reference to `([a-z_]+)` also carries `sku`/', $section, $clause),
            '§4.4.3 does not state API-23b clause (ii) exactly once, so the table that carries sku cannot be read.');
        $skuTable = $clause[1][0];
        self::assertArrayHasKey($skuTable, SchemaManifest::TABLES, \sprintf('Clause (ii) names `%s`, which is not a table.', $skuTable));
        self::assertContains('sku', $this->columnsOf($skuTable), \sprintf('Clause (ii) names `%s`, which has no `sku` column.', $skuTable));

        // Clause (iii)'s table and member (owner ruling Q-1(iii), 2026-12-02, BK-48), read the same way: the ruling's own
        // text names both. This match is also clause (iii)'s rule-text assertion.
        self::assertSame(1, preg_match_all('/\*\*\(iii\) Every reference to `([a-z_]+)` also carries `([a-z_]+)`/', $section, $clause),
            '§4.4.3 does not state API-23b clause (iii) exactly once, so the table that carries its extra member cannot be read.');
        [$clauseThreeTable, $clauseThreeMember] = [$clause[1][0], $clause[2][0]];
        self::assertArrayHasKey($clauseThreeTable, SchemaManifest::TABLES, \sprintf('Clause (iii) names `%s`, which is not a table.', $clauseThreeTable));
        self::assertContains($clauseThreeMember, $this->columnsOf($clauseThreeTable),
            \sprintf('Clause (iii) names `%s`, which has no `%s` column.', $clauseThreeTable, $clauseThreeMember));
        self::assertNotSame($skuTable, $clauseThreeTable, 'Clauses (ii) and (iii) name the same table; the map below would lose one.');
        /** @var array<string, string> $ruledExtras table => the one member a ruling clause adds to every reference to it */
        $ruledExtras = [$skuTable => 'sku', $clauseThreeTable => $clauseThreeMember];

        // Control — the document numbers are IA.md R-1's five plus the sales return's `RET-` (sales step 7 R1,
        // 2026-10-01: `sales_return_number_unique`, six digits like the rest). Moved deliberately from 5 in the commit
        // that created the sixth number; a reference to a return displays `{id, sales_return_number}`. And the credit
        // note's `CN-` (sales step 7 C0, 2026-10-01: `credit_note_number_unique`): moved deliberately from 6 to 7 in the
        // commit that created the seventh number; a reference to a credit note displays `{id, credit_note_number}`.
        // ⚠ Owed to `UX`: IA.md R-1 / D-f prose still says "five document numbers".
        $documentNumbers = $this->documentNumberColumns();
        self::assertSame(7, \count($documentNumbers),
            'The live-unique *_number indexes are not IA.md R-1\'s five document numbers plus the sales return\'s and the credit note\'s: '.json_encode($documentNumbers));

        // Planted controls — each branch of the pure rule, with clause (ii)'s
        // and clause (iii)'s tables passed explicitly.
        $planted = [
            'no bare line_number display' => [['x', ['id', 'line_number'], false, null], null],
            'clause (i)' => [['x', ['id', 'line_number'], true, null], ['id', 'line_number']],
            'clause (ii) on the named table' => [['inventory_item', ['id', 'name', 'sku'], false, null], ['id', 'name', 'sku']],
            'a different table with a sku column does not gain sku' => [['supplier_product', ['id', 'name', 'sku'], false, null], ['id', 'name']],
            'the ruled table without sku is loud' => [['inventory_item', ['id', 'name'], false, null], null],
            'a different table with a code column does not gain code' => [['warehouse', ['id', 'name', 'code'], false, null], ['id', 'name']],
            'clause (iii) on customer' => [['customer', ['id', 'name', 'code'], false, null], ['code', 'id', 'name']],
            'the ruled customer table without code is loud' => [['customer', ['id', 'name'], false, null], null],
            'clause (i) takes precedence over (ii)' => [['inventory_item', ['id', 'name', 'sku', 'line_number'], true, null], ['id', 'line_number']],
            'unless sku is already the display field' => [['inventory_item', ['id', 'sku'], false, null], ['id', 'sku']],
            'no *_number spread' => [['x', ['id', 'tax_number'], false, null], null],
            'document number' => [['purchase_order', ['id', 'order_number'], false, 'order_number'], ['id', 'order_number']],
        ];
        foreach ($planted as $label => [[$table, $columns, $subListed, $number], $expected]) {
            self::assertSame($expected, self::displayMembers($table, $columns, $subListed, $number, ['inventory_item' => 'sku', 'customer' => 'code']),
                'The display rule is wrong on a planted case: '.$label.'.');
        }

        // Clause (i)'s rule text, and its set.
        self::assertStringContainsString('**(i) A reference to a row of a sub-listed line table displays its `line_number`.**', $section,
            '§4.4.3 no longer states API-23b clause (i).');
        self::assertStringContainsString('**Clause (i) takes precedence:**', $section, '§4.4.3 no longer says clause (i) takes precedence.');

        try {
            self::tableOfGuardlessCandidate('NoSuchThing', SchemaManifest::TABLES, static fn (string $table): array => []);
            self::fail('tableOfGuardlessCandidate() did not fail on a candidate with no table.');
        } catch (\LogicException $e) {
            self::assertStringContainsString('NoSuchThing', $e->getMessage());
        }
        try {
            self::tableOfGuardlessCandidate('CustomerContact', SchemaManifest::TABLES, static fn (string $table): array => ['id', 'line_number']);
            self::fail('tableOfGuardlessCandidate() did not fail on a guardless candidate with a line_number column.');
        } catch (\LogicException $e) {
            self::assertStringContainsString('CustomerContact', $e->getMessage());
        }
        self::assertSame('supplier_product', self::tableOfGuardlessCandidate('SupplierProduct', SchemaManifest::TABLES, static fn (string $table): array => ['id', 'sku']));

        $subListedLineTables = $this->subListedLineTables();
        self::assertNotSame([], $subListedLineTables, 'Clause (i) derived no sub-listed line table, so it was read from nothing.');
        self::assertContains('purchase_order_line', $subListedLineTables, 'Clause (i)\'s set does not contain purchase_order_line.');

        $defects = [];
        $examined = 0;
        $offeredExamined = [];
        $clauseThreeExaminedBy = [];

        foreach ($this->drivenBodies() as $name => $body) {
            $found = [];
            self::walkReferences($body, '$', $nested, $found);

            foreach ($found as [$kind, $where, $value]) {
                if ('bare' === $kind) {
                    $defects[] = \sprintf('%s returns %s unexpanded', $name, $where);
                    continue;
                }

                ++$examined;
                // Users slice 1 C3 (RED M-1): the picker's two nested reference paths must be examined, not merely allowed.
                if ('ListOfferedRoles' === $name) {
                    if (1 === preg_match('/^\$\.items\[\d+\]\.conflicts_with\[\d+\]\.role$/', $where)) {
                        $offeredExamined['conflicts_with[*].role'] = true;
                    } elseif (1 === preg_match('/^\$\.items\[\d+\]\.margin_exposure_with\[\d+\]$/', $where)) {
                        $offeredExamined['margin_exposure_with[*]'] = true;
                    }
                }
                $want = $this->expectedMembers((string) $value['id'], $ruledExtras, $documentNumbers, $subListedLineTables);
                $members = array_keys($value);
                sort($members);
                if (null === $want && $this->isARuledShape((string) $value['id'], $members)) {
                    continue;
                }
                if (null === $want || $want !== $members) {
                    $defects[] = \sprintf('%s: the expansion at %s carries [%s], not [%s]', $name, $where, implode(', ', $members),
                        null === $want ? 'id and a display field — no table holding that id has one' : implode(', ', $want));
                } elseif (\in_array($clauseThreeMember, $want, true) && \in_array('name', $want, true)) {
                    $clauseThreeExaminedBy[$name] = true;
                }
            }
        }

        self::assertGreaterThan(0, $examined, 'No expansion was examined, so the display-field half had no subject.');
        // Control — clause (iii) had a subject on each resource that serves a customer reference today (BK-48 M-6): at
        // least one operation of each examined a `{id, code, name}` expansion. A recipe that stops driving one leaves
        // that resource's clause unchecked, so it fails here rather than passing on nothing.
        foreach ([
            'SalesOrder' => ['GetSalesOrder', 'CreateSalesOrder', 'UpdateSalesOrder', 'RestoreSalesOrder', 'ConfirmSalesOrder', 'CancelSalesOrder', 'ListSalesOrders'],
            'Invoice' => ['GetInvoice', 'IssueInvoice', 'PayInvoice', 'ReverseInvoicePayment', 'VoidInvoice', 'ListInvoices'],
            'PickList' => ['GetPickList'],
            'PickQueueEntry' => ['ListPickQueueEntries'],
            // BK-53 and BK-68.
            'Fulfilment' => ['GetFulfilment', 'CreateFulfilment', 'ListFulfilments'],
            'SalesReturn' => ['GetSalesReturn', 'CreateSalesReturn', 'CreateAdjustmentDecision', 'ListSalesReturns'],
            'CreditNote' => ['GetCreditNote', 'IssueCreditNote', 'IssueAdjustmentCreditNote', 'ListCreditNotes'],
        ] as $resource => $operations) {
            self::assertNotSame([], array_intersect($operations, array_keys($clauseThreeExaminedBy)),
                \sprintf('No %s operation examined a clause (iii) customer expansion, so the clause had no subject there.', $resource));
        }
        ksort($offeredExamined);
        self::assertSame(['conflicts_with[*].role' => true, 'margin_exposure_with[*]' => true], $offeredExamined,
            'ListOfferedRoles\' nested references were not examined: its recipe must seed a conflicting pair and a margin pair (RED M-1).');
        self::assertSame([], $defects, 'API-23b: a reference is returned unexpanded, or an expansion carries more than its id and display field.');
    }

    /**
     * **P-6 / API-6 — no response carries `tenant_id` or `tenantId`, at any
     * depth, including inside a cursor.**
     *
     * Subject: the serialized body of every operation in the registry, each driven
     * to success by {@see OperationSuccessRecipes}, walked recursively. A string
     * member named `next_cursor` or `previous_cursor` is base64url-decoded and, if
     * it is JSON, walked too — §4.4.3 names the cursor as a place one would hide.
     *
     * Controls inside this method: recipes equal the registry and each answered its
     * success status; the walker finds a planted `tenantId` at depth three and a
     * planted `tenant_id` inside an encoded cursor; at least one body and at least
     * one cursor were walked.
     *
     * Mutations: `docs/session9/progress-C5B.md` row 12.
     *
     * **Residual non-coverage (V1-R-9, recorded 2026-09-16, V4 B4e; from the V1
     * RED review, not re-measured here):** the walk matches **key names** only. A
     * tenant uuid carried under any other key (`workspace_id`, `owner.tenant`), or
     * as a value with no telling key, is not seen; nor is the `tenant_id` claim
     * inside `IssueToken`'s access token, which D-5 puts there on purpose.
     * Owner: BE-LEAD. Trigger to revisit: the first expansion or field that carries
     * a tenant-scoped id under another key — then also walk values for the
     * fixture tenants' uuids, with the token allow-listed.
     *
     * **BK-18 R18-a — the same walk also holds every served row id to a canonical
     * uuid** (lower-case RFC 9562 text; the v4 nibble stays D-12's CHECK and
     * `IdentifierGenerationTest`). An operation DECLARES a row id when its 2xx JSON
     * schema in the regenerated spec has `properties.id` (its `body.id` is checked)
     * or its `properties.items.items` — a `$ref` or inline — has `properties.id`
     * (every `body.items[*].id` is checked). Keyed on the presence of `id`, never on
     * `format`, so this half does not lean on
     * {@see OpenApiContractTest::everyResourceRootTypesItsIdAsAUuid}. Folded in here so
     * the registry is not driven a fourth time.
     *
     * Controls: (i) the registry's names are exactly the spec's operationIds; (ii) the
     * predicate rejects planted `''`, an upper-case, a braced and the nil uuid and a
     * 35-character string, and accepts one `Uuid::v4()`; (iii) PER OPERATION: the
     * driven bodies in which at least one id was checked, together with
     * {@see self::LIST_PAGES_EMPTY_BY_RECIPE}, are exactly the declaring operations
     * plus the ` (limit=1)` twin of each declaring list that pages — so a list page
     * that came back empty is red, never silently skipped.
     *
     * Assertion order: P-6's assertions first and unchanged, then the id failures,
     * then control (iii). The two halves share one method, so a P-6 failure masks the
     * id half until it is fixed, and vice versa; run the method again after fixing
     * either. Ids inside nested references (`customer.id` …) are out of scope here:
     * `OpenApiContractTest::everyReferenceTypesItsIdAsAUuid` types them and
     * `everyReferenceIsExpanded` checks their shape.
     */
    #[Test]
    public function noResponseCarriesATenantIdentifier(): void
    {
        $plantedCursor = rtrim(strtr(base64_encode((string) json_encode(['k' => 'a', 'tenant_id' => 'x'])), '+/', '-_'), '=');
        $planted = [];
        $cursors = 0;
        self::walkTenantKeys(['a' => [['b' => ['tenantId' => 1]]], 'next_cursor' => $plantedCursor], '$', $planted, $cursors);
        self::assertSame(['$.a[0].b.tenantId', '$.next_cursor<decoded>.tenant_id'], $planted, 'The walker missed a planted tenant identifier.');

        $found = [];
        $cursors = 0;
        $walked = 0;
        $bodies = $this->drivenBodies();
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('booted'));
        $declared = self::operationsDeclaringARowId($spec);
        $idFailures = [];
        $checked = [];
        foreach ($bodies as $name => $body) {
            if (null === $body) {
                continue;
            }
            ++$walked;
            $keys = [];
            self::walkTenantKeys($body, '$', $keys, $cursors);
            foreach ($keys as $where) {
                $found[] = $name.' at '.$where;
            }

            // BK-18 R18-a: every row id this operation declares is a canonical uuid.
            $kind = $declared[self::operationOf((string) $name)] ?? null;
            $ids = [];
            if ('object' === $kind) {
                $ids['$.id'] = $body['id'] ?? null;
            } elseif ('ref-list' === $kind || 'inline-list' === $kind) {
                foreach ((array) ($body['items'] ?? []) as $index => $item) {
                    $ids['$.items['.$index.'].id'] = \is_array($item) ? ($item['id'] ?? null) : null;
                }
            }
            foreach ($ids as $where => $value) {
                if (!self::isCanonicalUuid($value)) {
                    $idFailures[] = $name.' at '.$where.': '.var_export($value, true);
                }
            }
            if ([] !== $ids) {
                $checked[] = (string) $name;
            }
        }

        self::assertGreaterThan(0, $walked, 'No response body was walked.');
        self::assertGreaterThan(0, $cursors, 'No cursor was decoded, so the inside-a-cursor half had no subject.');
        self::assertSame([], $found, 'P-6: a response carries a tenant identifier.');

        // BK-18 R18-a, control (ii): the predicate on planted values.
        $v4 = Uuid::v4()->toRfc4122();
        foreach (['', strtoupper($v4), '{'.$v4.'}', '00000000-0000-0000-0000-000000000000', substr($v4, 0, 35)] as $bad) {
            self::assertFalse(self::isCanonicalUuid($bad), 'The uuid predicate accepted '.var_export($bad, true).'.');
        }
        self::assertTrue(self::isCanonicalUuid($v4), 'The uuid predicate refused a freshly minted v4 uuid.');

        // Control (i): the registry is the spec's operations, so no declaring operation can go undriven.
        $registry = TransactionBoundaryTest::contractOperations();
        $registryNames = array_keys($registry);
        sort($registryNames);
        $specIds = array_map(static fn (array $data): string => (string) ($data['operation']['operationId'] ?? ''), array_values(GeneratedSpec::operations($spec)));
        sort($specIds);
        self::assertSame($registryNames, $specIds, 'The registry\'s operations are not the spec\'s operationIds.');

        self::assertSame([], $idFailures, "A served row id is not a canonical uuid:\n".implode("\n", $idFailures));

        // Control (iii), per operation: every declaring operation and each paging list's limit=1 twin had an id checked.
        $expected = array_keys($declared);
        foreach ($declared as $operationId => $kind) {
            if ('object' !== $kind && isset($registry[$operationId]) && 'GET' === $registry[$operationId]->getMethod()
                && (bool) $registry[$operationId]->getParameters()?->has('limit')) {
                $expected[] = $operationId.' (limit=1)';
            }
        }
        // BK-18 R18-f/g C1: each extra variant of a declaring operation must have had an id checked too (no limit=1 twin).
        foreach (array_keys($this->extraDrives()) as $extra) {
            if (isset($declared[self::operationOf($extra)])) {
                $expected[] = $extra;
            }
        }
        $pinFailures = [];
        foreach (self::LIST_PAGES_EMPTY_BY_RECIPE as $key) {
            if (!\in_array($key, $expected, true)) {
                $pinFailures[] = $key.' is pinned in LIST_PAGES_EMPTY_BY_RECIPE but declares no row id';
            } elseif ([] !== ($bodies[$key]['items'] ?? null)) {
                $pinFailures[] = $key.' is pinned in LIST_PAGES_EMPTY_BY_RECIPE but its page was not empty';
            }
        }
        self::assertSame([], $pinFailures, implode("\n", $pinFailures));
        $observed = array_values(array_unique(array_merge($checked, self::LIST_PAGES_EMPTY_BY_RECIPE)));
        sort($observed);
        sort($expected);
        self::assertSame($expected, $observed, "The operations declaring a row id (expected) and those whose body had one checked (actual):\n"
            .'never checked: '.implode(', ', array_diff($expected, $observed))."\nchecked but not declared: ".implode(', ', array_diff($observed, $expected)));
    }

    /**
     * BK-18 R18-c T-C2 control (iii): the members of a served resource component the spec leaves out of `required`, each
     * with its reason. Pinned two-way against the served spec. It exempts nothing from (a)-(c).
     *
     * @var array<string, string>
     */
    private const MEMBERS_ABSENT_FOR_SOME_CALLERS = [
        'SalesReturn.adjustment_decision_owed' => 'absent without invoice.view (PC-9); AdjustmentDecisionTest',
        'SalesReturn.credit_blocked_by_payment' => 'absent without invoice.view (PC-9, RED-4 M4-1); SalesReturnCreateTest',
    ];

    /**
     * BK-18 R18-c T-C2 control (ii)(b)'s exceptions: nested object nodes reachable from a 2xx schema that no driven body
     * carries a value for, each with its reason. Pinned two-way. A recipe change is preferred over an entry.
     *
     * Each pinned subtree's `required` predates R18-c and is held against its PHP class by
     * `OpenApiContractTest::everyServedListOfObjectsIsItsElementClass`; the pin only means this test has not yet added its
     * on-the-wire check there.
     *
     * Emptied by {@see self::extraDrives()} (BK-18 R18-f/g C1, which closed R18-c D-5); a node no driven body reaches is
     * red. A new entry needs its reason, and a recipe or an extra drive is preferred over one.
     *
     * @var array<string, string>
     */
    private const NESTED_NODES_NO_RECIPE_REACHES = [];

    /**
     * BK-18 R18-g T-G3, (f)'s exceptions: `format: date-time` members reachable from a 2xx schema that no driven body
     * carries a non-null value for, each with its reason, so (d) never saw one. Pinned two-way. A recipe or an extra drive
     * that reaches one is preferred over an entry; when one is reached, delete it.
     *
     * @var array<string, string>
     */
    private const INSTANTS_NO_DRIVEN_BODY_SHOWS = [
        'Customer.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'Item.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'PurchaseOrder.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'PurchaseOrderLine.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'Role.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'SalesOrder.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'SalesOrderLine.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'StorageLocation.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'Supplier.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'User.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
        'Warehouse.archived_at' => self::ONLY_LIVE_ROWS_ARE_DRIVEN,
    ];

    /** The reason shared by every `archived_at` entry above (measured 2026-11-19, BK-18 R18-f/g C2). */
    private const ONLY_LIVE_ROWS_ARE_DRIVEN = 'null in every driven body: the recipes and extra drives read live rows only, and no `?archived=true` view is driven (PO: whether to drive Archived views before 2b)';

    /**
     * BK-18 R18-c T-C2. Every driven 2xx JSON body, walked together with its operation's 2xx schema (by operationId, from
     * the regenerated spec): at each object node that has `properties`, (a) every `required` name is a key of the value —
     * the description never promises a key the server omits; (b) every key of the value is in `properties`; (c) a `null`
     * value only where the member's type admits `null`. Object or list is decided from the schema node, never from the PHP
     * value (`json_decode` collapses `{}` and `[]`). A `null` value is checked by (c) at its member and never descended
     * into, whatever form the nullable type takes (`anyOf` with `{type: null}`, or a type array containing `null`). A schema
     * node with no `properties` (a free-form object, today only `AuditLogEntryCollection.items[].metadata`) is opaque:
     * (a)-(c) do not apply below it.
     *
     * Controls, here: (i) planted values on a copy of the driven `GetWarehouse` body (a removed `archived_at`, a `null`
     * `name`, an extra key `zz`) are each reported, the unplanted body reports nothing, and an arbitrary key under the
     * opaque `metadata` is not reported; (ii) coverage — (a) every one of the served resource components had an object
     * value checked; (b) every nested object node with `properties` reachable from a 2xx schema had a value checked,
     * except {@see self::NESTED_NODES_NO_RECIPE_REACHES}; (iii) {@see self::MEMBERS_ABSENT_FOR_SOME_CALLERS} == the
     * members of the served resource components that the spec leaves out of `required`.
     *
     * BK-18 R18-g, on the same walk (no second drive): (d) a value at a `format: date-time` member parses with
     * `Rfc3339Timestamp::parse()` and keeps one of the two shapes the readers serve (`RFC3339_EXTENDED`, `RFC3339`); (e) a
     * string at a member with no `format` that parses is an undeclared instant; (f) the date-time members never seen
     * non-null equal {@see self::INSTANTS_NO_DRIVEN_BODY_SHOWS}, two-way. Controls on the planted `GetWarehouse` copy: an
     * `archived_at` that parses but does not keep its shape, one that does not parse, and an instant planted at `name`, each
     * reported by exactly its half.
     *
     * Not covered: completeness (that every always-present member is listed) is
     * `OpenApiContractTest::everyServedListOfObjectsIsItsElementClass`'s, by reflection — it is not observable here (a
     * recipe caller holding `invoice.view` sees both skip members present). Nor are these paths driven: identical-retry
     * replays of a create, `?archived=true` views, pages reached by following `after`/`before`, callers other than each
     * recipe's principal. Believed safe because every member of a served resource is constructor-promoted (always
     * initialised) and none carries `#[Groups]`, `#[Ignore]`, `ApiProperty(security:/readable:)` or a custom normalizer;
     * a change that adds one extends this test.
     */
    #[Test]
    public function everyServedBodyCarriesItsRequiredMembers(): void
    {
        $bodies = $this->drivenBodies();
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('booted'));
        $schemas = $spec['components']['schemas'] ?? [];

        $bodySchema = [];
        $served = [];
        foreach (GeneratedSpec::operations($spec) as $data) {
            foreach ($data['operation']['responses'] ?? [] as $status => $response) {
                $schema = $response['content']['application/json']['schema'] ?? null;
                if ((int) $status < 200 || (int) $status > 299 || !\is_array($schema)) {
                    continue;
                }
                $bodySchema[(string) $data['operation']['operationId']] = $schema;
                if (isset($schema['$ref'])) {
                    $served[] = self::componentName((string) $schema['$ref']);
                }
            }
        }
        $served = array_values(array_unique($served));
        sort($served);
        self::assertNotSame([], $served, 'Anti-vacuity: some 2xx body is a component.');

        // (i) the predicate on planted values.
        self::assertArrayHasKey('GetWarehouse', $bodies);
        $warehouse = $bodies['GetWarehouse'];
        self::assertIsArray($warehouse);
        $check = static function (mixed $body, string $operation) use ($bodySchema, $schemas): array {
            $defects = [];
            $components = [];
            $nodes = [];
            $instants = [];
            self::walkBody($body, $bodySchema[$operation], '', '$', $schemas, $defects, $components, $nodes, $instants);

            return $defects;
        };
        self::assertSame([], $check($warehouse, 'GetWarehouse'), 'Control (i): the unplanted GetWarehouse body.');
        $missing = $warehouse;
        unset($missing['archived_at']);
        self::assertSame(['$: required member archived_at is missing'], $check($missing, 'GetWarehouse'), 'Control (i): a removed member.');
        self::assertSame(['$.name: null, but its type does not admit null'], $check(['name' => null] + $warehouse, 'GetWarehouse'), 'Control (i): a null member.');
        self::assertSame(['$: key zz is not a declared property'], $check($warehouse + ['zz' => 1], 'GetWarehouse'), 'Control (i): an undeclared key.');
        $audit = $bodies['ListAuditLogEntries'] ?? null;
        self::assertIsArray($audit);
        self::assertNotSame([], $audit['items'] ?? [], 'Control (i): ListAuditLogEntries has a row to plant into.');
        $audit['items'][0]['metadata'] = ['zz' => 1];
        self::assertSame([], $check($audit, 'ListAuditLogEntries'), 'Control (i): a key under the opaque metadata object is not reported.');
        // (i), BK-18 R18-g: (d)'s round-trip half, (d)'s parse half and (e), each alone.
        self::assertSame(['$.archived_at: "2026-10-01T00:00:00+0000" is an instant that does not keep a served shape (RFC3339_EXTENDED or RFC3339)'],
            $check(['archived_at' => '2026-10-01T00:00:00+0000'] + $warehouse, 'GetWarehouse'), 'Control (i): (d) round-trip half, parse half green.');
        self::assertSame(['$.archived_at: "2026-02-30T00:00:00Z" is declared a date and time, but Rfc3339Timestamp::parse() refuses it'],
            $check(['archived_at' => '2026-02-30T00:00:00Z'] + $warehouse, 'GetWarehouse'), 'Control (i): (d) parse half.');
        self::assertSame(['$.name: "2026-11-18T09:30:00.000+00:00" is an instant, but the member is not declared format: date-time'],
            $check(['name' => '2026-11-18T09:30:00.000+00:00'] + $warehouse, 'GetWarehouse'), 'Control (i): (e).');

        // The walk over every driven body.
        $defects = [];
        $components = [];
        $nodes = [];
        $instants = [];
        foreach ($bodies as $name => $body) {
            $operation = self::operationOf((string) $name);
            if (null === $body || !isset($bodySchema[$operation])) {
                continue;
            }
            $found = [];
            self::walkBody($body, $bodySchema[$operation], '', '$', $schemas, $found, $components, $nodes, $instants);
            foreach ($found as $defect) {
                $defects[] = $name.' '.$defect;
            }
        }

        // (ii)(a) every served resource component had an object value checked.
        self::assertSame([], array_values(array_diff($served, array_keys($components))), 'Control (ii)(a): served resource components no driven body reached.');

        // (ii)(b) every reachable nested object node had a value checked, except the pin.
        $reachable = [];
        $reachableInstants = [];
        foreach ($served as $component) {
            self::reachableNodes($schemas[$component] ?? [], $component, $schemas, $served, $reachable, $reachableInstants);
        }
        $unreached = array_values(array_diff(array_keys($reachable), array_keys($nodes)));
        sort($unreached);
        $pinned = array_keys(self::NESTED_NODES_NO_RECIPE_REACHES);
        sort($pinned);
        self::assertSame($pinned, $unreached, 'Control (ii)(b): nested object nodes no driven body reaches (pinned two-way, each with a reason).');

        // (f) BK-18 R18-g T-G3: every date-time member was seen non-null (so (d) checked it), except the pin.
        self::assertGreaterThan(0, \count($instants), 'Anti-vacuity: (d) checked no date-time value.');
        $unseen = array_values(array_diff(array_keys($reachableInstants), array_keys($instants)));
        sort($unseen);
        $pinnedInstants = array_keys(self::INSTANTS_NO_DRIVEN_BODY_SHOWS);
        sort($pinnedInstants);
        self::assertSame($pinnedInstants, $unseen, 'Control (f): date-time members no driven body shows non-null (pinned two-way, each with a reason).');

        // (iii) the sometimes-absent members, two-way.
        $notRequired = [];
        foreach ($served as $component) {
            $node = $schemas[$component] ?? [];
            foreach (array_keys($node['properties'] ?? []) as $member) {
                if (!\in_array($member, $node['required'] ?? [], true)) {
                    $notRequired[] = $component.'.'.$member;
                }
            }
        }
        sort($notRequired);
        $pinnedAbsent = array_keys(self::MEMBERS_ABSENT_FOR_SOME_CALLERS);
        sort($pinnedAbsent);
        self::assertSame($pinnedAbsent, $notRequired, 'Control (iii): the members a served resource component leaves out of required.');

        self::assertSame([], $defects, "A driven body does not match its published schema:\n".implode("\n", $defects));
    }

    private static function componentName(string $ref): string
    {
        return substr($ref, (int) strrpos($ref, '/') + 1);
    }

    /** @param array<mixed> $node */
    private static function admitsNull(array $node): bool
    {
        $type = $node['type'] ?? null;

        return 'null' === $type || (\is_array($type) && \in_array('null', $type, true))
            || \in_array(['type' => 'null'], $node['anyOf'] ?? [], true);
    }

    /**
     * Resolve a `$ref` or a nullable `anyOf` to the node a non-null value is checked against, and the key it is counted
     * under (a component name, or the pointer handed in).
     *
     * @param array<mixed>        $node
     * @param array<string, mixed> $schemas
     *
     * @return array{0: array<mixed>, 1: string, 2: bool}
     */
    private static function resolveNode(array $node, string $key, array $schemas): array
    {
        $isComponent = false;
        foreach ($node['anyOf'] ?? [] as $branch) {
            if (['type' => 'null'] !== $branch && \is_array($branch)) {
                $node = $branch;
                break;
            }
        }
        if (isset($node['$ref'])) {
            $key = self::componentName((string) $node['$ref']);
            $node = (array) ($schemas[$key] ?? []);
            $isComponent = true;
        }

        return [$node, $key, $isComponent];
    }

    /**
     * @param array<mixed>          $schema
     * @param array<string, mixed>  $schemas
     * @param list<string>          $defects
     * @param array<string, true>   $components
     * @param array<string, true>   $nodes
     * @param array<string, true>   $instants the `format: date-time` members a non-null value was checked at
     */
    private static function walkBody(mixed $value, array $schema, string $key, string $where, array $schemas, array &$defects, array &$components, array &$nodes, array &$instants): void
    {
        [$node, $key, $isComponent] = self::resolveNode($schema, $key, $schemas);
        $type = (array) ($node['type'] ?? []);
        if (\in_array('array', $type, true) || isset($node['items'])) {
            if (!\is_array($value) || !array_is_list($value)) {
                $defects[] = $where.': a list was expected';

                return;
            }
            foreach ($value as $index => $element) {
                if (null === $element) {
                    if (!self::admitsNull((array) ($node['items'] ?? []))) {
                        $defects[] = $where.'['.$index.']: null, but its type does not admit null';
                    }
                    continue;
                }
                self::walkBody($element, (array) ($node['items'] ?? []), $key.'[]', $where.'['.$index.']', $schemas, $defects, $components, $nodes, $instants);
            }

            return;
        }
        if (!isset($node['properties'])) {
            if (\is_string($value)) {
                self::checkInstant($value, $node, $key, $where, $defects, $instants);
            }

            return; // a scalar, or an opaque free-form object
        }
        if (!\is_array($value)) {
            $defects[] = $where.': an object was expected';

            return;
        }
        if ($isComponent) {
            $components[$key] = true;
        }
        $nodes[$key] = true;
        foreach ($node['required'] ?? [] as $member) {
            if (!\array_key_exists($member, $value)) {
                $defects[] = $where.': required member '.$member.' is missing';
            }
        }
        foreach ($value as $member => $memberValue) {
            $memberNode = $node['properties'][$member] ?? null;
            if (!\is_array($memberNode)) {
                $defects[] = $where.': key '.$member.' is not a declared property';
                continue;
            }
            if (null === $memberValue) {
                if (!self::admitsNull($memberNode)) {
                    $defects[] = $where.'.'.$member.': null, but its type does not admit null';
                }
                continue;
            }
            self::walkBody($memberValue, $memberNode, $key.'.'.$member, $where.'.'.$member, $schemas, $defects, $components, $nodes, $instants);
        }
    }

    /**
     * BK-18 R18-g: (d) a string at a `format: date-time` member parses with {@see Rfc3339Timestamp::parse()} (so a client
     * can send it back) AND keeps one of the two shapes the readers serve — the parser alone accepts `+0000` and
     * `…UTC`-free leniency a reader must not emit (RED M-1); (e) a string at a member with no `format` that parses is an
     * instant nobody declared.
     *
     * @param array<mixed>        $node
     * @param list<string>        $defects
     * @param array<string, true> $instants
     */
    private static function checkInstant(string $value, array $node, string $key, string $where, array &$defects, array &$instants): void
    {
        $parsed = Rfc3339Timestamp::parse($value);
        if ('date-time' === ($node['format'] ?? null)) {
            $instants[$key] = true;
            if (null === $parsed) {
                $defects[] = $where.': '.json_encode($value).' is declared a date and time, but Rfc3339Timestamp::parse() refuses it';
            } elseif ($value !== $parsed->format(\DateTimeInterface::RFC3339_EXTENDED) && $value !== $parsed->format(\DateTimeInterface::RFC3339)) {
                $defects[] = $where.': '.json_encode($value).' is an instant that does not keep a served shape (RFC3339_EXTENDED or RFC3339)';
            }
        } elseif (!isset($node['format']) && null !== $parsed) {
            $defects[] = $where.': '.json_encode($value).' is an instant, but the member is not declared format: date-time';
        }
    }

    /**
     * Every object node with `properties` reachable from a schema, keyed as {@see self::walkBody} keys them; the served
     * resource components themselves are not re-entered (control (ii)(a) holds them).
     *
     * @param array<mixed>          $schema
     * @param array<string, mixed>  $schemas
     * @param list<string>          $served
     * @param array<string, true>   $reachable
     * @param array<string, true>   $instants  the `format: date-time` members reached, keyed the same way
     */
    private static function reachableNodes(array $schema, string $key, array $schemas, array $served, array &$reachable, array &$instants, bool $root = true): void
    {
        [$node, $key, $isComponent] = self::resolveNode($schema, $key, $schemas);
        if (!$root && $isComponent && \in_array($key, $served, true)) {
            return;
        }
        $type = (array) ($node['type'] ?? []);
        if (\in_array('array', $type, true) || isset($node['items'])) {
            self::reachableNodes((array) ($node['items'] ?? []), $key.'[]', $schemas, $served, $reachable, $instants, false);

            return;
        }
        if (!isset($node['properties'])) {
            if ('date-time' === ($node['format'] ?? null)) {
                $instants[$key] = true;
            }

            return;
        }
        if (!$root) {
            if (isset($reachable[$key])) {
                return;
            }
            $reachable[$key] = true;
        }
        foreach ($node['properties'] as $member => $memberNode) {
            self::reachableNodes((array) $memberNode, $key.'.'.$member, $schemas, $served, $reachable, $instants, false);
        }
    }

    /**
     * BK-18 R18-a control (iii)'s exceptions: driven bodies whose page is empty by recipe, each with its reason. Keyed by
     * driven-body name, so an empty paging list needs both `ListX` and `ListX (limit=1)`; each entry must be a declaring
     * key whose body's `items` is `[]`. Expected empty: a recipe that seeds a row is the fix, an entry the exception.
     *
     * @var list<string>
     */
    private const LIST_PAGES_EMPTY_BY_RECIPE = [];

    /**
     * @param array<mixed> $spec
     *
     * @return array<string, 'object'|'ref-list'|'inline-list'> operationId => where its 2xx JSON body declares a row id
     */
    private static function operationsDeclaringARowId(array $spec): array
    {
        $schemas = $spec['components']['schemas'] ?? [];
        $resolve = static function (mixed $node) use ($schemas): array {
            $ref = \is_array($node) ? ($node['$ref'] ?? null) : null;
            if (\is_string($ref)) {
                return (array) ($schemas[substr($ref, (int) strrpos($ref, '/') + 1)] ?? []);
            }

            return \is_array($node) ? $node : [];
        };
        $declared = [];
        foreach (GeneratedSpec::operations($spec) as $data) {
            foreach ($data['operation']['responses'] ?? [] as $status => $response) {
                if ((int) $status < 200 || (int) $status > 299 || !isset($response['content']['application/json']['schema'])) {
                    continue;
                }
                $schema = $resolve($response['content']['application/json']['schema']);
                $items = $schema['properties']['items']['items'] ?? null;
                if (\array_key_exists('id', $schema['properties'] ?? [])) {
                    $declared[(string) $data['operation']['operationId']] = 'object';
                } elseif (null !== $items && \array_key_exists('id', $resolve($items)['properties'] ?? [])) {
                    $declared[(string) $data['operation']['operationId']] = isset($items['$ref']) ? 'ref-list' : 'inline-list';
                }
            }
        }
        ksort($declared);

        return $declared;
    }

    /** Canonical lower-case RFC 9562 uuid text; the version nibble 1–8 and variant 8–b. */
    private static function isCanonicalUuid(mixed $value): bool
    {
        return \is_string($value) && 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $value);
    }

    /**
     * Every registry operation driven to success, and its decoded JSON body
     * (`null` for an empty body). Controls: the recipes equal the registry, and
     * each answered the status its recipe drives for — the subject here is the
     * body, so a refusal's body would be the wrong subject.
     *
     * Then each {@see self::extraDrives()} variant, keyed `<operationId>#<variant>`, prepared and driven in its own loop
     * AFTER every recipe (so no recipe's fixtures or body change), with no ` (limit=1)` twin (final RED L-4). Every
     * caller maps a driven name to its operationId through {@see self::operationOf()}.
     *
     * @return array<string, array<mixed>|null>
     */
    private function drivenBodies(): array
    {
        $registry = TransactionBoundaryTest::contractOperations();
        $recipes = $this->successRecipes();
        $names = array_keys($registry);
        sort($names);
        $recipeNames = array_keys($recipes);
        sort($recipeNames);
        self::assertNotSame([], $names, 'The registry is empty.');
        self::assertSame($names, $recipeNames, 'Every operation in the registry must be driven here, and only those.');

        $prepared = [];
        foreach ($recipes as $name => [$prepare]) {
            $prepared[$name] = $prepare();
        }

        // Lists read what the other fixtures seeded, so a list page is not empty.
        // G6-C0 (`g6-c0-red.md` H-2): an operation whose DECLARED success content holds no JSON (`CreateExport`, text/csv)
        // is skipped by that declaration -- its body must be non-empty and of the declared type -- and every other success
        // except a 204 must carry a JSON body, so an empty body can never pass as "skipped" by accident.
        $nonJson = GeneratedSpec::nonJsonSuccessOperations(GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('booted')));
        $bodies = [];
        foreach ($recipes as $name => [, $drive]) {
            [$status, $label] = $drive($prepared[$name]);
            $content = $this->responseContent();
            self::assertSame($status, $this->httpStatus(), \sprintf('%s (%s) was not driven to success: %s', $name, $label, substr($content, 0, 300)));
            if (\array_key_exists($name, $nonJson)) {
                self::assertNotSame('', $content, $name.' declares a non-JSON success and answered an empty body.');
                self::assertContains(strtok($this->contentType(), ';'), $nonJson[$name], $name.' answered a type it does not declare.');
                $bodies[$name] = null;
                continue;
            }
            // Mail-C1: §4.4.1 branch 6's queued request (202) has no body either, by contract.
            if (204 !== $status && 202 !== $status) {
                self::assertNotSame('', $content, $name.' answered '.$status.' with an empty body; only a 204 or a queued 202 has none.');
            }
            $bodies[$name] = '' === $content ? null : json_decode($content, true, flags: \JSON_THROW_ON_ERROR);

            // A list that pages is read once more at one row a page, so a body
            // carrying a real cursor is walked too.
            if ('GET' === $registry[$name]->getMethod() && (bool) $registry[$name]->getParameters()?->has('limit')) {
                // The recipe's own query is kept and `limit` set over it (audit reads C2): `ListAuditRecords` REQUIRES its
                // `subject_type` + `subject_id` pair, so the bare path is a 422 by contract, not a page.
                $request = $this->client()->getRequest();
                $uri = (string) parse_url($request->getUri(), \PHP_URL_PATH);
                $query = array_merge($request->query->all(), ['limit' => '1']);
                $this->send('GET', $uri.'?'.http_build_query($query));
                self::assertSame(200, $this->httpStatus(), $name.' at limit=1 was not driven to success.');
                $bodies[$name.' (limit=1)'] = json_decode((string) $this->client()->getResponse()->getContent(), true, flags: \JSON_THROW_ON_ERROR);
            }
        }

        // The recipes end with `ChangePassword`, which raises the actor's session floor (W1-b), so the extras act as a
        // fresh principal holding the rig's default set ({@see self::actAs()}), exactly as the recipes' actor did.
        $this->actAs(self::TENANT_A);
        foreach ($this->extraDrives() as $name => [$prepare, $drive]) {
            self::assertArrayHasKey(self::operationOf($name), $registry, $name.' names no operation of the registry.');
            [$status, $label] = $drive($prepare());
            $content = $this->responseContent();
            self::assertSame($status, $this->httpStatus(), \sprintf('%s (%s) was not driven to success: %s', $name, $label, substr($content, 0, 300)));
            self::assertNotSame('', $content, $name.' answered '.$status.' with an empty body.');
            $bodies[$name] = json_decode($content, true, flags: \JSON_THROW_ON_ERROR);
        }

        return $bodies;
    }

    /**
     * A driven body's name to its operationId: drops a ` (limit=1)` twin suffix and an extra variant's `#…` suffix.
     */
    private static function operationOf(string $name): string
    {
        return (string) preg_replace(['/ \(limit=1\)\z/', '/#[^#]*\z/'], '', $name);
    }

    /**
     * BK-18 R18-f/g C1 (R18-c D-5): success variants the shared recipes do not reach, each driving one operation to a body
     * that carries a nested node no recipe's body carries. Same `[prepare, drive]` shape as
     * {@see OperationSuccessRecipes::successRecipes()} and the same fixtures (its `recipe*` methods). They are not recipe
     * keys: every recipe consumer pins its keys to `TransactionBoundaryTest::contractOperations()`.
     *
     * - `ListAuditRecords#with-actor`: one record's History whose rows name a live user, so `items[].actor` is an object.
     * - `ListAuditRecords#with-expected-date-change`: a purchase order's History whose row carries both days.
     * - `GetCreditNote#with-return-decision`: an adjustment credit note one of whose lines a return decision (`same`)
     *   covers, so `lines[].return_decisions[]` and its `recorded_by` / `sales_return` references are served.
     * - `GetSalesReturn#owing-credit`: a return on a shipment with a live, unpaid invoice and no credit yet, so
     *   `credit_target` is an object.
     * - `AskAssistant#stock-and-sales`: a question about the two topics the recipe's own question doesn't ask about, because an
     *   answer has at most two.
     *
     * Each uses its own `SO-25x000` series tag.
     *
     * @return array<string, array{0: callable(): array<string, mixed>, 1: callable(array<string, mixed>): array{0: int, 1: string}}>
     */
    private function extraDrives(): array
    {
        return [
            'AskAssistant#stock-and-sales' => [function (): array {
                $warehouse = $this->seedWarehouse(self::TENANT_A, 'Recipe Ask Stock');
                $sku = 'SKU-ASK-'.strtoupper(bin2hex(random_bytes(3)));
                $item = $this->seedItem(self::TENANT_A, $sku);
                $this->insertAsOwnerForTenant(self::TENANT_A,
                    'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 4)',
                    [Uuid::v4()->toRfc4122(), self::TENANT_A, $item, $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01-ASK')]);
                $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), $this->seedCustomer(self::TENANT_A, 'Recipe Ask Customer'), $warehouse, 'confirmed', '2026-01-02T10:00:00Z');
                $this->seedSalesOrderLine(self::TENANT_A, $order, $item);

                return ['sku' => $sku];
            }, function (array $c): array {
                $this->fakeModel()->willCall(new \App\Modules\Ai\Application\AskCall('item_stock', ['item' => $c['sku']]), new \App\Modules\Ai\Application\AskCall('sales_to_ship', []));
                $this->send('POST', '/ai/ask', ['question' => 'How many '.$c['sku'].' are there, and what is still to ship?']);

                return [200, 'ask about stock and about sales still to ship'];
            }],
            'ListAuditRecords#with-actor' => [function (): array {
                $order = Uuid::v4()->toRfc4122();
                $actor = Uuid::v4()->toRfc4122();
                $this->insertAsOwnerForTenant(self::TENANT_A,
                    "INSERT INTO app_user (id, tenant_id, email, password_hash, display_name) VALUES (?::uuid, ?::uuid, ?, 'not-a-hash', 'Recipe History Actor')",
                    [$actor, self::TENANT_A, 'recipe-history-'.$actor.'@example.test']);
                foreach (['purchase_order.placed', 'authz.permission.denied'] as $i => $event) {
                    $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
                        INSERT INTO audit_log (id, tenant_id, event_type, actor_user_id, actor_label, subject_type, subject_id, occurred_at)
                        VALUES (?::uuid, ?::uuid, ?, ?::uuid, 'Recipe History Actor', 'purchase_order', ?::uuid, '2026-03-05 09:00:00+00'::timestamptz + ?::int * interval '1 second')
                        SQL, [Uuid::v4()->toRfc4122(), self::TENANT_A, $event, $actor, $order, $i]);
                }

                return ['order' => $order];
            }, function (array $c): array {
                $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$c['order']);

                return [200, 'list one record\'s History whose rows name a live user'];
            }],
            'ListAuditRecords#with-expected-date-change' => [function (): array {
                $order = Uuid::v4()->toRfc4122();
                $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
                    INSERT INTO audit_log (id, tenant_id, event_type, actor_label, subject_type, subject_id, metadata, occurred_at)
                    VALUES (?::uuid, ?::uuid, 'purchase_order.expected_date_changed', 'Recipe History', 'purchase_order', ?::uuid,
                            '{"from": "2026-06-01T12:00:00.000+00:00", "to": "2026-06-09T12:00:00.000+00:00"}', '2026-03-05 09:00:00+00')
                    SQL, [Uuid::v4()->toRfc4122(), self::TENANT_A, $order]);

                return ['order' => $order];
            }, function (array $c): array {
                $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$c['order']);

                return [200, 'list one order\'s History whose row holds the day before and after'];
            }],
            'GetCreditNote#with-return-decision' => [fn (): array => $this->recipeStockedSalesWorkspace('SO-250000'), function (array $c): array {
                $this->recipeRaiseConfirmAndFulfil($c);
                $fulfilment = (string) $this->client()->getResponse()->headers->get('Location');
                $this->send('GET', $fulfilment);
                $line = $this->json()['lines'][0]['id'];
                $this->send('POST', $fulfilment.'/invoices', null, $this->recipeKey());
                $invoice = (string) $this->client()->getResponse()->headers->get('Location');
                $this->send('POST', $invoice.'/credit-note-adjustments', ['reason' => 'damaged_goods_kept',
                    'lines' => [['fulfilment_line_id' => $line, 'quantity' => '0.5']]], $this->recipeKey());
                $adjustment = (string) $this->client()->getResponse()->headers->get('Location');
                $adjustmentLine = $this->json()['lines'][0]['id'];
                $this->send('POST', $fulfilment.'/sales-returns', ['reason' => 'other', 'lines' => [
                    ['fulfilment_line_id' => $line, 'quantity' => '0.5', 'storage_location_id' => $c['bin']],
                ]], $this->recipeKey());
                $return = (string) $this->json()['id'];
                $this->send('POST', '/sales-returns/'.$return.'/adjustment-decisions', ['kind' => 'same',
                    'sales_return_line_id' => $this->json()['lines'][0]['id'], 'credit_note_line_id' => $adjustmentLine, 'quantity' => '0.5'], $this->recipeKey());
                $this->send('GET', $adjustment);

                return [200, 'create, confirm, fulfil, invoice, adjust part, return it, record it as already credited, then read the adjustment'];
            }],
            'GetSalesReturn#owing-credit' => [fn (): array => $this->recipeStockedSalesWorkspace('SO-251000'), function (array $c): array {
                $this->recipeRaiseConfirmAndFulfil($c);
                $fulfilment = (string) $this->client()->getResponse()->headers->get('Location');
                $this->send('GET', $fulfilment);
                $line = $this->json()['lines'][0]['id'];
                $this->send('POST', $fulfilment.'/invoices', null, $this->recipeKey());
                $this->send('POST', $fulfilment.'/sales-returns', ['reason' => 'other', 'lines' => [
                    ['fulfilment_line_id' => $line, 'quantity' => '0.5', 'storage_location_id' => $c['bin']],
                ]], $this->recipeKey());
                $this->send('GET', (string) $this->client()->getResponse()->headers->get('Location'));

                return [200, 'create, confirm, fulfil, invoice, return part, then read the return while it owes a credit'];
            }],
        ];
    }

    /**
     * @param list<array{0: string, 1: string, 2: mixed}> $found
     * @param list<string>                               $nested
     */
    private static function walkReferences(mixed $value, string $where, array $nested, array &$found, bool $isRow = true): void
    {
        if (!\is_array($value)) {
            return;
        }

        if (array_is_list($value)) {
            foreach ($value as $index => $element) {
                self::walkReferences($element, $where.'['.$index.']', $nested, $found, $isRow);
            }

            return;
        }

        if (!$isRow && \array_key_exists('id', $value)) {
            $found[] = ['expansion', $where, $value];
        }

        foreach ($value as $key => $member) {
            $key = (string) $key;
            // §4.4.3 (audit reads C1, the M-3 ruling, `SEC` + `PO`): an audit entry's `metadata` is an OPAQUE server-written
            // object, outside API-23b — exempt by PATH (`$.items[n].metadata`), never by key name, so a `metadata_x` member or
            // a `metadata` anywhere else is still walked. Controlled in `everyReferenceIsExpanded()`.
            if ('metadata' === $key && 1 === preg_match('/^\$\.items\[\d+\]$/', $where)) {
                continue;
            }
            if (str_ends_with($key, '_id') && !\in_array($key, ['subject_id', 'source_id', ...self::SIBLING_ROW_IDS], true)) {
                $found[] = ['bare', $where.'.'.$key, $member];
            }
            // An envelope's items and a declared nested collection hold rows; any
            // other object-valued member is a reference.
            self::walkReferences($member, $where.'.'.$key, $nested, $found, 'items' === $key || \in_array($key, $nested, true));
        }
    }

    /**
     * @param list<string> $found
     */
    private static function walkTenantKeys(mixed $value, string $where, array &$found, int &$cursors): void
    {
        if (!\is_array($value)) {
            return;
        }

        foreach ($value as $key => $member) {
            $path = \is_int($key) ? $where.'['.$key.']' : $where.'.'.$key;
            if (\is_string($key) && \in_array(strtolower(str_replace('_', '', $key)), ['tenantid'], true)) {
                $found[] = $path;
            }
            if (\in_array($key, ['next_cursor', 'previous_cursor'], true) && \is_string($member)) {
                ++$cursors;
                $decoded = json_decode((string) base64_decode(strtr($member, '-_', '+/'), true), true);
                self::walkTenantKeys(\is_array($decoded) ? $decoded : [], $path.'<decoded>', $found, $cursors);
            }
            self::walkTenantKeys($member, $path, $found, $cursors);
        }
    }

    /**
     * The sorted member list API-23b expects for an expansion of the row holding
     * this id, or null when no table holds it or the rule has no answer.
     *
     * @param array<string, string> $documentNumbers     table => document-number column
     * @param list<string>          $subListedLineTables clause (i)'s set
     *
     * @return list<string>|null
     */
    /**
     * Whether `$id` is a row of a table in {@see self::RULED_DISPLAY_SHAPES} and `$members` is one of its ruled shapes.
     * The ruling is checked against its own text in `API.md` §4.4.3, so the exception cannot outlive the ruling.
     *
     * @param list<string> $members
     */
    private function isARuledShape(string $id, array $members): bool
    {
        $section = (string) preg_replace('/\s+/', ' ', ContractDocument::sectionBetween('#### 4.4.3 ', '#### 4.4.4 '));
        self::assertStringContainsString('Ruled 2026-09-30 (sales step 7, Q-H', $section,
            'RULED_DISPLAY_SHAPES cites owner ruling Q-H, which §4.4.3 no longer records.');

        foreach (self::RULED_DISPLAY_SHAPES as $table => $shapes) {
            if (!\in_array($members, $shapes, true)) {
                continue;
            }
            if ([] !== $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT 1 FROM '.$table.' WHERE id::text = ?', [$id])) {
                return true;
            }
        }

        return false;
    }

    /** @param array<string, string> $ruledExtras */
    private function expectedMembers(string $id, array $ruledExtras, array $documentNumbers, array $subListedLineTables): ?array
    {
        foreach (SchemaManifest::tenantScopedTables() as $table) {
            $columns = $this->columnsOf($table);
            if (!\in_array('id', $columns, true)) {
                continue;
            }
            if ([] === $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT 1 FROM '.$table.' WHERE id::text = ?', [$id])) {
                continue;
            }

            return self::displayMembers($table, $columns, \in_array($table, $subListedLineTables, true), $documentNumbers[$table] ?? null, $ruledExtras);
        }

        return null;
    }

    /**
     * **API-23b clause (i)'s set, derived — never listed.** A sub-listed line
     * table is the table of a resource `S` that §4.2 gives both a `List` row
     * marked *(bounded)* at a path `P` and a `Create / S` row at the same `P`,
     * **and** that has a `line_number` column. It is defined without the parent's
     * nested create (staged E9 (i)).
     *
     * The table is the one `S`'s `Restore` row names by its `guard:`; a resource
     * with no `Restore` row is mapped by {@see self::tableOfGuardlessCandidate()},
     * which never skips.
     *
     * @return list<string>
     */
    private function subListedLineTables(): array
    {
        $rows = ContractDocument::operationRows();
        $guards = ContractDocument::restoreGuardTables();
        $tables = [];

        foreach ($rows as $list) {
            if (1 !== preg_match('/^List \/ ([A-Za-z]+)$/', $list['verbResource'], $plural) || !str_contains($list['query'], '*(bounded)*')) {
                continue;
            }
            $singulars = self::singularsOf($plural[1]);

            foreach ($rows as $create) {
                if ($create['path'] !== $list['path'] || 1 !== preg_match('/^Create \/ ([A-Za-z]+)$/', $create['verbResource'], $resource)
                    || !\in_array($resource[1], $singulars, true)) {
                    continue;
                }

                $table = $guards[$resource[1]]
                    ?? self::tableOfGuardlessCandidate($resource[1], SchemaManifest::TABLES, fn (string $t): array => $this->columnsOf($t));
                if (\in_array('line_number', $this->columnsOf($table), true)) {
                    $tables[] = $table;
                }
            }
        }

        return array_values(array_unique($tables));
    }

    /**
     * A clause (i) candidate with no `Restore` row, mapped to its table by snake
     * case (LEAD ruling D3). It **fails loudly, never skips**: no table of that
     * name, or a table that has `line_number` (so clause (i) would need a ruling
     * to name it), throws, naming the resource.
     *
     * @param array<string, mixed>              $manifestTables
     * @param callable(string): list<string>    $columnsOf
     */
    private static function tableOfGuardlessCandidate(string $resource, array $manifestTables, callable $columnsOf): string
    {
        $table = strtolower((string) preg_replace('/(?<!^)[A-Z]/', '_$0', $resource));

        if (!\array_key_exists($table, $manifestTables)) {
            throw new \LogicException(\sprintf('Sub-listed resource %s has no Restore row and its snake-case table %s does not exist, so clause (i) cannot decide it.', $resource, $table));
        }
        if (\in_array('line_number', $columnsOf($table), true)) {
            throw new \LogicException(\sprintf('Sub-listed resource %s has a line_number column but no Restore row, so clause (i) cannot name its table.', $resource));
        }

        return $table;
    }

    /**
     * **API-23b as a pure rule**, so each branch can be planted and shown to fail.
     *
     *   1. Clause (i) first: a row of a sub-listed line table displays
     *      `line_number`, and nothing else — no `sku` (clause (i) takes precedence).
     *   2. Otherwise the display is the first of `name`, `code`, `sku` present;
     *      else the table's document number (derived from its index, never from a
     *      `*_number` suffix); else `display_name`; else there is none.
     *   3. Clauses (ii) and (iii), by table **name** (LEAD ruling D2): the one
     *      table each clause names must have the member that clause adds (`sku`;
     *      `code` for `customer` since BK-48) — null otherwise, so a ruled table
     *      that lost its column is loud — and gains it unless it is already the
     *      display. No other table gains the member, whatever its columns. An
     *      expansion carries the id and the display field, plus the one member each
     *      ruling clause adds.
     *
     * @param list<string>          $columns
     * @param array<string, string> $ruledExtras table => the one member a ruling clause adds
     *
     * @return list<string>|null
     */
    private static function displayMembers(string $table, array $columns, bool $subListedLine, ?string $documentNumberColumn, array $ruledExtras): ?array
    {
        if ($subListedLine) {
            return \in_array('line_number', $columns, true) ? ['id', 'line_number'] : null;
        }

        $display = null;
        foreach (['name', 'code', 'sku'] as $candidate) {
            if (\in_array($candidate, $columns, true)) {
                $display = $candidate;
                break;
            }
        }
        if (null === $display && null !== $documentNumberColumn) {
            $display = $documentNumberColumn;
        }
        if (null === $display && \in_array('display_name', $columns, true)) {
            $display = 'display_name';
        }
        if (null === $display) {
            return null;
        }

        $members = ['id', $display];
        if (isset($ruledExtras[$table])) {
            $extra = $ruledExtras[$table];
            if (!\in_array($extra, $columns, true)) {
                return null;
            }
            if ($extra !== $display) {
                $members[] = $extra;
            }
        }
        sort($members);

        return $members;
    }

    /**
     * Each table's document-number column, from the live-unique indexes the
     * schema actually has (`*_number_live`, `*_number_unique`): the single
     * non-`tenant_id` column each one is built on.
     *
     * @return array<string, string>
     */
    private function documentNumberColumns(): array
    {
        $numbers = [];
        foreach ($this->owner()->fetchAllAssociative(
            "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND indexname ~ '_number_(live|unique)$'",
        ) as $index) {
            self::assertSame(1, preg_match('/\(([^()]*)\)/', (string) $index['indexdef'], $list), 'Unreadable index definition: '.$index['indexdef']);
            $columns = array_values(array_diff(array_map(trim(...), explode(',', $list[1])), ['tenant_id']));
            self::assertCount(1, $columns, \sprintf('%s is not built on exactly one column besides tenant_id.', $index['indexname']));
            $numbers[(string) $index['tablename']] = $columns[0];
        }

        return $numbers;
    }

    /**
     * Step 2's exception as a pure rule over an injected column source, so each branch can be planted.
     * A member resolves to its table by snake case; the table must exist and must have no `id`.
     *
     * @param list<string>                  $members
     * @param callable(string): list<string> $attributesOf
     *
     * @return list<string>
     */
    private static function noIdDefects(array $members, callable $attributesOf): array
    {
        $defects = [];
        foreach ($members as $resource) {
            $table = strtolower((string) preg_replace('/(?<!^)[A-Z]/', '_$0', $resource));
            $columns = $attributesOf($table);
            if ([] === $columns) {
                $defects[] = \sprintf('%s: no table `%s` exists, so the no-`id` exception has nothing to check it against', $resource, $table);
            } elseif (\in_array('id', $columns, true)) {
                $defects[] = \sprintf('%s: its table `%s` has an `id` column, so the no-`id` exception is stale', $resource, $table);
            }
        }

        return $defects;
    }

    /**
     * Step 2's singleton exception as a rule over the registry: every `GET` whose §4.2 row names the member must be at a
     * path with no `{…}` variable, and there must be at least one.
     *
     * @param list<string>                                  $members
     * @param array<string, \ApiPlatform\Metadata\HttpOperation> $operations
     * @param array<string, array<string, string>>          $rows
     *
     * @return list<string>
     */
    private static function singletonDefects(array $members, array $operations, array $rows): array
    {
        $defects = [];
        foreach ($members as $resource) {
            $reads = 0;
            foreach ($operations as $name => $operation) {
                if ('GET' !== $operation->getMethod() || !str_ends_with($rows[$name]['verbResource'] ?? '', ' / '.$resource)) {
                    continue;
                }
                ++$reads;
                $path = (string) $operation->getUriTemplate();
                if (str_contains($path, '{')) {
                    $defects[] = \sprintf('%s: %s reads it at %s, a path with a variable, so it is not a singleton', $resource, $name, $path);
                }
            }
            if (0 === $reads) {
                $defects[] = $resource.': no built read names it, so the singleton exception has nothing to check';
            }
        }

        return $defects;
    }

    /**
     * A table's live columns from `pg_attribute` — not `information_schema`, which answers only for what
     * the reading role may see. An absent table yields `[]` (`to_regclass` is null).
     *
     * @return list<string>
     */
    private function attributesOf(string $table): array
    {
        return array_map(strval(...), array_column($this->owner()->fetchAllAssociative(
            'SELECT attname FROM pg_attribute WHERE attrelid = to_regclass(?) AND attnum > 0 AND NOT attisdropped ORDER BY attnum',
            [$table]), 'attname'));
    }

    /** @return list<string> */
    private function columnsOf(string $table): array
    {
        return array_column($this->owner()->fetchAllAssociative(
            'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?', [$table]), 'column_name');
    }

    /**
     * Every nested collection §4.2's accepted cells declare (`lines[].quantity` → `lines`).
     *
     * @return list<string>
     */
    private static function nestedCollections(): array
    {
        $nested = [...self::SERVED_CHILD_COLLECTIONS, ...self::VALUE_COLLECTIONS];
        foreach (ContractDocument::operationRows() as $row) {
            preg_match_all('/`([a-z_]+)\[\]\./', $row['accepts'], $m);
            $nested = [...$nested, ...$m[1]];
        }

        return array_values(array_unique($nested));
    }

    /** @param list<string> $expectation */
    private static function isVacuous(array $expectation): bool
    {
        return [] === array_diff($expectation, self::FREE_FIELDS);
    }

    /**
     * @param array<string, string> $expected field → where the derivation got it
     * @param list<string>          $actual
     *
     * @return list<string>
     */
    private static function compare(array $expected, array $actual): array
    {
        $differences = [];
        foreach (array_diff($actual, array_keys($expected)) as $field) {
            $differences[] = 'carries `'.$field.'`';
        }
        foreach (array_diff(array_keys($expected), $actual) as $field) {
            $differences[] = 'lacks `'.$field.'`';
        }

        return $differences;
    }

    /**
     * API-23 steps 1–4 for one resource, as field → source. Pass no soft
     * resources to leave step 3 out (the probe).
     *
     * Step 1's sub-list exception: a nested `n[]` that
     * {@see self::subListedChild()} names is not a field. Step 1's
     * snapshot-source exception: an `x_id` named for this resource in
     * `$snapshotSources` yields nothing at all, neither `x_id` nor `x`.
     * A nested field whose bounded list and same-path create exist but whose
     * sub-fields that create does not all accept is kept, and recorded as a
     * defect, because step 1 cannot except it. Every nested field that is kept is returned in
     * `$embedded` as `n => the Create operation that declares it`.
     *
     * @param array<string, array{operationId: string, verbResource: string, method: string, path: string, query: string}> $rows
     * @param array<string, list<string>>                                                                                 $additions
     * @param array<string, string>                                                                                       $softResources
     * @param array<string, list<string>>                                                                                 $snapshotSources
     * @param list<string>                                                                                                $defects
     * @param array<string, string>                                                                                       $embedded
     *
     * @return array<string, string>
     */
    private static function derivation(string $resource, array $rows, array $additions, array $softResources, array $snapshotSources = [], array &$defects = [], array &$embedded = []): array
    {
        $fields = ['id' => 'step 2'];
        $parents = [];

        foreach ($rows as $operationId => $row) {
            if ('Create / '.$resource !== $row['verbResource']) {
                continue;
            }
            $parents = self::parentsImpliedBy($row['path']);
            foreach (ContractDocument::acceptedFields($operationId) as $field) {
                if ([] !== ContractDocument::nestedAcceptedFields($operationId, $field)) {
                    $failed = null;
                    if (null !== self::subListedChild($resource, $field, $rows, $failed)) {
                        continue;
                    }
                    if (null !== $failed) {
                        foreach ($failed['fields'] as $unaccepted) {
                            $defects[] = \sprintf('%s\'s %s[] names `%s`, which %s does not accept, so step 1 cannot except it',
                                $resource, $field, $unaccepted, $failed['create']);
                        }
                    }
                    $embedded[$field] = $operationId;
                }
                if (str_ends_with($field, '_id')) {
                    if (\in_array(substr($field, 0, -3), $parents, true)) {
                        continue;
                    }
                    // Step 1's third exception (O-1): a snapshot source derives the snapshot fields the
                    // additions row declares — which step 4 adds — and not `x`. The domain is decided by
                    // {@see self::snapshotSourceExceptions()} and pinned, never asserted here.
                    if (\in_array($field, $snapshotSources[$resource] ?? [], true)) {
                        continue;
                    }
                    $field = substr($field, 0, -3);
                }
                $fields[$field] ??= 'step 1 (`'.$operationId.'`)';
            }
        }

        if (\array_key_exists($resource, $softResources)) {
            $fields['archived_at'] ??= 'step 3 (`'.$softResources[$resource].'` is soft)';
        }

        foreach ($additions[$resource] ?? [] as $field) {
            if ('@parent' === $field) {
                self::assertCount(1, $parents, $resource.'\'s additions name "the parent" and its Create path does not imply exactly one.');
                $field = $parents[0];
            }
            $fields[$field] ??= 'the §4.4.3 additions row';
        }

        return $fields;
    }

    /**
     * **API-23 step 1's snapshot-source predicate** (owner ruling O-1, 2026-09-19), resource → the
     * accepted `_id` fields it excepts.
     *
     * Three clauses, each decidable and none of them read from a list:
     *
     *   1. the `Create / <Resource>` row accepts `x_id`, and `x` is not a parent the path implies —
     *      otherwise step 1's **first** exception has already removed it and there is nothing to except;
     *   2. **the row does not store it** — `x_id` is not a column of the resource's table, measured
     *      against the live catalogue. This is the clause that does the work: a reference the row
     *      *does* store is a real reference and API-23b expands it, which is every other `_id` in §4.2;
     *   3. **the additions row declares the snapshot fields** — `x` less its last `_` segment is a
     *      prefix (`ship_to_address` → `ship_to_`), and §4.4.3's additions row for the resource names at
     *      least one field under it that **is** a column of the table. Without this clause an `x_id`
     *      accepted for any other reason would silently vanish from the derived shape.
     *
     * **Reading taken, and stated rather than left to be discovered:** the resource → table tie is
     * §4.2's `Restore / <Resource>` row, which is the one place §4.2 makes that tie and can only name a
     * **soft**-deleting table. So a non-soft resource cannot reach this exception at all today. That is
     * a narrowing, not a decision: the first resource that needs it must widen the tie, and a silent
     * failure is not possible because the membership above is pinned in both directions.
     *
     * @param array<string, array{operationId: string, verbResource: string, method: string, path: string, query: string}> $rows
     * @param array<string, list<string>>                                                                                  $additions
     * @param array<string, string>                                                                                        $softResources
     * @param (callable(string): list<string>)|null                                                                        $columnsOf the live catalogue, or a planted one (the controls below)
     *
     * @return array<string, list<string>>
     */
    private function snapshotSourceExceptions(array $rows, array $additions, array $softResources, ?callable $columnsOf = null): array
    {
        $columnsOf ??= $this->columnsOf(...);
        $excepted = [];

        foreach ($rows as $operationId => $row) {
            if (1 !== preg_match('/^Create \/ ([A-Za-z]+)$/', $row['verbResource'], $named)) {
                continue;
            }
            $resource = $named[1];
            if (!\array_key_exists($resource, $softResources)) {
                continue;
            }

            $columns = $columnsOf($softResources[$resource]);
            self::assertNotSame([], $columns, $softResources[$resource].' has no columns, so clause 2 would except every _id field.');
            $parents = self::parentsImpliedBy($row['path']);

            foreach (ContractDocument::acceptedFields($operationId) as $field) {
                $stem = substr($field, 0, -3);
                if (!str_ends_with($field, '_id') || \in_array($stem, $parents, true) || \in_array($field, $columns, true)) {
                    continue;
                }

                $prefix = (string) preg_replace('/[a-z0-9]+$/', '', $stem);
                if ('' === $prefix) {
                    continue;
                }

                $snapshot = array_filter(
                    $additions[$resource] ?? [],
                    static fn (string $addition): bool => str_starts_with($addition, $prefix) && \in_array($addition, $columns, true),
                );
                if ([] === $snapshot) {
                    continue;
                }

                $excepted[$resource][] = $field;
            }
        }

        return $excepted;
    }

    /**
     * **API-23 step 1's sub-list predicate.** The child resource whose rows a
     * nested `n[]` on `Create / <resource>` are, when all three hold:
     *
     *   1. the `Get / <resource>` path followed by `/<n>` is, placeholders
     *      normalised, the path of a `List` row whose query cell is marked
     *      `*(bounded)*`;
     *   2. a `Create / <singular of that List>` row exists at the same path;
     *   3. every `n[].f` on `Create / <resource>` is in that `Create` row's
     *      accepted set.
     *
     * Otherwise null. When 1 and 2 hold and 3 does not, `$failed` names the
     * child's create and the sub-fields it does not accept.
     *
     * @param array<string, array{verbResource: string, path: string, query: string}> $rows
     * @param array{create: string, fields: list<string>}|null                         $failed
     */
    public static function subListedChild(string $resource, string $nested, array $rows, ?array &$failed = null): ?string
    {
        $failed = null;
        $get = null;
        $create = null;
        foreach ($rows as $operationId => $row) {
            if ('Get / '.$resource === $row['verbResource']) {
                $get = $row['path'];
            }
            if ('Create / '.$resource === $row['verbResource']) {
                $create = $operationId;
            }
        }
        if (null === $get || null === $create) {
            return null;
        }

        $normalise = static fn (string $path): string => (string) preg_replace('/\{[^}]+\}/', '{}', $path);
        $target = $normalise($get).'/'.$nested;

        foreach ($rows as $list) {
            if (1 !== preg_match('/^List \/ ([A-Za-z]+)$/', $list['verbResource'], $plural)
                || !str_contains($list['query'], '*(bounded)*') || $normalise($list['path']) !== $target) {
                continue;
            }
            foreach ($rows as $childCreate => $row) {
                if ($normalise($row['path']) !== $target || 1 !== preg_match('/^Create \/ ([A-Za-z]+)$/', $row['verbResource'], $child)
                    || !\in_array($child[1], self::singularsOf($plural[1]), true)) {
                    continue;
                }
                $unaccepted = array_values(array_diff(
                    ContractDocument::nestedAcceptedFields($create, $nested),
                    ContractDocument::acceptedFields($childCreate),
                ));
                if ([] === $unaccepted) {
                    return $child[1];
                }
                $failed = ['create' => $childCreate, 'fields' => $unaccepted];

                return null;
            }
        }

        return null;
    }

    /**
     * **Whether a `List / <Plural>` cell lists `$resource`** — through {@see self::singularsOf()}, the ONE singulariser
     * {@see self::resourceOf()} also uses (audit reads C1, design H-1; final RED L-2). Until C1 {@see self::dtoClassOf()} matched
     * the envelope with its own `'/^List \/ '.$resource.'s?$/'`, which never matches an `-ies` plural: `List / AuditLogEntries`
     * resolved to `AuditLogEntry` in `resourceOf()` and to no DTO here. Controlled in
     * {@see self::theListSingularisationIsOneRuleForBothLookups()}.
     */
    public static function listsResource(string $verbResource, string $resource): bool
    {
        return 1 === preg_match('/^List \/ ([A-Za-z]+)$/', $verbResource, $m)
            && ($m[1] === $resource || \in_array($resource, self::singularsOf($m[1]), true));
    }

    /** @return list<string> the `-s`, `-es` and `-ies → -y` singular candidates of a plural resource name */
    private static function singularsOf(string $plural): array
    {
        return array_values(array_unique([
            (string) preg_replace('/s$/', '', $plural),
            (string) preg_replace('/es$/', '', $plural),
            (string) preg_replace('/ies$/', 'y', $plural),
        ]));
    }

    /**
     * §4.4.3's additions — the one parser in this file. The rule: the backticked
     * names before the first ` — ` or sentence break, parentheses removed, plus
     * three readings of prose the built rows use, stated here:
     *
     * - a row naming two resources pairs `` `a` / `b` `` positionally
     *   (`**GoodsReceipt** / **Fulfilment**`: `receipt_number` / `fulfilment_number`);
     * - *"the parent order's `{…}`"* is a field named after the parent the
     *   resource's `Create*` path implies (`@parent`, resolved in the derivation);
     * - a bold sentence *"**<Resource> also carries `field` …**"* adds that field
     *   to that resource (API-O-33's `received_by`). The capture refuses a name
     *   followed by `[`, so `` `lines[].inventory_item` `` does not add `lines`;
     *   that form is a **nested** addition, returned in `$nested` as
     *   `resource => list => members`.
     *
     * @param array<string, array<string, list<string>>> $nested
     *
     * @return array<string, list<string>>
     */
    public static function declaredAdditions(?array &$nested = null): array
    {
        $table = [];
        $nested = [];

        foreach (explode("\n", ContractDocument::sectionBetween('#### 4.4.3 ', '#### 4.4.4 ')) as $line) {
            if (!str_starts_with($line, '| **')) {
                continue;
            }
            $cells = explode('|', $line);
            if (\count($cells) < 4) {
                continue;
            }

            preg_match_all('/\*\*([A-Z][A-Za-z]+)\*\*/', $cells[1], $names);

            $prose = $cells[2];
            do {
                $prose = (string) preg_replace('/\([^()]*\)/', '', $before = $prose);
            } while ($prose !== $before);
            $leading = preg_split('/ — |\. /', $prose, 2)[0];

            foreach ($names[1] as $position => $name) {
                $own = (string) preg_replace_callback('/`([a-z][a-z_]*)` \/ `([a-z][a-z_]*)`/',
                    static fn (array $m): string => '`'.($m[$position + 1] ?? $m[1]).'`', $leading);
                $own = (string) preg_replace("/\\bparent [a-z]+'s `\\{[^`]*\\}`/", '`@parent`', $own);

                preg_match_all('/`(@parent|[a-z][a-z_]*)/', $own, $tokens);
                preg_match_all('/\*\*'.$name.' also carries `([a-z][a-z_]*)(?![\[a-z_])/', $cells[2], $also);

                $table[$name] = array_values(array_unique(array_diff([...$tokens[1], ...$also[1]], ['null'])));
            }

            preg_match_all('/\*\*([A-Z][A-Za-z]+) also carries `([a-z][a-z_]*)\[\]\.([a-z][a-z_]*)/', $cells[2], $members, \PREG_SET_ORDER);
            foreach ($members as [, $resource, $list, $member]) {
                $nested[$resource][$list][] = $member;
            }
        }

        return $table;
    }

    /**
     * The one DTO class a resource is serialized from: the output class of every
     * registry operation whose §4.2 cell names it with a non-`List` verb.
     *
     * ---------------------------------------------------------------------------
     * ⚠ A resource whose ONLY built operation is its `List` has no such operation
     * ---------------------------------------------------------------------------
     * **Found by running this, not by reading it (2026-09-21, `ListSalesOrderLines`).**
     * Until then every read resource in the domain happened to have a built
     * `Create` or `Get` whose output named its DTO, so this method never had to
     * answer the question. `SalesOrderLine`'s four §4.2 writes are all `unbuilt`
     * and its bounded sub-list is built, so the loop above found **zero** classes
     * and this check failed with *"`SalesOrderLine` is not serialized from exactly
     * one DTO class: []"* — **the check could not run at all**, which is a worse
     * outcome than either answer.
     *
     * A `List`'s own operation class is the **envelope**
     * (`SalesOrderLineCollection`), and its `items` are a bare `array` —
     * `phpstan/phpdoc-parser` is not installed, so nothing reads the generic. The
     * item DTO is therefore not derivable from the metadata, and the fallback is
     * this project's **naming convention**: the DTO sits beside the envelope, in
     * the same namespace, named `<Resource>Resource`.
     *
     * **The convention is not assumed — it is proven on the built surface every
     * run.** Wherever a non-`List` operation *does* name a class, that class and
     * the convention's are compared, so the fallback is only ever used for a
     * spelling that four shipped resources have just confirmed. If the project
     * renames its DTOs, the control fails on the resources that have one rather
     * than this method quietly resolving the wrong class for the one that does not.
     *
     * @param array<string, array{verbResource: string}> $rows
     * @param array<string, HttpOperation>               $operations
     *
     * @return class-string
     */
    private static function dtoClassOf(string $resource, array $rows, array $operations): string
    {
        $classes = [];
        $listEnvelopes = [];
        foreach ($operations as $name => $operation) {
            $verbResource = $rows[$name]['verbResource'] ?? '';
            if (1 === preg_match('/^(?!List )[A-Za-z]+ \/ '.$resource.'$/', $verbResource)) {
                $classes[] = $operation->getOutput()['class'] ?? $operation->getClass();
            } elseif (self::listsResource($verbResource, $resource)) {
                $listEnvelopes[] = $operation->getOutput()['class'] ?? $operation->getClass();
            }
        }
        $classes = array_values(array_unique(array_filter($classes)));

        $byConvention = null;
        foreach (array_unique(array_filter($listEnvelopes)) as $envelope) {
            $candidate = substr($envelope, 0, (int) strrpos($envelope, '\\') + 1).$resource.'Resource';
            if (class_exists($candidate)) {
                $byConvention = $candidate;
            }
        }

        // The control: where both roads exist they must arrive at the same class,
        // which is what makes the fallback below evidence rather than a guess.
        if ([] !== $classes && null !== $byConvention) {
            self::assertSame($classes[0], $byConvention, \sprintf(
                '%s\'s DTO is %s by its operations and %s by the `<Resource>Resource` naming convention. '
                .'A resource whose only built operation is its List is resolved by that convention alone, '
                .'so a divergence here makes that resolution unsafe.', $resource, $classes[0], $byConvention));
        }

        if ([] === $classes && null !== $byConvention) {
            return $byConvention;
        }

        self::assertCount(1, $classes, $resource.' is not serialized from exactly one DTO class: ['.implode(', ', $classes).']'
            .(null === $byConvention ? ' and no `'.$resource.'Resource` sits beside its list envelope.' : ''));

        return $classes[0];
    }

    /**
     * A DTO's serialized field names: its public properties, under
     * `#[SerializedName]` where one is given, less any marked `#[Ignore]`.
     *
     * @param class-string $class
     *
     * @return list<string>
     */
    private static function serializedFields(string $class): array
    {
        $fields = [];
        foreach ((new \ReflectionClass($class))->getProperties(\ReflectionProperty::IS_PUBLIC) as $property) {
            if ($property->isStatic() || [] !== $property->getAttributes(Ignore::class)) {
                continue;
            }
            $renamed = $property->getAttributes(SerializedName::class)[0] ?? null;
            $fields[] = null === $renamed ? $property->getName() : (string) $renamed->newInstance()->serializedName;
        }

        return $fields;
    }

    /**
     * Every singular resource name §4.2's `Get` and `Create` rows or §4.4.3's
     * additions table use — the set a `List` row's plural is resolved against.
     *
     * @param array<string, array{verbResource: string}> $rows
     * @param array<string, list<string>>                $additions
     *
     * @return list<string>
     */
    public static function knownResources(array $rows, array $additions): array
    {
        $known = array_keys($additions);

        foreach ($rows as $row) {
            if (1 === preg_match('/^(?:Get|Create) \/ ([A-Za-z]+)$/', $row['verbResource'], $match)) {
                $known[] = $match[1];
            }
        }

        return array_values(array_unique($known));
    }

    /**
     * The resource a read's `Verb / Resource` cell names. A `List` cell is
     * plural, and the singular is whichever of `-s`, `-es`, `-ies → -y` another
     * row already uses; anything else is refused rather than guessed.
     *
     * @param list<string> $known
     */
    public static function resourceOf(string $verbResource, array $known): string
    {
        self::assertMatchesRegularExpression('/^(Get|List) \/ [A-Za-z]+$/', $verbResource, 'A built GET operation\'s Verb / Resource cell is neither Get nor List.');
        [$verb, $name] = explode(' / ', $verbResource);

        if ('Get' === $verb) {
            return $name;
        }

        $candidates = array_intersect(self::singularsOf($name), $known);
        $candidates = array_values(array_unique($candidates));

        self::assertCount(1, $candidates, \sprintf('"%s" does not resolve to exactly one singular resource another row names.', $verbResource));

        return $candidates[0];
    }

    /**
     * The parents a `Create*` path implies — `/purchase-orders/{id}/lines` implies
     * `purchase_order` — so step 1 can drop `purchase_order_id`.
     *
     * @return list<string>
     */
    public static function parentsImpliedBy(string $path): array
    {
        preg_match_all('#/([a-z-]+)/\{[^}]+\}#', $path, $matches);

        return array_map(
            static fn (string $segment): string => str_replace('-', '_', (string) preg_replace('/s$/', '', $segment)),
            $matches[1],
        );
    }
}
