<?php

declare(strict_types=1);

namespace App\Tests\Api;

use ApiPlatform\Metadata\HttpOperation;
use App\Platform\Tenancy\SchemaManifest;
use App\Tests\Support\ContractDocument;

/**
 * The soft-deleted-row domain of `ArchivedRowTest` (API-13a, TB-3, ST-9), its
 * fixtures, and clause 15's write requests driven for real — held once, so every
 * consumer reads the same derivation instead of a copy.
 *
 * Moved here from `ArchivedRowTest` by V4 B5 (V1-C1a, the Q3 raisability probe),
 * when `ErrorContractTest` half 2 began feeding clause 15's real
 * `business-rule-violated` refusals to its detector as a fourth probe. **A second
 * copy of this derivation is the defect B5's *fails if* names**: a write added to
 * the domain would then reach one consumer and not the other.
 *
 * ---------------------------------------------------------------------------
 * Domain — `SchemaManifest::TABLES`' `soft` entries, restricted to built paths
 * ---------------------------------------------------------------------------
 * The contract derives the domain from the manifest's `soft` tables. Owner
 * decision (e) under ruling A restricts it to the tables with **built**
 * operations, and this derivation reaches that restriction rather than typing it:
 *
 * 1. every soft table is tied to its §4.2 resource by the resource's
 *    `Restore / <Resource>` row (`guard:<table>.deleted_at`), and the tie is held
 *    equal to `SchemaManifest::softDeletedTables()` in both directions first;
 * 2. every registry operation is tied to a resource by its own §4.2
 *    `Verb / Resource` cell (a `List` plural resolved as `ResponseShapeTest`
 *    resolves it);
 * 3. each clause's subject operations are then chosen by the shape its clause
 *    names — a direct-hit `Get`; a `List`; a `PATCH`, a `DELETE`, or a `POST`
 *    transition (any verb but `Create`, which writes a new row, and `Restore`,
 *    which API-12a makes the one write whose subject *is* an archived row).
 *
 * A soft table with no subject operation for a clause is **excluded from that
 * clause, with its reason**, and every soft table is accounted for as included
 * or excluded — so none can drop out silently. The exclusions are the ones owner
 * decision (e) predicted: the soft tables with no built operation at all;
 * and `purchase_order_line` has no built direct-hit `Get`, so it is in the list
 * and write clauses only. *(Until users slice 1 C1, 2026-10-08, this also said
 * `app_user`'s only built read was `/me`, whose cell names `CurrentUser`, not
 * `User`; `GetUser` made `app_user` included.)*
 *
 * ⚠ **This paragraph carried a COUNT — *"eight soft tables have no built
 * operation at all"* — measured 2026-09-14 and never moved again. It was already
 * false before `GetSalesOrder`** (`CreateSalesOrder` had shipped, so `sales_order`
 * had a built operation and was excluded for the other reason), and the read made
 * it falser. **The number is deleted rather than corrected**: it is derived on
 * every run by the assertions below, which name each excluded table and its
 * reason in their own failure messages, so a second copy here was a set nobody
 * maintained. Read the derivation, never this comment.
 *
 * The one per-table part is the fixture that seeds two live rows, because a row
 * cannot be seeded generically. Archiving one of them is generic —
 * `UPDATE <table> SET deleted_at = now()` — and the other stays live as each
 * clause's positive control. Fixtures are keyed by table and held equal to the
 * included tables inside each derivation.
 *
 * **Database dependency.** Every consumer seeds rows in `TENANT_A` as the schema
 * owner (`insertAsOwnerForTenant`, `seedItem`, `seedDraft`, `seedLine`), so a
 * consumer must extend `PurchaseOrderTestCase` and needs the migrated test
 * database — which, since B5, includes `ErrorContractTest`.
 *
 * @phpstan-require-extends PurchaseOrderTestCase
 */
