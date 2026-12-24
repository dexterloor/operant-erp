<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application;

use App\SharedKernel\ValueObject\AuditEvent;

/**
 * **Which tables have a History, and which read code opens it** — `ListAuditRecords`' `subject_type` domain and the E-5
 * second check's map (audit reads C2; `docs/session13/audit-reads-design.md` §4.1 and R1.5; final RED M-4, L-3, L-10).
 *
 * **Written out, never computed as `"{subject_type}.view"`** (`SEC` R-7, `g29-g30-sec.md`): no `credit_note.view`,
 * `customer_contact.view` or `customer_address.view` exists, so the naive form fails closed and finance's credit-note
 * History is empty. PC-9's mapping applies instead — a child read on its parent's code.
 *
 * **The domain** (final RED M-4): the subject types of `AuditEvent::BUSINESS` ∪ the tables of every built item-`GET` that
 * takes an `{id}`, minus the named exclusion `role_grant_proposal` (its read is gated `role.assign`, PC-16 / §5.2.3 —
 * pending privilege history is never a `.view` holder's). `app_user` and `role` are inside it (`GetUser`, `GetRole`; L-3):
 * every `role.*` event is a SECURITY event, so their History is always an empty page — never a 422, so a detail page's
 * History section renders empty rather than broken (`STATES.md`).
 *
 * `RecordHistorySubjectsTest` holds this map to that domain (equal keys), every value to a catalogue `.view` code, every
 * PC-9 table to PC-9's parsed read code, and every table with an item `GET` to that `GET`'s own gate — so under this
 * model's code-level permissions (H-3 (ii)) "may read its History" and "may open it" are one test.
 */
final class RecordHistorySubjects
{
    /** @var array<string, string> subject table => the read code the caller must hold besides `audit_log.view_record` */
    public const READ_CODES = [
        'app_user' => 'app_user.view',
        // PC-9: a credit note is money, read under `invoice.view` (owner ruling Q-B) — never a `credit_note.view`.
        'credit_note' => 'invoice.view',
        'customer' => 'customer.view',
        // PC-9: a customer's children are read under `customer.view`.
        'customer_address' => 'customer.view',
        'customer_contact' => 'customer.view',
        'fulfilment' => 'fulfilment.view',
        'goods_receipt' => 'goods_receipt.view',
        'inventory_item' => 'inventory_item.view',
        'invoice' => 'invoice.view',
        'purchase_order' => 'purchase_order.view',
        'role' => 'role.view',
        'sales_order' => 'sales_order.view',
        'sales_return' => 'sales_return.view',
        'stock_movement' => 'stock_movement.view',
        'storage_location' => 'storage_location.view',
        'supplier' => 'supplier.view',
        // G3-C0 (G-41, 2026-10-22): the catalogue entry keeps its own `.view` (`SECURITY_MODEL.md` PC-9's exception), so its
        // History is read under `supplier_product.view`, never the supplier's code (design D-C0-1). A removed entry's History
        // stays readable by id (G-52's precedent).
        'supplier_product' => 'supplier_product.view',
        // G7b (2026-10-22): `tenant_settings.updated` is BUSINESS, so the domain derivation forces this entry. The read code is
        // the singleton's own (`GetSettings`). The singleton serves no id, so this is the one type a caller may ask for without
        // one ({@see self::ONE_PER_WORKSPACE}, `RESIDUAL_GAPS.md` G-62 closing work 1, 2026-12-23).
        'tenant_settings' => 'tenant_settings.view',
        'warehouse' => 'warehouse.view',
    ];

    /**
     * `READ_CODES`' keys, as a constant — PHP refuses a function call in an attribute, and `?subject_type`'s enum is
     * declared in one. `RecordHistorySubjectsTest::theDeclaredEnumIsTheMapsKeys` holds the two equal.
     *
     * @var list<string>
     */
    public const TYPES = ['app_user', 'credit_note', 'customer', 'customer_address', 'customer_contact', 'fulfilment',
        'goods_receipt', 'inventory_item', 'invoice', 'purchase_order', 'role', 'sales_order', 'sales_return', 'stock_movement',
        'storage_location', 'supplier', 'supplier_product', 'tenant_settings', 'warehouse'];

    /**
     * **The types a workspace has at most one row of**, so a History may be asked for by type alone (`SECURITY_MODEL.md` PC-11
     * and E-5 as amended 2026-12-23, `RESIDUAL_GAPS.md` G-62 closing work 1). Written here and derived everywhere else: the
     * provider lets `subject_id` be left out for these, the reader refuses a null id for every other type, and
     * `AuditRecordReadTest::everyTypeAskedForWithoutAnIdHasOneRowPerWorkspace` holds each to a `UNIQUE (tenant_id)` in the database.
     *
     * Without an id the read returns every row of the type in the caller's workspace (row-level security bounds it); it does not
     * look the id up. For rows the app writes that is the same History.
     *
     * @var list<string>
     */
    public const ONE_PER_WORKSPACE = ['tenant_settings'];

    /**
     * **The kinds of record that belong to another and can be read with it** (`?include_parts=true`; `SECURITY_MODEL.md` PC-11 and
     * E-5, `RESIDUAL_GAPS.md` G-53, G-55). Record type => part type => [the part's column holding the record's id, the part's deletion event].
     * The deletion event's `metadata` carries the record's id under the same name as the column.
     *
     * A part may have a read code of its own (a supplier's entries, G-55): `AuditRecordAccess` checks every one
     * ({@see self::readCodesOf()}). Adding a kind is `SEC`'s and `ARCH`'s decision (`ARCHITECTURE.md` §5.2).
     *
     * @var array<string, array<string, array{string, string}>>
     */
    public const PARTS = [
        'customer' => [
            'customer_address' => ['customer_id', AuditEvent::CUSTOMER_ADDRESS_DELETED],
            'customer_contact' => ['customer_id', AuditEvent::CUSTOMER_CONTACT_DELETED],
        ],
        'supplier' => [
            'supplier_product' => ['supplier_id', AuditEvent::SUPPLIER_PRODUCT_DELETED],
        ],
    ];

    /** Not instantiable: a map, not a service. */
    private function __construct()
    {
    }

    /** The code the caller must hold to read `$subjectType`'s History, or null when the type has none. */
    public static function readCodeOf(string $subjectType): ?string
    {
        return self::READ_CODES[$subjectType] ?? null;
    }

    /** Whether `$subjectType`'s History may be asked for without an id ({@see self::ONE_PER_WORKSPACE}). */
    public static function isOnePerWorkspace(string $subjectType): bool
    {
        return \in_array($subjectType, self::ONE_PER_WORKSPACE, true);
    }

    /** @return array<string, array{string, string}> empty when the type has no parts */
    public static function partsOf(string $subjectType): array
    {
        return self::PARTS[$subjectType] ?? [];
    }

    /**
     * Every code a read needs: the record's own first, then each kind of part's when parts are asked for (E-5).
     *
     * @return non-empty-list<string>
     */
    public static function readCodesOf(string $subjectType, bool $includeParts): array
    {
        $types = [$subjectType, ...($includeParts ? array_keys(self::partsOf($subjectType)) : [])];

        return array_values(array_unique(array_map(static fn (string $type): string => self::READ_CODES[$type]
            ?? throw new \LogicException(\sprintf('"%s" is not a History subject; the declared enum should have refused it.', $type)), $types)));
    }
}