trait ArchivedRowSubjects
{
    /**
     * **Operations whose §4.2 `Verb / Resource` names a soft resource whose row they never write** — excluded from every
     * clause by name, with the reason, and each held to a registry operation so an entry cannot go stale unseen.
     *
     * `RevokeRole` (roles slice 2, C2) is `Revoke / Role` but writes one `user_role` row (class `hard`) and reads the role
     * only to decide E-15b; the role row is never written. **Revoking the grant of an ARCHIVED role is allowed by design**
     * (`roles-s2-design.md` §5.1 step 3; its stored codes still decide E-15b, D-15 / spar P10): an archived role confers
     * nothing live, and removing its grant is how a workspace clears it up. ST-9's refusal is about writing an archived
     * ROW, which this operation cannot do. Tested in `RoleRevokeTest::anArchivedRolesGrantCanBeRevoked` and
     * `::anArchivedMarkerRolesGrantIsRevokedOnlyByAnOwner`.
     */
    private const NOT_A_WRITE_OF_ITS_RESOURCE_ROW = [
        'RevokeRole' => 'writes user_role (hard), never the role row; an archived role\'s grant is revocable by design (roles-s2-design.md §5.1 step 3); '
            .'and {id} (app_user, soft) answers 404 when soft-deleted, by design §5.1 step 3 — tested in RoleRevokeTest\'s not-found shapes',
    ];

    /**
     * **Writes whose archived subject arrives in the BODY, not the path** (roles slice 2, C3 — `roles-s2-sec.md` §C2
     * deviations 2.5 (a)): operation => the body field that carries the soft row's id. `AssignRole` is `Assign / Role` at
     * `/users/{id}/roles` with `{role_id}` in the body, so substituting the archived row into `{id}` would address a USER.
     * For these the driver seeds the path from {@see self::archivedRowBodySubjectPaths()} and puts the live / archived row's
     * id in the named field; an operation carrying `IdempotencyKeyGuard::OPERATION_FLAG` gets a fresh `Idempotency-Key`.
     * Clause 15 and `ErrorContractTest` half 2 then judge the archived answer exactly as they judge a path subject's.
     * **Not** `NOT_A_WRITE_OF_ITS_RESOURCE_ROW`: assigning an archived role IS refused (409 `user_role.role_is_archived`),
     * which is clause 15's answer, so it belongs in the clause.
     */
    private const ARCHIVED_SUBJECT_IN_THE_BODY = [
        'AssignRole' => 'role_id',
    ];

    /**
     * **Clause 15's requests (ST-9), driven once for every consumer.** For each
     * write of the derived domain: the request on the live twin, which must
     * succeed (so a refusal of the archived row is the archived state's and not
     * the request's), then the same request on the archived row, whose answer is
     * returned unjudged — `ArchivedRowTest` judges it against ST-9,
     * `ErrorContractTest` against §5.2's `Errors` cells.
     *
     * Every body is held equal to the derived domain first, and the domain is
     * non-empty (`archivedRowSubjects()`), so neither consumer can receive an
     * empty set silently.
     *
     * @return array<string, array{table: string, status: int, contentType: string, content: string}> operation name => the archived row's answer
     */
    private function archivedRowWriteAnswers(): array
    {
        $subjects = $this->archivedRowSubjects(static fn (string $verb, HttpOperation $operation): bool => \in_array($operation->getMethod(), ['PATCH', 'DELETE'], true)
            || ('POST' === $operation->getMethod() && !\in_array($verb, ['Create', 'Restore'], true)));

        $bodies = self::archivedRowWriteBodies();
        $driven = [];
        foreach ($subjects as $operations) {
            $driven = [...$driven, ...array_keys($operations)];
        }
        sort($driven);
        $bodyNames = array_keys($bodies);
        sort($bodyNames);
        self::assertSame($driven, $bodyNames, 'Every write in the domain must have a request body here, and only those.');

        // Every fixture before the first request: a refused write closes the
        // entity manager the seeding helpers run through.
        $pairs = $this->archivedRowPairs($subjects);
        $bodySubjectPaths = [];
        foreach (self::ARCHIVED_SUBJECT_IN_THE_BODY as $name => $field) {
            if (\in_array($name, $driven, true)) {
                $bodySubjectPaths[$name] = $this->archivedRowBodySubjectPaths()[$name]();
            }
        }
        self::assertSame([], array_values(array_diff(array_keys(self::ARCHIVED_SUBJECT_IN_THE_BODY), $driven)),
            'ARCHIVED_SUBJECT_IN_THE_BODY names an operation the write clause no longer selects; the entry is stale.');

        $answers = [];
        foreach ($subjects as $table => $operations) {
            foreach ($operations as $name => $operation) {
                [$live, $archived] = $pairs[$name];
                $method = (string) $operation->getMethod();
                $headers = true === ($operation->getExtraProperties()[\App\Platform\Http\Idempotency\IdempotencyKeyGuard::OPERATION_FLAG] ?? null)
                    ? [\App\Platform\Http\Idempotency\IdempotencyKeyGuard::HEADER => \Symfony\Component\Uid\Uuid::v4()->toRfc4122()]
                    : [];
                $liveBody = $bodies[$name];
                $archivedBody = $bodies[$name];
                if (\array_key_exists($name, self::ARCHIVED_SUBJECT_IN_THE_BODY)) {
                    $field = self::ARCHIVED_SUBJECT_IN_THE_BODY[$name];
                    $liveBody = [...($bodies[$name] ?? []), $field => $live['row']];
                    $archivedBody = [...($bodies[$name] ?? []), $field => $archived['row']];
                    $live = [...$bodySubjectPaths[$name], 'row' => $live['row']];
                    $archived = [...$bodySubjectPaths[$name], 'row' => $archived['row']];
                }

                $this->send($method, self::archivedRowPath($operation, $live), $liveBody, $headers);
                self::assertLessThan(300, $this->httpStatus(), \sprintf('%s on the live twin was refused (%d), so a refusal of the archived row proves nothing: %s',
                    $name, $this->httpStatus(), substr((string) $this->client()->getResponse()->getContent(), 0, 300)));

                if ([] !== $headers) {
                    $headers = [\App\Platform\Http\Idempotency\IdempotencyKeyGuard::HEADER => \Symfony\Component\Uid\Uuid::v4()->toRfc4122()];
                }
                $this->send($method, self::archivedRowPath($operation, $archived), $archivedBody, $headers);
                $response = $this->client()->getResponse();
                $answers[$name] = [
                    'table' => $table,
                    'status' => $this->httpStatus(),
                    'contentType' => (string) $response->headers->get('Content-Type'),
                    'content' => (string) $response->getContent(),
                ];
            }
        }

        return $answers;
    }

    /**
     * The derived domain for one clause: soft table → the registry operations
     * on its resource that the clause's shape selects. Every soft table is
     * included or excluded with a reason; the partition and a non-empty
     * inclusion are asserted here, so every caller carries both controls.
     *
     * @param callable(string, HttpOperation): bool $shape the verb and operation a clause names
     *
     * @return array<string, array<string, HttpOperation>>
     */
    private function archivedRowSubjects(callable $shape): array
    {
        if (!ContractDocument::isAvailable()) {
            self::markTestSkipped('docs/API.md is gitignored; the soft table → resource tie is §4.2\'s Restore rows.');
        }

        $soft = SchemaManifest::softDeletedTables();
        $tie = ContractDocument::restoreGuardTables();
        $tied = array_values($tie);
        sort($tied);
        $manifest = $soft;
        sort($manifest);
        self::assertNotSame([], $manifest, 'SchemaManifest declares no soft table, so the domain is vacuous.');
        self::assertSame($manifest, $tied, '§4.2\'s Restore guards and SchemaManifest\'s soft tables disagree, so no soft table can be tied to a resource.');

        $rows = ContractDocument::operationRows();
        // The additions table is part of the known set, as it is in `ResponseShapeTest`: a resource whose only
        // built operation is its `List` and which has no `Get`/`Create` row (`Permission`, roles slice 1) is
        // named by §4.4.3 alone. Found by running `ListPermissions` (2026-09-23): with `[]` here, "List /
        // Permissions" resolved to nothing and every consumer of this trait failed before reaching a soft table.
        $known = ResponseShapeTest::knownResources($rows, ResponseShapeTest::declaredAdditions());
        $builtOnResource = [];
        $selected = [];

        $registry = TransactionBoundaryTest::contractOperations();
        self::assertSame([], array_values(array_diff(array_keys(self::NOT_A_WRITE_OF_ITS_RESOURCE_ROW), array_keys($registry))),
            'NOT_A_WRITE_OF_ITS_RESOURCE_ROW names an operation the registry no longer declares.');

        foreach ($registry as $name => $operation) {
            self::assertArrayHasKey($name, $rows, $name.' has no §4.2 row, so its resource cannot be named.');
            if (\array_key_exists($name, self::NOT_A_WRITE_OF_ITS_RESOURCE_ROW)) {
                continue;
            }
            [$verb, $noun] = explode(' / ', $rows[$name]['verbResource']);
            $resource = 'List' === $verb ? ResponseShapeTest::resourceOf($rows[$name]['verbResource'], $known) : $noun;

            if (!\array_key_exists($resource, $tie)) {
                continue;
            }
            $builtOnResource[$tie[$resource]][] = $name;
            if ($shape($verb, $operation)) {
                $selected[$tie[$resource]][$name] = $operation;
            }
        }

        $excluded = [];
        foreach ($soft as $table) {
            if (isset($selected[$table])) {
                continue;
            }
            $excluded[$table] = isset($builtOnResource[$table])
                ? 'built operations ['.implode(', ', $builtOnResource[$table]).'] include none of this clause\'s shape'
                : 'no built operation names its resource '.array_search($table, $tie, true);
        }

        $accounted = [...array_keys($selected), ...array_keys($excluded)];
        sort($accounted);
        self::assertSame($manifest, $accounted, 'A soft table is neither included nor excluded.');
        self::assertNotSame([], $selected, 'No soft table has a built operation of this clause\'s shape. Excluded: '.json_encode($excluded));

        $fixtures = array_keys($this->archivedRowFixtures());
        $needed = array_keys($selected);
        self::assertSame([], array_diff($needed, $fixtures), 'An included soft table has no fixture. Excluded, with reasons: '.json_encode($excluded));
        self::assertSame([], array_diff($fixtures, array_keys($builtOnResource)), 'A fixture names a soft table with no built operation.');

        ksort($selected);

        return $selected;
    }

    /**
     * A pair per subject operation, all seeded before any request is sent.
     *
     * @param array<string, array<string, HttpOperation>> $subjects
     *
     * @return array<string, array{0: array<string, string>, 1: array<string, string>}>
     */
    private function archivedRowPairs(array $subjects): array
    {
        $pairs = [];
        foreach ($subjects as $table => $operations) {
            foreach (array_keys($operations) as $name) {
                $pairs[$name] = $this->archivedRowPair($table);
            }
        }

        return $pairs;
    }

    /**
     * Two live rows of a soft table, the second then archived.
     *
     * @return array{0: array<string, string>, 1: array<string, string>} each a URI-variable map plus `row`, the row's id
     */
    private function archivedRowPair(string $table): array
    {
        $live = $this->archivedRowFixtures()[$table]('L');
        $archived = $this->archivedRowFixtures()[$table]('A');
        $this->insertAsOwnerForTenant(self::TENANT_A, 'UPDATE '.$table.' SET deleted_at = now() WHERE id = ?::uuid', [$archived['row']]);

        return [$live, $archived];
    }

    /**
     * One live row per soft table with built operations, as the URI variables
     * every path on it takes plus `row`.
     *
     * @return array<string, callable(string): array<string, string>>
     */
    private function archivedRowFixtures(): array
    {
        return [
            'inventory_item' => function (string $tag): array {
                $item = $this->seedItem(self::TENANT_A, 'SKU-ARC-'.$tag.'-'.bin2hex(random_bytes(3)));

                return ['id' => $item, 'row' => $item];
            },
            'purchase_order' => function (string $tag): array {
                $draft = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'));
                // A line, so approving the live twin is not refused for having none.
                $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

                return ['id' => $draft['order'], 'row' => $draft['order']];
            },
            // Added 2026-09-19 with `GetSalesOrder`: `sales_order` is class `soft` and has a built
            // direct-hit `Get`, so the Get clause selects it. ⚠ **It was in that clause ONLY until
            // `ConfirmSalesOrder` shipped later the same day**, and the sentence that said so is replaced
            // rather than left standing: a `POST` transition on this resource now exists, so the write
            // clause selects it too — which is why the fixture gained a line. Without one, confirming the
            // **live twin** is refused by the line guard, and this trait asserts the live twin succeeds
            // precisely so that a refusal of the archived row is the archived state's doing.
            'sales_order' => function (string $tag): array {
                $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'));
                $this->seedSalesOrderLine(self::TENANT_A, $order, $this->seedItem(self::TENANT_A, 'SKU-ARC-SO-'.$tag.'-'.bin2hex(random_bytes(3))));

                return ['id' => $order, 'row' => $order];
            },
            // Added 2026-09-21 with `ListSalesOrderLines`. ⚠ **The sentence that stood here — *"There is
            // no built direct-hit `Get` and no built write on this resource, so it is in the list clause
            // only — which is why the fixture returns the order as `id` and the line as `row`"* — stopped
            // being true the same week**: `UpdateSalesOrderLine` is a built write at
            // `/sales-orders/{id}/lines/{lineId}`, so the write clause selects this table too and
            // `archivedRowPath()` now has a `{lineId}` to substitute. **The `lineId` key is added here in
            // that commit**, mirroring `purchase_order_line`'s. The failure would have been loud either
            // way -- `archivedRowPath()` asserts the key exists -- which is one point in its favour and
            // not a reason to have left it.
            'sales_order_line' => function (string $tag): array {
                $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'));
                $line = $this->seedSalesOrderLine(self::TENANT_A, $order,
                    $this->seedItem(self::TENANT_A, 'SKU-ARC-SL-'.$tag.'-'.bin2hex(random_bytes(3))));

                return ['id' => $order, 'lineId' => $line, 'row' => $line];
            },
            // Added 2026-10-13 with `GetWarehouse` (warehouses slice 1, C1): `warehouse` is class `soft`, has a built direct-hit
            // `Get` and `ListWarehouses` is its list. Its write is `UpdateWarehouse` (C2, 2026-10-13; body in
            // `archivedRowWriteBodies()`).
            'warehouse' => function (string $tag): array {
                $warehouse = $this->seedWarehouse(self::TENANT_A, 'Archived Subject '.$tag);

                return ['id' => $warehouse, 'row' => $warehouse];
            },
            // Added 2026-10-13 with `ListStorageLocations` (warehouses slice 1, C1): class `soft`. The path's `{id}` is the
            // warehouse; the row is the location. Its write is `UpdateStorageLocation` (C3, 2026-10-13), whose path takes
            // `{locationId}` as well (body in `archivedRowWriteBodies()`).
            'storage_location' => function (string $tag): array {
                $warehouse = $this->seedWarehouse(self::TENANT_A, 'Archived Locations '.$tag);
                $location = \Symfony\Component\Uid\Uuid::v4()->toRfc4122();
                $this->insertAsOwnerForTenant(self::TENANT_A,
                    'INSERT INTO storage_location (id, tenant_id, warehouse_id, code) VALUES (?::uuid, ?::uuid, ?::uuid, ?)',
                    [$location, self::TENANT_A, $warehouse, 'ARC-'.$tag]);

                return ['id' => $warehouse, 'locationId' => $location, 'row' => $location];
            },
            // Added 2026-09-23 with `GetRole` (roles slice 1, C3): `role` is class `soft` and has a built direct-hit
            // `Get`. No write on the resource is built, so the write clause does not select it.
            'role' => function (string $tag): array {
                $role = \Symfony\Component\Uid\Uuid::v4()->toRfc4122();
                $this->insertAsOwnerForTenant(self::TENANT_A, 'INSERT INTO role (id, tenant_id, name) VALUES (?::uuid, ?::uuid, ?)',
                    [$role, self::TENANT_A, 'ROLE-ARC-'.$tag.'-'.bin2hex(random_bytes(3))]);

                return ['id' => $role, 'row' => $role];
            },
            // Added 2026-10-08 with `GetUser` (users slice 1, C1): `app_user` is class `soft` and has a built direct-hit
            // `Get`. No write on the resource is built, so the write clause does not select it.
            'app_user' => function (string $tag): array {
                $user = $this->seedPrincipal(self::TENANT_A, []);

                return ['id' => $user, 'row' => $user];
            },
            // Added 2026-10-09 with `GetCustomer` (customers slice 1, C1): `customer` is class `soft` and has a built direct-hit
            // `Get`, and `ListCustomers` is its live list. Its write is `UpdateCustomer` (C2, 2026-10-09; body in
            // `archivedRowWriteBodies()`).
            'customer' => function (string $tag): array {
                $customer = $this->seedCustomer(self::TENANT_A, 'Archived Subject '.$tag.' '.bin2hex(random_bytes(3)));

                return ['id' => $customer, 'row' => $customer];
            },
            // Added 2026-10-12 with `GetSupplier` (suppliers slice 1, C1): `supplier` is class `soft` and has a built direct-hit
            // `Get`, and `ListSuppliers` is its live list. Its write is `UpdateSupplier` (C2, 2026-10-12; body in
            // `archivedRowWriteBodies()`).
            // `name` and `code` (an md5 of the name) are both live-unique, so the name carries a random suffix.
            'supplier' => function (string $tag): array {
                $supplier = $this->seedSupplier(self::TENANT_A, 'Archived Subject '.$tag.' '.bin2hex(random_bytes(3)));

                return ['id' => $supplier, 'row' => $supplier];
            },
            'purchase_order_line' => function (string $tag): array {
                $draft = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'));
                $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

                return ['id' => $draft['order'], 'lineId' => $line, 'row' => $line];
            },
        ];
    }

    /**
     * The path variables for {@see self::ARCHIVED_SUBJECT_IN_THE_BODY}'s operations, seeded before any request. One subject
     * serves both twins: the live grant succeeds, and the archived one is refused for the role's state alone.
     *
     * @return array<string, callable(): array<string, string>>
     */
    private function archivedRowBodySubjectPaths(): array
    {
        return [
            // An active user holding nothing, in the acting tenant — never the actor (E-15a).
            'AssignRole' => fn (): array => ['id' => $this->seedPrincipal(self::TENANT_A, [])],
        ];
    }

    /**
     * A request body that succeeds on a live row, per write operation. Held equal
     * to the derived write domain inside `archivedRowWriteAnswers()`.
     *
     * `ChangePurchaseOrderExpectedDate` is not in that domain: its §4.2 cell names no archivable resource, and it could not be
     * driven here, because the live twin is a draft, which it refuses. Its archived refusal is tested in
     * `PurchaseOrderExpectedDateTest::anArchivedOrderIsRefused`.
     *
     * @return array<string, array<string, mixed>|null>
     */
    private static function archivedRowWriteBodies(): array
    {
        return [
            'ApprovePurchaseOrder' => [],
            'CancelPurchaseOrder' => ['reason' => 'Supplier withdrew'],
            // `null`: the body is optional (BK-66), and the refusal under test is the archived one.
            'ConfirmSalesOrder' => null,
            // `reason` rather than `null`: unlike the confirmation above, this operation always reads a body. The refusal under test is the archived one, which fires before
            // `cancel()` and before the audit write, so the reason never reaches `metadata` on this path.
            'CancelSalesOrder' => ['reason' => 'Customer withdrew'],
            'DeleteItem' => null,
            'DeletePurchaseOrder' => null,
            'DeletePurchaseOrderLine' => null,
            'UpdateItem' => ['name' => 'Renamed'],
            // Customers slice 1 C2 (final RED L-2 of the first attack): the live twin renames; the archived twin's 409 is
            // `customer.is_archived`'s alone.
            'UpdateCustomer' => ['name' => 'Renamed'],
            // C5 C4b: the live twin (the fixture customer has no sales document) is archived, 204; the archived twin's 409
            // is `customer.is_archived`'s alone (a repeated delete, ST-9).
            'DeleteCustomer' => null,
            // Suppliers slice 1 C2: the live twin renames (random-suffixed: `supplier.name` is live-unique); the archived
            // twin's 409 is `supplier.is_archived`'s alone.
            'UpdateSupplier' => ['name' => 'Renamed '.bin2hex(random_bytes(3))],
            // C5 C2b: the live twin (no order names the fixture supplier) is archived, 204; the archived twin's 409 is
            // `supplier.is_archived`'s alone (a repeated delete, ST-9).
            'DeleteSupplier' => null,
            // Warehouses slice 1 C2: the live twin renames (the name is not unique); the archived twin's 409 is
            // `warehouse.is_archived`'s alone.
            'UpdateWarehouse' => ['name' => 'Renamed'],
            // Warehouse/location delete-restore C4: the live twin (a fresh warehouse, no order, no stock) is archived, 204; the
            // archived twin's 409 is `warehouse.is_archived`'s alone (a repeated delete, ST-9).
            'DeleteWarehouse' => null,
            // Warehouses slice 1 C3: the live twin re-labels its location (each twin has its own warehouse, so the code is
            // free); the archived twin's 409 is `storage_location.is_archived`'s alone (its warehouse is live).
            'UpdateStorageLocation' => ['code' => 'RELABELLED'],
            // Warehouse/location delete-restore C3: the live twin (an empty location of a live warehouse) is archived, 204; the
            // archived twin's 409 is `storage_location.is_archived`'s alone (a repeated delete, ST-9).
            'DeleteStorageLocation' => null,
            'UpdatePurchaseOrder' => ['expected_at' => '2030-01-01T00:00:00Z'],
            // ⚠ **An EMPTY body, and the reason is a control in this very trait rather than laziness.**
            // All three of `UpdateSalesOrder`'s fields are ids of seeded rows, and these bodies are
            // `static` -- so any id spelled here is one no fixture owns. The first attempt sent a
            // literal uuid and the trait refused it correctly: *"UpdateSalesOrder on the live twin was
            // refused (422), so a refusal of the archived row proves nothing"*. An empty PATCH is a
            // legal request (`submitted()` is empty, no column is written, the row is read back 200),
            // so the live twin succeeds and the archived twin's 409 is the archived state's alone.
            //
            // **What this case therefore does NOT prove, said rather than left to be assumed:** that
            // the archived guard runs *before* reference resolution. That ordering is proved by
            // `SalesOrderWriteTest::anArchivedOrderIsRefusedBeforeAnyReferenceIsResolved`, which sends
            // an unresolvable `warehouse_id` at an archived order and demands
            // `sales_order.is_archived` rather than `unknown_reference`.
            'UpdateSalesOrder' => [],
            'UpdatePurchaseOrderLine' => ['quantity' => '2'],
            // These bodies are `static`, so no seeded id may appear in one. A quantity is all this
            // operation needs, and the live twin must SUCCEED with it -- which is the trait's own control
            // that a refusal of the archived row is the archived state's doing and not the body's.
            'UpdateSalesOrderLine' => ['quantity' => '2'],
            // A `DELETE` carries no body, and the trait's selector puts it in the domain anyway.
            'DeleteSalesOrderLine' => null,
            // The `sales_order` fixture is a draft (`seedSalesOrder` defaults to it), so the LIVE twin succeeds
            // -- the trait's own control -- and the archived twin's 409 is `sales_order.is_archived`'s alone.
            'DeleteSalesOrder' => null,
            // Roles slice 2, C3: the base body; the driver adds `role_id` (the live / archived role) itself —
            // `ARCHIVED_SUBJECT_IN_THE_BODY`. The fixture role carries no code, so the live grant meets no E-15 rule.
            'AssignRole' => [],
            // Roles slice 4 C2: a rename. The fixture role carries no code (so no Q-A, no PC-4, no companion), and the actor
            // holds `role.edit`, so the LIVE twin succeeds and the archived twin's 409 is `role.is_archived`'s alone.
            'UpdateRole' => ['name' => 'Renamed role'],
            // G4-C1: a rename — no transition, no strip, so the LIVE twin succeeds and the archived (soft-deleted) twin's 409
            // is `app_user.is_archived`'s alone.
            'UpdateUser' => ['display_name' => 'Renamed person'],
            // G4-C2: a `DELETE` carries no body. The LIVE twin is deleted (the fixture person holds no role, so no E-15b; the
            // actor is someone else, so no E-15a); the archived twin's 409 is `app_user.is_archived`'s alone.
            'DeleteUser' => null,
            // Roles slice 4 C3: a `DELETE` carries no body. The fixture role is unheld with no proposal and the actor holds
            // `role.assign` (every declared code), so the LIVE twin is deleted and the archived twin's 409 is
            // `role.is_archived`'s alone.
            'DeleteRole' => null,
        ];
    }

    /** @param array<string, string> $variables */
    private static function archivedRowPath(HttpOperation $operation, array $variables): string
    {
        return (string) preg_replace_callback('/\{([^}]+)\}/', static function (array $m) use ($operation, $variables): string {
            self::assertArrayHasKey($m[1], $variables, $operation->getName().'\'s path takes {'.$m[1].'} and the fixture does not provide it.');

            return $variables[$m[1]];
        }, (string) $operation->getUriTemplate());
    }
}
