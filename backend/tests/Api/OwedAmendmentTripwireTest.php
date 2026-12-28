<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Modules\UserManagement\Domain\DutyCatalogueFingerprint;
use App\Modules\UserManagement\Domain\SeparationOfDuty;
use App\Modules\UserManagement\Infrastructure\Messaging\PasswordResetRequestedHandler;
use App\Platform\Security\PermissionRequirement;
use App\Tests\Architecture\WriteOwnershipTest;
use App\Tests\Support\GeneratedSpec;
use App\Tests\Support\PhpSourceScan;
use App\Tests\Support\ResidualGapsDocument;
use PHPUnit\Framework\Attributes\Test;

/**
 * An owner-ruled amendment that is recorded but NOT YET APPLIED is owed at the
 * moment the operation it governs is built — and until this class existed, the
 * only thing standing between that build and a permission set the ruling
 * forbids was a sentence in `docs/API.md` §15.1 that somebody had to read.
 *
 * **Why this class is a test and not a register entry.** ADR-008's own D2 rule
 * is that work stays owed *"ON THE SEEDER … not on a date, and not on someone
 * remembering"*, and `docs/RESIDUAL_GAPS.md` CD-2 was carried the same way —
 * its pointer lived in `WriteOwnershipTest`'s failure message, where the person
 * is already standing. *(⚠ That pointer sat on the cross-module ownership
 * assertion, which a correct Inventory writer never trips — measured by `RED`
 * and the spar on 2026-09-22 — and CD-2 then CLOSED whole with `DepleteStock`,
 * on `WriteOwnershipTest::everyStockMovementReasonIsRegisteredToItsWriterAndPermission`:
 * a pointer is only as good as the assertion it hangs on.)* This class applies
 * that pattern to ADR-008 **Amendment 2.1**. A prose reminder cannot fail; this can.
 *
 * **The domain is the GENERATED SPEC, deliberately, not the documents.** Every
 * doc-parsing test in this suite SKIPS where `docs/` is absent (it is gitignored
 * — ROADMAP ruling B), so a tripwire that read `docs/API.md` would be silent in
 * exactly the environment that has no human reading the row either. The spec is
 * built from the running application, so this check has the same force
 * everywhere.
 *
 * **What it does NOT claim.** It does not detect whether A2.1 has been applied —
 * nothing mechanical can, because §4's role table is prose in a gitignored
 * document and `SecurityModelDocument` parses §3 only. It detects the *trigger*
 * and refuses to let it pass silently. Clearing the tripwire is a deliberate
 * edit to {@see self::OPERATIONS_OWING_AN_UNAPPLIED_AMENDMENT}, made in the same
 * commit that applies the amendment — the `PINNED_ALLOWLIST` mechanism this
 * suite uses elsewhere.
 */
final class OwedAmendmentTripwireTest extends ApiTestCase
{
    /**
     * G-91 (BK-11): `DutyCatalogueFingerprint::current()` when `app:roles:reconcile` arm H was last required to be run —
     * at its own commit, 2026-10-27. Moved only by the commit that changes the duty table or a default role, after the
     * steps in {@see self::theDutyTableAndDefaultRolesAreTheOnesTheHeldConflictReportWasLastRunFor()}'s message.
     */
    private const DUTY_CATALOGUE_FINGERPRINT = '138e2395706279cdd7d3616745cd81debf77293326765df2b47f9d350525fd80';

    /**
     * **`operationId` => the §4.2 path the row declares (for the reader; the
     * check compares keys only)** — the operations that owe an amendment that
     * must be applied in the same commit that builds them.
     *
     * ---------------------------------------------------------------------------
     * ⚖ RE-KEYED BY `operationId` 2026-09-23 (sales step 6, commit C1; design F-1)
     * ---------------------------------------------------------------------------
     * This map was keyed by `METHOD path`, and its docblock argued for that:
     * *"the path is what the spec exposes — an operation renamed on its way to
     * being built would slip an operationId pin."* **The argument was backwards,
     * and `1076ba3` had already measured why for the sibling pick-read pin.**
     * `API.md` §12.3 fixes the `operationId` as *Verb ++ Resource*, and it **is**
     * the §4.2 row name, so it cannot drift without the contract row moving with
     * it. A path is a spelling the builder chooses — and `/void` is the one
     * sub-resource §4.2 itself calls an exception — so a builder who wrote
     * `/invoices/{id}/voidance` would get a GREEN tripwire and A2.1 would ship
     * unapplied with nothing red. **A path pin that guesses wrong does not fail;
     * it stops firing, silently.** The positive control moved with the key: it is
     * {@see self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT}, the one the sibling methods
     * already use, and the path control this map used to carry
     * (`'POST /api/v1/purchase-orders'`) is deleted rather than left, because a
     * control whose domain no longer overlaps what the check compares is the
     * exact hole it was written to prevent.
     *
     * **Mutations re-run against THIS keying (a proof written for the path keying
     * is not evidence for this one):** planting `CreateGoodsReceipt` into the map
     * → RED naming it; breaking the control to `CreateGoodsReceiptX` → RED,
     * loudly. Recorded in `docs/session13/output9-sales-7-progress.md`, C1.
     *
     * @var array<string, string>
     */
    private const OPERATIONS_OWING_AN_UNAPPLIED_AMENDMENT = [
        // `VoidInvoice` LEFT this map on 2026-09-29 (sales step 6, C7, 'Let an invoice issued in error be voided, and
        // take voiding off admin'), which built it AND applied A2.1a in the same commit — ADR-008 A2.7 (owner ruling
        // 2026-09-23, Q3: "Amend: land in halves"): `invoice.void` joined SoD-3's controlled half in ADR-008 §2 and
        // `SeparationOfDuty::ROWS`, `admin` lost it by PC-14's derivation (54 -> 53), SEC-O-18 closed, and the live-holder
        // listing was run and reported. This test was RED naming `VoidInvoice` until then (pasted in
        // `docs/session13/output9-sales-7-progress.md`, C7). The two entries left owe A2.1b and SoD-5 — see `pointer()`.
        // `IssueCreditNote` LEFT this map on 2026-10-01 (sales step 7 C1, 'Let finance credit a returned shipment, and
        // keep a credited invoice from being voided or paid'), which built it AND applied pointer items 1–3 in the same
        // commit: `credit_note.issue` entered SECURITY_MODEL.md §3, PermissionCatalogue and a `permission`-row migration
        // TOGETHER with its SoD-3 entry (A2.1b) and SoD-5's row in ADR-008 §2 and SeparationOfDuty::ROWS; `admin` does not
        // hold it (PC-14); `sod_check.py` edited and re-run (cover 5). Holder listing not owed (item 4: the row entered with
        // its SoD entry). This test was RED naming `IssueCreditNote` until then. **The map is now EMPTY**: the method keeps
        // its positive control and a planted-map control, so it is not vacuous (`INVOICE_CORRECTIONS_NOT_YET_BUILT`'s shape).
        // `CreateSalesReturn` LEFT this map on 2026-10-01 (sales step 7 R2, 'Let a customer's returned goods be taken
        // back, and come off the bill only when a second person records them'), which built it AND applied pointer item
        // 2 in the same commit: `sales_return.create` (and `sales_return.view`, owner ruling Q-B) entered
        // SECURITY_MODEL.md §3, PermissionCatalogue and a `permission`-row migration; `admin` holds it by PC-14's inverse
        // clause. SoD-5 did NOT enter: its second code, `credit_note.issue`, is absent, and A2.7 puts SoD-5 in whichever
        // lands SECOND -- IssueCreditNote, whose entry stays. This test was RED naming `CreateSalesReturn` until then.
    ];

    /**
     * `operationId` => its §4.2 path, for the sales line reads that owe V2-C-14(b)'s
     * decision. *(Keyed by `METHOD path` until 2026-09-23; re-keyed with the A2.1
     * map above so that no method in this class compares against a path. The map
     * was already empty, so no behaviour moved.)*
     *
     * **⚠ CLEARED 2026-09-21, IN THE COMMIT THAT APPLIED THE DECISION.** It held
     * `'GET /api/v1/sales-orders/{id}/lines' => 'ListSalesOrderLines'`; that
     * operation shipped with `SalesOrderLineRow`'s `CASE` derivation and with
     * {@see self::REPLACEMENT_ASSERTION} driving it, which is step 2 of the failure
     * message below. Moving the entry is the deliberate act that says the decision
     * was applied — it was not moved to get green, and the diff that clears it is the
     * diff that adds the derivation and its test.
     *
     * @var array<string, string>
     */
    private const OPERATIONS_OWING_THE_REMAINDER_DECISION = [];

    /**
     * The assertion that carries V2-C-14(b) now that the pin above is empty.
     *
     * It is named here, not merely mentioned in prose, so that
     * {@see self::noOperationOwingTheCancelledRemainderDecisionHasBeenBuilt} has
     * something left to fail on: delete or rename that test and this class goes red
     * naming it, rather than the obligation evaporating quietly.
     */
    private const REPLACEMENT_ASSERTION = [
        \App\Tests\Api\SalesOrderLineReadTest::class,
        'aCancelledOrdersLinesOweNothingAndALiveOrdersOweTheirRemainder',
    ];

    /**
     * **`operationId` => the pick read it may never ship without** (converted 2026-09-22, sales step 5 C3 —
     * it read `'CreateFulfilment' => 'the V2-S-1b pick read'` while the read was unbuilt). The map is an
     * implication now, not a pin to be emptied: an empty pin is the empty-set trap this class already records.
     *
     * *(History:)* `METHOD path` => the operation that owes **V2-S-1b**, the money-free pick read.
     *
     * §4.2 declares `CreateFulfilment` at `POST /sales-orders/{id}/fulfilments`;
     * the spec prefixes `/api/v1` (the history of the path control this class
     * carried until 2026-09-23 is on the A2.1 map's docblock).
     *
     * **Why only this row, when the carry is recorded on `ListSalesOrders` too.**
     * The owner re-anchored the gate on 2026-09-20 onto `CreateFulfilment`
     * alone, so `ListSalesOrders` no longer owes it and pinning that row would
     * redden on an operation the ruling released.
     *
     * @var array<string, string>
     */
    private const OPERATIONS_OWING_THE_PICK_READ = [
        'CreateFulfilment' => 'GetPickList',
    ];

    /** The pick read's gate: V2-S-1b clause 3, `fulfilment.view` ALONE, read from the registry (owner ruling R7). */
    private const THE_PICK_READS_PERMISSION = 'fulfilment.view';

    /**
     * The positive control for **every** pin in this class — each is keyed by
     * **`operationId`** and not by path (the A2.1 map and the remainder map
     * joined the pick-read pin on 2026-09-23).
     *
     * **Why this replaced a nested-PATH control on 2026-09-20, hours after that
     * control was added.** The pin used to be the path
     * `POST /api/v1/sales-orders/{id}/fulfilments`, and that path was a
     * **guess** — nothing built it yet. Measured against the live spec the same
     * day, this codebase spells action sub-resources with a **singular** noun
     * (`.../{id}/cancellation` is `CancelSalesOrder`, `.../{id}/confirmation` is
     * `ConfirmSalesOrder`) and document creates with a **plural** one
     * (`.../{id}/goods-receipts` is `CreateGoodsReceipt`). `CreateFulfilment` is
     * a document create, so `fulfilments` was plausible — **and a coin flip.**
     * A pin that loses that flip does not fail; it **silently never fires**, and
     * the gate is gone with nothing to show for it.
     *
     * `operationId` has no such freedom: `API.md` §12.3 fixes it as
     * *Verb ++ Resource*, it **is** the §4.2 row name, and the generated spec
     * carries one on **all 26** built operations (measured 2026-09-20). Keying
     * on it removes the guess instead of documenting it.
     *
     * `CreateGoodsReceipt` is the structural twin — a built nested document
     * create — so if the spec ever stops exposing `operationId`, or spells it
     * some other way, this control fails **loudly** and the pin below is not
     * silently compared against an empty set.
     */
    private const AN_OPERATION_ID_KNOWN_TO_BE_BUILT = 'CreateGoodsReceipt';

    // *(The pin `OPERATIONS_OWING_THE_RESTORE_COLLISIONS` — `operationId => table`, V2-R-12b's order-level restore
    // collisions plus `<table>.restored`, red the moment an order restore entered the spec — was DELETED at order restores
    // C3 (2026-10-22, final RED L-3) once both order restores had shipped with every owed item; its method
    // `noOperationOwingTheRestoreCollisionsHasBeenBuilt` went with it. The obligations are carried by the implication
    // below, whose carriers are the named tests; it is never emptied.)*

    /**
     * **`operationId` => the tests that carry V2-R-12b's order-restore collisions and the restore's other owed items, once
     * built** (order restores C2, 2026-10-21; `order-restores-design.md` R1.6, final RED L-3/L-6). The house implication
     * (`OPERATIONS_OWING_THE_RETURNED_DEDUCTION`'s shape): while the restore is in the spec, every carrier must exist. A
     * pin emptied would hold over nothing, and a deleted carrier would take its obligation with it silently. It detects a
     * removed or renamed carrier, not a weakened one. `RestorePurchaseOrder` joined at C3 (2026-10-22), and this map is never emptied.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_CARRYING_THE_RESTORE_COLLISIONS = [
        'RestoreSalesOrder' => [
            // 1. the order key — reachable, translated, reached alone.
            [SalesOrderRestoreTest::class, 'anOrderWhoseRetryKeyALiveOrderNowHoldsIsRefusedOnTheOrderKey'],
            // 2. the line key across orders — reachable, raised in the trigger (T-1), reached alone.
            [SalesOrderRestoreTest::class, 'anOrderWhoseLineKeyALineOnAnotherOrderNowHoldsIsRefusedOnTheLineKey'],
            // 3. the order number — unreachable since Q4, NOT translated; the proof.
            [SalesOrderRestoreTest::class, 'aDeletedOrdersNumberIsNeverReissuedSoItsRestoreCannotCollideOnIt'],
            // 4. the line number — unreachable through the API, MAPPED anyway (R1.2), owner-seeded.
            [SalesOrderRestoreTest::class, 'twoDeletedLinesSharingANumberAreRefusedOnTheLineNumber'],
            // Already done at the database (Q3, `Version20260921000200`), on both parents.
            [\App\Tests\Tenancy\DeletionPolicyTest::class, 'restoringAnOrderWhoseReplacementLineHoldsTheArchivedLinesNumberAndKeySucceeds'],
            // Q3 through the API, and the total-equals-live-lines assertion (R1.3: no recompute).
            [SalesOrderRestoreTest::class, 'aDeletedDraftComesBackWithTheLinesDeletedWithItAndATotalThatIsTheirSum'],
            // The audit event, minted in the commit.
            [SalesOrderRestoreTest::class, 'aRestoreWritesOneRestoredRowAndARepeatIsRefusedWithoutASecond'],
            // C5's invariant and API-O-34's, and the refusal order (R1.4, final RED M-1).
            [SalesOrderRestoreTest::class, 'aDraftIsNotRestoredOntoAnArchivedCustomer'],
            [SalesOrderRestoreTest::class, 'aDraftIsNotRestoredOntoAnArchivedWarehouse'],
            [SalesOrderRestoreTest::class, 'whenBothParentsAreArchivedTheWarehouseIsNamed'],
            // The parent locks, delete first (R1.7 R-1d / R-2d).
            [SalesOrderRestoreTest::class, 'aRestoreRacingADeleteOfItsCustomerWaitsAndIsRefused'],
            [SalesOrderRestoreTest::class, 'aRestoreRacingADeleteOfItsWarehouseWaitsAndIsRefused'],
            // E9-3's twin, bidirectional.
            [SalesOrderCreateTest::class, 'theArchivedIdProblemIsWhyNoOrderRestoreShips'],
        ],
        // Order restores C3 (2026-10-22): the purchase twin, moved from the deleted pin with its carriers (R1.6).
        'RestorePurchaseOrder' => [
            // 1. the order key — reachable for keyed orders, translated, reached alone.
            [PurchaseOrderRestoreTest::class, 'anOrderWhoseRetryKeyALiveOrderNowHoldsIsRefusedOnTheOrderKey'],
            // 2. the line key across orders — reachable, raised in the trigger, reached alone.
            [PurchaseOrderRestoreTest::class, 'anOrderWhoseLineKeyALineOnAnotherOrderNowHoldsIsRefusedOnTheLineKey'],
            // 3. the order number — LEGACY-reachable (pre-Q4), translated, owner-seeded.
            [PurchaseOrderRestoreTest::class, 'aLegacyOrderWhoseNumberALiveOrderWasGivenIsRefusedOnTheNumber'],
            // 4. the line number — LEGACY-reachable (pre-`3292c4a` re-stamp, RED H-1), translated, fixture (a).
            [PurchaseOrderRestoreTest::class, 'legacyFixtureA_twoRevivedLinesSharingANumberAreRefusedOnTheLineNumber'],
            // 5. the total — recomputed (R1.3), fixture (b); an overflow is a 409, never a 500, fixture (c).
            [PurchaseOrderRestoreTest::class, 'legacyFixtureB_aRevivedLegacyLineIsCountedInTheRecomputedTotal'],
            [PurchaseOrderRestoreTest::class, 'legacyFixtureC_revivedLinesWhoseSumOverflowsAreRefusedNotA500'],
            // Already done at the database (Q3, `Version20260921000200`), on both parents.
            [\App\Tests\Tenancy\DeletionPolicyTest::class, 'restoringAnOrderWhoseReplacementLineHoldsTheArchivedLinesNumberAndKeySucceeds'],
            // Q3 through the API, and the total-equals-live-lines assertion.
            [PurchaseOrderRestoreTest::class, 'aDeletedDraftComesBackWithTheLinesDeletedWithItAndATotalThatIsTheirSum'],
            // The audit event, minted in the commit.
            [PurchaseOrderRestoreTest::class, 'aRestoreWritesOneRestoredRowAndARepeatIsRefusedWithoutASecond'],
            // C5's invariant and API-O-34's, and the refusal order (warehouse first; the spar, binding).
            [PurchaseOrderRestoreTest::class, 'aDraftIsNotRestoredOntoAnArchivedSupplier'],
            [PurchaseOrderRestoreTest::class, 'aDraftIsNotRestoredOntoAnArchivedWarehouse'],
            [PurchaseOrderRestoreTest::class, 'whenBothParentsAreArchivedTheWarehouseIsNamed'],
            // The parent locks, delete first (R1.7 R-1d / R-2d).
            [PurchaseOrderRestoreTest::class, 'aRestoreRacingADeleteOfItsSupplierWaitsAndIsRefused'],
            [PurchaseOrderRestoreTest::class, 'aRestoreRacingADeleteOfItsWarehouseWaitsAndIsRefused'],
            // E9-3's twin, bidirectional, with its `status` control (C3).
            [PurchaseOrderOperationContractTest::class, 'theArchivedIdProblemIsWhyNoRestoreShips'],
        ],
    ];

    /**
     * The order-restore implication's positive control (the deleted pin's, until C3): a BUILT restore, so the spec is
     * known to carry `Restore*` operationIds the way the implication reads them. `RestoreSalesOrderLine` is the nearest twin — it owns and translates
     * the line-level half of the same hazard.
     */
    private const A_RESTORE_KNOWN_TO_BE_BUILT = 'RestoreSalesOrderLine';

    /**
     * **`operationId` => the tests that carry Q1's returned-before-issue deduction, as refined by Q-L (a′)** (sales step
     * 6, C3, 2026-09-28; owner ruling Q1 *"What shipped"*; refined 2026-09-30, `output9-sales-8-ruling.md` Q-L).
     *
     * ⚖ **CONVERTED 2026-10-01 (sales step 7 R2) from a pin into an IMPLICATION — not emptied.** It read
     * `'CreateSalesReturn' => 'IssueInvoice bills shipped - returned-before-issue'` while the return was unbuilt, and
     * went red the moment it was built. The commit that built it applied all four owed items and turned the entry into
     * *"CreateSalesReturn is never in the spec without these named tests"*, as `REPLACEMENT_ASSERTION` did for
     * V2-C-14(b): an emptied pin would hold over nothing (`:646`'s own guard), and a deleted test would take the
     * obligation with it silently. Keyed by `operationId` for `1076ba3`'s reason.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_OWING_THE_RETURNED_DEDUCTION = [
        'CreateSalesReturn' => [
            [SalesReturnCreateTest::class, 'anInvoiceBillsWhatShippedLessOnlyTheReturnsThatDeduct'],
            [SalesReturnCreateTest::class, 'aShipmentWhollyReturnedBeforeBillingIsNotInvoicedAndAFreeOneStillIs'],
            [SalesReturnCreateTest::class, 'aShipmentAlreadyInvoicedCannotBeRecordedInError'],
            [PurchaseOrderRowLockTest::class, 'aReturnAndAnIssueOfOneShipmentSerialiseOnTheOrderLock'],
        ],
    ];

    /**
     * **`operationId` => what it owes: V2-R-17's enforcement and the invoice's credit fields** (sales step 6, C3).
     * The failure message is `SEC`'s text (`output9-sales-7-sec.md` §7.3), verbatim, plus item 6 as `SEC` signed it
     * on 2026-09-23 (§16).
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_OWING_THE_INVOICE_CREDIT_FIELDS = [
        // ⚖ CONVERTED 2026-10-01 (sales step 7 C1) from a pin into an IMPLICATION — not emptied (the method's own guard,
        // design §9 RED M-1): it read `'IssueCreditNote' => 'V2-R-17 + V2-C-10 + V2-R-16 + A2.1b + V2-S-9'` and went red
        // the moment the credit note was built. The commit that built it applied all six owed items; the entry now names
        // the tests that carry them, so a removed carrier is red. Items 2 and 3 (V2-C-10, V2-R-16) were met early, at C0.
        'IssueCreditNote' => [
            [PurchaseOrderRowLockTest::class, 'aVoidAndACreditOfOneInvoiceRaceAndExactlyOneSucceeds'],      // 1. V2-R-17, both orders
            [CreditNoteIssueTest::class, 'creditingAnInvoiceToZeroMovesItToCreditedAndShutsPaymentAndVoid'], // 1, 3. V2-R-17 / V2-R-16
            [InvoiceCreditedSegmentTest::class, 'aPartlyCreditedInvoiceThatWasPaidReadsPaid'],             // 2. V2-C-10 (C0)
            [InvoiceCreditedSegmentTest::class, 'everyInvoiceIsInExactlyOneSegment'],                      // 3. V2-R-16 (C0)
            [CreditNoteIssueTest::class, 'eachLineIsAShippedLineTheReturnTookBack'],                       // 5. V2-S-9
            [CreditNoteIssueTest::class, 'moreCannotBeCreditedThanReturnedOrBilled'],                      // 5. V2-S-9
            [CreditNoteIssueTest::class, 'aCreditedInvoiceIsRefusedVoidingBeforeBPrimeIsAsked'],           // 6. B′ precedence
        ],
    ];

    /**
     * **The D-1 residual (design §19 C3; owner ruling Q6 *"Four chunks"*): `IssueInvoice` ships in chunk 2, before
     * the operations that correct an issued invoice.** While `IssueInvoice` is in the spec, each correction must be in
     * the spec too — or named here, against the `RESIDUAL_GAPS.md` row that carries its absence. Both directions are
     * held: a correction that is built but still listed here is red too, so its half of G-14 is closed in the same
     * commit that builds it. C7 empties the map and G-14 closes.
     *
     * @var array<string, string> correction operationId => the residual row carrying its absence
     */
    private const INVOICE_CORRECTIONS_NOT_YET_BUILT = [
        // `ReverseInvoicePayment` LEFT this map on 2026-09-28 (sales step 6, C6), which shipped it and closed G-14's
        // payment half in the same commit — this test was red until both were done, as its docblock says.
        // `VoidInvoice` LEFT it on 2026-09-29 (sales step 6, C7), which shipped it and closed G-14's void half — and so
        // G-14 — in the same commit. The map is now EMPTY: the implication holds literally, and the planted controls
        // below (literal maps, never this one) keep the check from being vacuous.
    ];

    /**
     * The built operations that touch invoices or credits, each a ruling that it cannot lower a credit or raise a total
     * ({@see self::noCreditOrInvoiceOperationShipsOffTheAllowList()}). Sales step 7 C0, 2026-10-01.
     */
    private const CREDIT_AND_INVOICE_OPERATIONS = [
        'IssueInvoice', 'GetInvoice', 'ListInvoices', 'PayInvoice', 'ReverseInvoicePayment', 'VoidInvoice', 'ListInvoiceLines',
        // Sales step 7 C1 (2026-10-01): a credit note only RAISES an invoice's credited sum (`credit_note_total_positive`),
        // and its read lowers nothing.
        'IssueCreditNote', 'GetCreditNote',
        // Sales step 7 C1b (2026-10-01): an adjustment is a `credit_note` row like any other — it only RAISES the
        // invoice's credited sum (`credit_note_total_positive`) and writes nothing to `invoice`. A ruling made by the
        // person moving this list (the pin cannot judge it): it cannot lower a credit or raise a total.
        'IssueAdjustmentCreditNote',
        // Sales step 7 C2 (2026-10-02): the credit-note register is a read — it writes nothing, so it can neither lower a
        // credit nor raise a total. A ruling made by the person moving this list.
        'ListCreditNotes',
    ];

    /**
     * **What roles slice 3 hands forward, mechanised** (`docs/session13/roles-s3-design.md` §11; C1, 2026-10-04). E-15e's
     * proposals now exist, and five operations (unbuilt then) owed something to them — `UpdateRole` (C2) and `DeleteRole` (C3)
     * have left, three remain. Each key is an `operationId` (the pick-read
     * precedent, `1076ba3`); each value is the obligation the failure message carries — the design §11 table, condensed;
     * the design and `SECURITY_MODEL.md` §5.2 are the authority. **`GetUser` is not keyed: Q-1 was ruled "withdraw"** (its
     * §15.1 cell records it). Clearing an entry is a deliberate edit in the commit that does the work.
     *
     * @var array<string, string>
     */
    /**
     * ⚖ **G-35's IMPLICATION** (audit reads C1, 2026-10-21; `docs/session13/audit-reads-owner-q-ruling.md` §2.6 / §5 C1, judge
     * ruling under the owner's delegation; final RED L-6) — **converted, key by key, from the pin map
     * `OPERATIONS_OWING_THE_G35_RERATING`, never emptied by hand** (the {@see self::OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION}
     * precedent). That map was keyed on the two audit reads (customers slice 1 C2, judge FINAL item 10: the customer trail
     * attributed a payment-terms change that only owner SQL could read):
     *  - `'ListAuditLogEntries' => 'the whole-trail read'` went red when C1 built it; C1 re-rated G-35 **Low** on three
     *    conditions, the first of which is that the trail serves every payment-terms value set, filterable by `event_type`;
     *  - `'ListAuditRecords' => 'the record-history read … must resolve customer through PC-9 (customer.view), never
     *    "{subject_type}.view"'` went red when **C2** built it (2026-10-21) and converted here: its carrier is
     *    `RecordHistorySubjectsTest::aCustomerAndItsChildrenAreReadOnCustomerView` (final RED M-1). With both keys converted
     *    the pin map was empty, so it was removed with its pin half rather than left asserting over nothing.
     * Now: neither read is in the spec without its carrier test ({@see self::noAuditReadShipsWithoutReRatingG35()}) — and
     * `RESIDUAL_GAPS.md` G-35 still carries the Low ruling line ({@see self::g35CarriesItsLowRulingWhileTheTrailIsReadable()}).
     * Removing the trail's carrier returns G-35 to Medium; removing the History's unpins the PC-9 clause the pin carried.
     *
     * **The supplier twin is not mirrored** (G-19 decision, ruling §2.5): the CUSTOMER trail records the terms VALUE since
     * C0a; the supplier trail still records names only (`SupplierWriteTest::theUpdatedRowCarriesNamesNeverValues`, below),
     * because supplier terms are credit the tenant receives — a long one favours the tenant.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_CARRYING_THE_G35_LOW_RATING = [
        'ListAuditLogEntries' => [
            [AuditLogReadTest::class, 'theTrailShowsEveryPaymentTermsValueSet'],
        ],
        // Audit reads C2: converted from the pin's last key (its PC-9 clause).
        'ListAuditRecords' => [
            [RecordHistorySubjectsTest::class, 'aCustomerAndItsChildrenAreReadOnCustomerView'],
        ],
    ];

    /** The line G-35 must carry while {@see self::OPERATIONS_CARRYING_THE_G35_LOW_RATING} holds (ruling §2.6, verbatim). */
    private const G35_LOW_RULING_LINE = '**Low** (`SEC`, judge ruling 2026-10-20';

    /**
     * **The supplier twin of G-35's trail, framed as a decision** (customers slice 1 C2, 2026-10-09; judge C-5, C-7).
     * `UpdateSupplier` accepts the same five fields as `UpdateCustomer`; G-19's asymmetry rule says the two edits must not
     * diverge silently. Keyed by `operationId`.
     *
     * ⚖ **CONVERTED 2026-10-12 (suppliers slice 1 C2) from a pin into an IMPLICATION — not emptied** (the
     * {@see self::OPERATIONS_OWING_THE_RETURNED_DEDUCTION} precedent). It read `'UpdateSupplier' => 'mint supplier.updated
     * … or record a twin gap'` and went red the moment `UpdateSupplier` was built; that commit took the first branch (owner
     * Q-S5: `supplier.created` / `supplier.updated`, field names only, row-locked diff — and ONLY those two, final RED
     * M-A). Now: `UpdateSupplier` is never in the spec without the tests that carry the trail.
     *
     * **Diverged deliberately since 2026-10-20 (G-35 (g), C0a; G-19 decision, `audit-reads-owner-q-ruling.md` §2.5):** the
     * CUSTOMER trail records the payment-terms VALUE; the supplier trail is not mirrored and still records names only —
     * supplier terms are credit the tenant receives, and a long one favours the tenant.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION = [
        'UpdateSupplier' => [
            [SupplierWriteTest::class, 'aCreatedSupplierWritesExactlyOneSupplierCreatedRow'],
            [SupplierWriteTest::class, 'anUpdateWritesOneRowNamingOnlyTheChangedFields'],
            [SupplierWriteTest::class, 'aNoOpUpdateWritesNoRowAndNoStatement'],
            [SupplierWriteTest::class, 'theUpdatedRowCarriesNamesNeverValues'],
            [SupplierWriteTest::class, 'aTermsResetRacingATermsChangeIsAttributedToTheResetter'],
            [SupplierWriteTest::class, 'onlyTheSupplierEventsWithAWriterAreMinted'],
        ],
    ];

    /**
     * **The customer address trail** (suppliers slice 1 C2b, 2026-10-12; owner ruling F-12 / S4 "Record address changes",
     * `docs/session13/suppliers-s1-ruling.md`) — an implication from its first day, the supplier map's shape: while either
     * address write is in the spec, the tests that carry its trail must exist. Until C2b the shipped `CreateCustomerAddress`
     * / `UpdateCustomerAddress` wrote no row (customers C3 deviation D-1), and nothing would have gone red had the trail
     * been dropped again.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_OWING_THE_ADDRESS_TRAIL = [
        'CreateCustomerAddress' => [
            [CustomerAddressWriteTest::class, 'aCreatedAddressWritesExactlyOneCustomerAddressCreatedRow'],
            [CustomerAddressWriteTest::class, 'aReplayedOrRefusedCreateWritesNoRow'],
        ],
        'UpdateCustomerAddress' => [
            [CustomerAddressWriteTest::class, 'anAddressUpdateWritesOneRowNamingOnlyTheChangedFields'],
            [CustomerAddressWriteTest::class, 'aNoOpAddressUpdateWritesNoRowAndNoStatement'],
            [CustomerAddressWriteTest::class, 'aRefusedAddressUpdateWritesNoRow'],
            [CustomerAddressWriteTest::class, 'theAddressUpdatedRowCarriesNamesNeverValues'],
            [CustomerAddressWriteTest::class, 'aDiversionRacingACorrectionIsAttributedToTheCorrector'],
        ],
        // Customers slice 2 C3: one `.deleted {"customer_id"}` per removed row (the key pinned literally); none on a 404,
        // a refusal or a lost double delete.
        'DeleteCustomerAddress' => [
            [CustomerAddressWriteTest::class, 'aDeletedAddressWritesOneRowCarryingItsCustomer'],
            [CustomerAddressWriteTest::class, 'aRefusedOrEmptyDeleteWritesNoRow'],
            [CustomerAddressWriteTest::class, 'aSecondConcurrentAddressDeleteWaitsOnTheAddressAndIsA404WritingNoSecondRow'],
        ],
    ];

    // RETIRED 2026-10-22 with its work (G7b `UpdateSettings`): `OPERATIONS_OWING_THE_SETTINGS_NAME_MOVE` held RO-S1's source
    // move (G7a, 2026-10-21; `cursor-g7a-red.md` M-3) keyed on `UpdateSettings`. The commit that built `UpdateSettings` added
    // `tenant_settings.display_name` backfilled from `tenant.name` (`Version20261022020000`), moved `SettingsReader` to it,
    // granted `erp_app` UPDATE (display_name, updated_at) only — never on `tenant` — edited `SchemaManifest`, split
    // `TenantSettingsStorageTest`'s write pin, built `SettingsContractTest::everyDeclaredSettingsFieldHasAColumn` and gave the
    // notice. The map and `noSettingsWriteShipsWithoutMovingTheNameItReads` were removed in that commit, not hand-edited green.

    // **RETIRED 2026-10-23 (G5-C3): `OPERATIONS_OWING_THE_DERIVED_ARM_CARRIES` and its arrival pin
    // `noDerivedOperationShipsWithoutTheDerivedArmsCarries`** (G5-D0, 2026-10-22). Its last key, `CreateBulkRestoration`, LEFT
    // with every carry built: (1) `CreateBulkRestorationProcessor` acts only through `resolvedFor()`
    // (`BulkRestorationTest::aBodyReadTwoWaysIsAServerErrorNotARestoration` plants the mismatch); (2)
    // `PermissionEnforcementContractTest::PINNED_PERMISSIONS`/`PINNED_RESOLVERS`, §4.2's `*(derived)*` cell,
    // `BulkRestorationPermission` (a `DerivedPermission`); (3) `ErrorContractTest`'s derived arm and a `CreateBulkRestoration`
    // recipe in `OperationSuccessRecipes`; (4) `MarginSourcesDerivationTest::derivedArm()` asserts its response serves no
    // money. With no derived operation left unbuilt the map held over nothing, so it was removed, not hand-edited green.

    // **RETIRED 2026-10-22 (G3-C1): `OPERATIONS_OWING_THE_CATALOGUE_TRAIL` and its arrival pin
    // `noCatalogueCostReachesASuggestionWithoutItsTrail`** (suppliers slice 1 C3, 2026-10-12; reworded at G3-C0). The pin was
    // `RESIDUAL_GAPS.md` G-41's hard trigger, keyed on `ListReorderSuggestions`. Its first obligation — the catalogue trail —
    // was built at G3-C0 (`24158cc`, G-41 CLOSED); its last — *never suggest ordering from an archived preferred supplier* —
    // left in this commit with its work: `ReorderSuggestionTest::anArchivedPreferredSupplierIsNeverSuggested` proves it on the
    // built operation, so the map would be empty, and an empty arrival pin asserts nothing (its own anti-vacuity line said
    // so). Deleted with its method, not hand-edited green (design §1.5, §2.8; the `OPERATIONS_OWING_THE_PARENT_LOCK` precedent).

    // **RETIRED 2026-10-19 (customers slice 2 C3): `OPERATIONS_OWING_THE_PARENT_LOCK` and its arrival pin
    // `noCustomerChildWriteShipsWithoutTheParentLock`** (C5 C4b, 2026-10-14). The pin named the unbuilt customer child writes
    // and went red the moment one arrived without the parent lock. Its last entry, `DeleteCustomerAddress`, left in this
    // commit with its work, so the map is empty — and an empty arrival pin asserts nothing (its own anti-vacuity line said
    // so). Its job passed to {@see self::CUSTOMER_CHILD_WRITES_CARRY_THE_PARENT_LOCK} (customers slice 2 C1), which names the
    // race tests that PROVE each built child write's parent lock and derives its completeness from the spec. Deleted, not
    // hand-edited green (design R1.10; `ARCH` A-2 condition 1).

    /**
     * **Every BUILT customer child write names the tests that prove its parent lock** (customers slice 2 C1, 2026-10-19;
     * `docs/session13/customers-s2-design.md` Revision 2 R2.4, final RED F-M2, `ARCH` A-2). operationId ⇒ its carriers
     * (`[testClass, method]`): the archive race for every child write and, for the contact writes (owner Q-1 (a)), the
     * two-primaries race — an archive race passes with `FOR KEY SHARE` too, so it cannot evidence the stronger lock (A-2
     * condition 2). **The map proves the carriers exist; the races prove the locks; removing a lock is caught by the race,
     * removing a race by the map; a child write under another prefix is not seen** (A-2 condition 3). Completeness is
     * DERIVED: every built non-GET operation at `/api/v1/customers/{id}/<segment>…` (segment not in
     * {@see self::PARTY_ACTION_SEGMENTS}) must be a key.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const CUSTOMER_CHILD_WRITES_CARRY_THE_PARENT_LOCK = [
        'CreateCustomerAddress' => [
            [CustomerDeleteTest::class, 'anAddressAddedWhileTheCustomerIsBeingArchivedIsRefused'],
        ],
        'UpdateCustomerAddress' => [
            [CustomerDeleteTest::class, 'anAddressChangedWhileTheCustomerIsBeingArchivedIsRefused'],
        ],
        'CreateCustomerContact' => [
            [CustomerContactWriteTest::class, 'aContactAddedWhileTheCustomerIsBeingArchivedIsRefused'],
            [CustomerContactWriteTest::class, 'twoRequestsMakingContactsPrimaryAtOnceLeaveExactlyOne'],
        ],
        'UpdateCustomerContact' => [
            [CustomerContactWriteTest::class, 'aContactChangedWhileTheCustomerIsBeingArchivedIsRefused'],
            [CustomerContactWriteTest::class, 'aContactMarkedPrimaryWhileAnotherIsBeingAddedAsPrimaryWaitsThenMovesTheMark'],
        ],
        // C2: the archive race, and the double delete (the second waits on the customer — the parent lock, Q-1 (a)).
        'DeleteCustomerContact' => [
            [CustomerContactDeleteTest::class, 'aContactRemovedWhileTheCustomerIsBeingArchivedIsRefused'],
            [CustomerContactDeleteTest::class, 'aSecondConcurrentDeleteWaitsOnTheCustomerAndIsA404WritingNoSecondRow'],
        ],
        // C3: the archive race (the parent `FOR KEY SHARE` waits on `DeleteCustomer`'s `FOR UPDATE`).
        'DeleteCustomerAddress' => [
            [CustomerAddressWriteTest::class, 'anAddressRemovedWhileTheCustomerIsBeingArchivedIsRefused'],
        ],
    ];

    /** The `/customers/{id}/<segment>` actions on the PARTY itself, not a child (`RestoreCustomer`); excluded from completeness. */
    private const PARTY_ACTION_SEGMENTS = ['restoration'];

    /**
     * **The customer contact trail** (customers slice 2 C1, 2026-10-19; owner Q-2 "yes, record contact changes",
     * `docs/session13/s35-ruling.md`) — {@see self::OPERATIONS_OWING_THE_ADDRESS_TRAIL}'s shape: while either contact write is
     * in the spec, the tests that carry its trail must exist.
     *
     * @var array<string, list<array{0: class-string, 1: string}>>
     */
    private const OPERATIONS_OWING_THE_CONTACT_TRAIL = [
        'CreateCustomerContact' => [
            [CustomerContactWriteTest::class, 'aCreatedContactWritesExactlyOneCustomerContactCreatedRow'],
            [CustomerContactWriteTest::class, 'aReplayedOrRefusedContactCreateWritesNoRow'],
            [CustomerContactWriteTest::class, 'aDemotedContactGetsItsOwnUpdatedRow'],
        ],
        'UpdateCustomerContact' => [
            [CustomerContactWriteTest::class, 'aContactUpdateWritesOneRowNamingOnlyTheChangedFields'],
            [CustomerContactWriteTest::class, 'aNoOpContactUpdateWritesNoRowAndNoStatement'],
            [CustomerContactWriteTest::class, 'theContactUpdatedRowCarriesNamesNeverValues'],
            [CustomerContactWriteTest::class, 'aDemotedContactGetsItsOwnUpdatedRow'],
        ],
        // C2: one `.deleted {"customer_id"}` per removed row; none on a 404 or a refusal.
        'DeleteCustomerContact' => [
            [CustomerContactDeleteTest::class, 'aRemovedContactWritesExactlyOneDeletedRowNamingItsCustomer'],
            [CustomerContactDeleteTest::class, 'aRefusedOrRepeatedDeleteWritesNoRow'],
        ],
    ];

    // **RETIRED 2026-10-23 (G5-C3): `OPERATIONS_OWING_THE_ARCHIVE_RULES` and its arrival pin
    // `noArchiveOfAWarehouseOrLocationShipsWithoutItsRules`** (warehouses-s1 §4.7; bulk parity `stock-transfer-sec.md` §5).
    // Its last key, `CreateBulkRestoration`, LEFT with its work done: each member runs exactly its single `Restore*` writer
    // method under a savepoint (`BulkArchiveMember::restore()`), so every liveness rule and collision translation is
    // inherited; a refused member is not applied with no per-id reason (E-14); one `<table>.restored` row per applied
    // member (`BulkRestorationTest`'s seven parity cases and `aCollidingMemberIsNotAppliedAndTheRestStand`). G-50 CLOSED.

    // The G-44 release pin (OPERATIONS_THAT_CAN_RELEASE_HELD_STOCK / THE_RELEASE_RULE) was DELETED at CreateStockTransfer's C1
    // (2026-10-20; SEC docs/session13/stock-transfer-sec.md §4): both stock_movement.adjust operations apply the rule
    // (StockAdjustmentReleaseTest, StockTransferReleaseTest), no unbuilt operation moves stock, and the rule now rides on
    // WriteOwnershipTest::everyStockLevelWriterHasARecordedReleaseDecision (SEC stock-transfer-sec-2.md §2) and on that
    // file's stock-movement registry message.

    /**
     * **G-7's renewed premise, as data** (stock reads C1, 2026-10-14; design §4.6 + R-M1): owner ruling Q1 renewed model A
     * on *"stock visible, on-hand only"* — so no response may serve either name. A differently named field (`available`,
     * `atp`) is NOT seen: that residual is stated in the method's docblock, not hidden.
     *
     * @var list<string>
     */
    private const STOCK_FIGURES_NEVER_SERVED = ['qty_available', 'qty_reserved'];

    /**
     * The anchors that prove the walk reaches a real stock row: `operationId` => members that MUST be reachable from its
     * 200 response. `ListStockLevels`' item schema is published INLINE under its envelope's component, so a walker that
     * stops at a `$ref` or skips `items` misses it (mutation M10b). `ListStockMovements` (C2) reaches its row through a `$ref`.
     *
     * @var array<string, list<string>>
     */
    private const STOCK_FIGURE_ANCHORS = [
        'ListStockLevels' => ['qty_on_hand', 'version'],
        // Stock reads C2 (design R-M1): the movement list's items are a `$ref` to the `StockMovement` component.
        'ListStockMovements' => ['quantity'],
    ];

    /** G-7's closing work, carried verbatim into the failure message (design §4.6). */
    private const G7_CLOSING_WORK = 'Owner ruling Q1 of 2026-10-14 (docs/session13/stock-reads-ruling.md) renewed model A (RESIDUAL_GAPS.md G-7) on the '
        .'premise "stock is visible per bin as on-hand; no available-to-promise or reserved figure is shown anywhere", and that '
        .'renewal ENDS when this goes red. stock_level.qty_reserved is written by nothing, so an available figure equals on-hand '
        .'and presents stock confirmed orders may already have claimed as promisable. The figure the owner chose is model D at '
        .'WAREHOUSE grain (owner ruling R4 of 2026-09-22), on its own read with its own §4.4.3 row; promisable = live, '
        .'non-quarantine stock only (R2, confirmed 2026-10-14). Nobody may relax or drop stock_level_reserved_sane: it is the '
        .'only rule refusing negative stock. Bring it to the owner, or build model D with its rule, in THIS commit. Do not hand-edit '
        .'this pin to green.';

    // The double-credit pin (G-28 / G-32) was DELETED at the stock count's C1 (2026-10-16, `SEC`
    // `docs/session13/stock-adjustment-sec.md` §1): its last entry, `CreateStockAdjustment`, left with path (iii) tested, and
    // no unbuilt operation composes a role through the API (`RestoreRole`, built at G2, revives no grant: it refuses any
    // holder and any pending proposal, and an archived role cannot be granted).
    //
    // The proposal-handling pin (roles slice 3's hand-forward, C1 2026-10-04) was DELETED at G4-C2 (2026-10-23): its last two
    // entries, `CreateBulkRoleAssignment` (G5-C1) and `DeleteUser` (G4-C2), left with their work done, the same day, so the map
    // would hold over nothing (the double-credit pin's precedent above). Every entry's record, kept:
        // `UpdateUser` LEFT 2026-10-23 (G4-C1), its work done: the role lock is its first statement, unconditionally (positional
        // case `PurchaseOrderRowLockTest::theRoleAdministrationLockIsTheFirstStatementOfTheWritingTransaction` 'UpdateUser');
        // a deactivation lapses every pending proposal FOR the user (`subject_removed`) and BY the user (`proposer_removed`),
        // one `role.assignment_lapsed` each, in bulk statements carrying `AND status = 'pending'` (`UserLiveness::lapse()`;
        // `UserUpdateTest::aDeactivationLapsesEveryPendingProposalForAndByThePerson`); `UPDATE (is_active, display_name,
        // sessions_valid_after)` granted with its caller (`Version20261023000100`, G-12 reach recorded); and E-15g's strip
        // removes every `user_role` row, so `LiveGrantReader::holderRowCount` stops counting a switched-off person
        // (`UserUpdateTest::aDeactivationStripsEveryRoleAndRecordsEachOne`).
        // `DeleteUser` LEFT 2026-10-23 (G4-C2), its work done: the role lock first (positional case 'DeleteUser'); every
        // pending proposal for and by the person lapses (`UserLiveness::lapse()`); `UPDATE (deleted_at)` granted with its
        // caller (`Version20261023000300`); the strip removes every `user_role` row, so `LiveGrantReader::holderRowCount` stops
        // counting a deleted person and `DeleteRole` of their former role succeeds (`UserDeleteTest`).
        // `CreateBulkRoleAssignment` LEFT 2026-10-23 (G5-C1), its work done: it never proposes — E-15e routing, E-15b's
        // marker, E-15c and an archived role are judged once, before any member id is read
        // (`BulkRoleAssignmentTest::aNonOwnersBulkOfAnXAdminRoleIsRefusedBeforeAnyMemberIsRead`,
        // `::theRoleIsJudgedOnceBeforeAnyMemberIsRead`); an owner's bulk counts a member with a pending same-pair proposal as
        // not applied (R-21, `::anOwnersBulkSkipsAMemberWithAPendingSamePairProposal`); per member it re-runs GrantRules'
        // phase verdicts (V2-R-6, E-15a, C12, PC-13 over LIVE roles) and writes exactly AssignRole's `INSERT` and one
        // `role.assigned` per (actor, subject, role), proven differentially (`::everyMemberVerdictMatchesTheSingleAssignRole`);
        // the response carries the role's `margin_exposure` (G-28's response-contract trigger fired; clause 3 served, clause 4
        // cannot be on a bulk body). No seat is added that a single AssignRole cannot add (G-32's R-1, SEC).
        // `DeleteRole` LEFT 2026-10-07 (roles slice 4 C3), its work done: E-15h's pending refusal counts every `pending` row on
        // the role, stale ones included (`LiveGrantReader::pendingProposalCount`, a `status = 'pending'` partial index), and names
        // the count — `RoleDeleteTest::aRoleWithOpenRequestsIsRefusedCountingExpiredOnes`. The OPEN SEC question is answered by
        // `roles-s4-sec-data.md` D-7.2 (owner D-6 option (1)): every API-composed `role.delete` seat holds `role.assign`, and a
        // caller whose LOCK-time codes lack it is refused `role.delete_needs_role_assign` before the role is read, one body for
        // every id (`…::aDeleterWithoutRoleAssignIsRefusedAloneTheSameWayForEveryId`; the lock-time read in
        // `PurchaseOrderRowLockTest::aDeleterDemotedWhileWaitingMeetsTheBackstopOnItsLockTimeCodes`); PC-16's sentence written.
        // Q-5 (a) re-checked by running it: `…::aStaleRequestIsClearedByAnOwnerAndTheRoleCanThenBeDeleted`.
        // `UpdateRole` LEFT 2026-10-07 (roles slice 4 C2), its work done: pending proposals are not written to and a
        // confirmation after the edit is refused `role_changed`, and a role that LOSES its X(admin) code leaves its pending
        // proposal for a non-owner to meet at AssignRole's gap B (`proposal_pending`) — both in
        // `RoleUpdateTest::aRoleThatLosesAnAdminExcludedCodeLeavesItsPendingProposalUntouched`; G-10 arm D shipped one commit
        // EARLIER, at C1 (`0bd4a97`, design §7's recommendation: the first writer of `role_permission`), with a fixed
        // cut-off date (C1 deviation 2), and C2's code-set edits write the `role.permissions_changed` rows it folds.

    /** The corrections an issued invoice owes (OI-2: *"nothing issued is edited"*). */
    private const THE_INVOICE_CORRECTIONS = ['ReverseInvoicePayment', 'VoidInvoice'];

    /**
     * ADR-008 Amendment 2.1 widens SoD-3's controlled half to
     * `invoice.issue` / `invoice.pay` **or** `invoice.void` **or**
     * `credit_note.issue`. It is owner-ruled (OI-2, 2026-09-14) and, since the
     * owner's 2026-09-23 ruling (ADR-008 A2.7), lands in two halves. **A2.1a
     * (`invoice.void`) was applied on 2026-09-29 with `VoidInvoice`** (sales step
     * 6, C7), which left the map; **A2.1b (`credit_note.issue`) is unapplied**,
     * and this method stays red-on-arrival for `IssueCreditNote` and
     * `CreateSalesReturn`. *(Until 2026-09-29 this paragraph said the whole of
     * A2.1 was unapplied and ADR-008 §2's SoD-3 row read the pair alone.)*
     *
     * **Mutation proof (run 2026-09-18, Move 217) — and it caught a real defect
     * on the first attempt, which is why it is recorded rather than summarised.**
     * Planting `'POST /purchase-orders' => 'CreatePurchaseOrder'` — a BUILT
     * operation — left this **GREEN**, because the pin used `docs/API.md` §4.2's
     * unprefixed paths while the spec prefixes `/api/v1`. The check was comparing
     * disjoint sets. Fixed then by prefixing the pin and adding a path positive
     * control; re-planting `'POST /api/v1/purchase-orders'` then turned it
     * **RED**. **Superseded 2026-09-23 by the `operationId` keying** (see the
     * map's docblock): the path control is gone, and both mutations were re-run
     * against the new key. **A pin nobody has seen fail is not evidence, and a
     * proof written for a previous keying is not evidence for this one.**
     */
    #[Test]
    public function noOperationOwingAnUnappliedAmendmentHasBeenBuilt(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it, '
            .'so the tripwire below would compare the pin against an empty or differently-spelled set and pass '
            .'on everything. Re-derive the key from the spec before trusting any result from this class.');

        $arrived = array_intersect_key(self::OPERATIONS_OWING_AN_UNAPPLIED_AMENDMENT, $built);

        self::assertSame([], $arrived, $this->pointer($arrived));

        // Planted-map control (sales step 7 C1 emptied the map): the same intersection over a literal map naming a BUILT
        // operation must report it, or the check above holds over nothing.
        self::assertSame(['IssueCreditNote' => 'x'], array_intersect_key(['IssueCreditNote' => 'x', 'NoSuchOperation' => 'y'], $built),
            'A planted owing operation that IS built was not reported: the intersection is blind.');
    }

    /**
     * **V2-C-14(b)'s decision, carried by a mechanism rather than by a sentence.**
     *
     * The carry read: *"`quantity_outstanding` reads 0 on a cancelled order, or a
     * `quantity_cancelled` column is added — one decision, taken by whichever of
     * `ListSalesOrderLines` and `CancelSalesOrder` is built first. Both rows carry
     * the trigger so neither can ship without meeting it."*
     *
     * **`CancelSalesOrder` shipped first (2026-09-19) and took it: `quantity_outstanding`
     * reads 0 on a cancelled order, as a DERIVATION, with no new column.** Ground:
     * OI-2 defines the cancelled remainder as *"derived and never written into
     * `quantity`"*, and a `quantity_cancelled` column would write it.
     *
     * **But taking the decision built nothing, which is exactly the shape this
     * project keeps getting caught by.** Nothing in `src/` computes
     * `quantity_outstanding` for a sales order — no sales line read is built — so
     * the decision had nowhere to live except prose. `PurchaseOrderLineRow:66`
     * computes the purchase analogue as a bare subtraction with no status clause,
     * so the obvious implementation of the sales one is the wrong one, and it would
     * pass every existing test.
     *
     * So the decision is pinned here instead, in the class whose whole charter is
     * *"an obligation that is recorded but not yet applied is owed at the moment the
     * operation it governs is built"*. It reddens when a sales line read appears in
     * the generated spec and prints the decision at the point of use.
     *
     * **Positive control:** the same {@see self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT}
     * assertion the sibling tests use, for the same measured reason — the first
     * version of the A2.1 pin compared disjoint sets and a planted built operation
     * left it green.
     *
     * ---------------------------------------------------------------------------
     * ⚠ 2026-09-21 — THE DECISION HAS BEEN APPLIED, AND THIS PIN IS NOW EMPTY
     * ---------------------------------------------------------------------------
     * `ListSalesOrderLines` shipped with the derivation in
     * `SalesOrderLineRow::COLUMNS` — `CASE WHEN so.status = ? THEN 0::numeric(19,6)
     * ELSE sol.quantity - sol.quantity_fulfilled END`, the status **bound** from
     * `SalesOrder::STATUS_CANCELLED` and no `quantity_cancelled` column — and with
     * the assertion step 2 demands, a cancelled order's lines and a live order's
     * driven **in one test** so neither an always-zero `CASE` nor an empty result set
     * can pass. §15.1's note moved on both rows in the same commit.
     *
     * **So the intersection below is now vacuous, and that is a real cost, not
     * nothing.** `array_intersect_key([], …)` is `[]` for every input — the empty-set
     * trap this very class records having fallen into once. After this commit
     * V2-C-14(b) is carried by **one HTTP test against one operation**, and a second
     * consumer — `GetSalesOrderLine` (undeclared), `CreateFulfilment`'s line
     * projection, the V2-S-1b pick read — could reintroduce the bare subtraction with
     * nothing at the spec level to catch it. The constant's own former docblock said
     * the list read was the only declared consumer *"today"*.
     *
     * **Whether to delete this method and its constant outright, or keep an empty pin,
     * is the OWNER'S call and is NOT taken here.** `BE-LEAD` recommended deletion and
     * `RED` agreed with the recommendation while dissenting from its stated cost of
     * *"none"*; deleting a tripwire is irreversible, so it is reported rather than
     * done. Until it is ruled, the method keeps a job: it fails if the replacement
     * assertion is renamed or removed.
     */
    #[Test]
    public function noOperationOwingTheCancelledRemainderDecisionHasBeenBuilt(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it, so '
            .'the check below would compare the pin against nothing and pass on everything.');

        // The pin is empty since 2026-09-21, so the intersection below can no longer
        // fail. What can is this: the obligation moved to a named assertion, and if
        // that assertion goes, nothing in the suite carries V2-C-14(b) at all.
        [$replacementClass, $replacementMethod] = self::REPLACEMENT_ASSERTION;
        self::assertTrue(method_exists($replacementClass, $replacementMethod), \sprintf(
            "%s::%s no longer exists, and this pin is empty, so NOTHING now carries V2-C-14(b).\n\n"
            ."The decision: `sales_order_line.quantity_outstanding` reads 0 when the parent order's status\n"
            ."is `cancelled` - DERIVED in the read's SQL, with no `quantity_cancelled` column. It is applied\n"
            ."in `SalesOrderLineRow::COLUMNS`. Restore the assertion, or put the obligation back on the pin\n"
            .'above, before removing this.', $replacementClass, $replacementMethod));

        $arrived = array_intersect_key(self::OPERATIONS_OWING_THE_REMAINDER_DECISION, $built);

        self::assertSame([], $arrived, \sprintf(
            "%s has been built, and V2-C-14(b)'s decision has NOT been applied.\n\n"
            ."THE DECISION, taken 2026-09-19 when `CancelSalesOrder` shipped first:\n"
            ."  `sales_order_line.quantity_outstanding` reads **0** when the parent order's status is\n"
            ."  `cancelled`. It is a DERIVATION in the read's SQL. There is NO `quantity_cancelled`\n"
            ."  column and none may be added to satisfy this — `API.md` §8.3's OI-2 block defines the\n"
            ."  cancelled remainder as \"derived and never written into `quantity`\", and a column would\n"
            ."  write it.\n\n"
            ."WHY THIS IS NOT THE PURCHASE ANALOGUE, which is the trap:\n"
            ."  `PurchaseOrderLineRow::COLUMNS` computes `quantity_ordered - quantity_received` with no\n"
            ."  status clause, because a cancelled purchase order's lines are not read for outstanding\n"
            ."  work. Copying that expression to sales ships the defect: a cancelled order's lines would\n"
            ."  keep reporting `quantity - quantity_fulfilled` as work owed, which F-5 step 4 pre-fills\n"
            ."  from and a reader would take as a commitment the tenant still has.\n\n"
            ."DO THIS IN THIS COMMIT, or move this pin deliberately and say why:\n"
            ."  1. Derive `quantity_outstanding` as 0 for a `cancelled` parent, in the read's SQL.\n"
            ."  2. Drive a cancelled order's lines through the read and assert 0 — with a live order in\n"
            ."     the same test as the positive control, or the assertion proves only that the query\n"
            ."     returns nothing.\n"
            ."  3. Clear this entry and §15.1's V2-C-14(b) note on BOTH rows.\n\n"
            ."Note `quantity_fulfilled` is written by nothing today (`RESIDUAL_GAPS.md` G-7), so a\n"
            ."cancelled order's lines currently report their FULL quantity as outstanding — the defect is\n"
            ."at its widest, not its narrowest.\n\n"
            ."Full entry: `docs/API.md` §15.1, rows `CancelSalesOrder` and `ListSalesOrderLines`.",
            implode(', ', array_keys($arrived)),
        ));
    }

    /**
     * **V2-S-1b's gate, carried by a mechanism rather than by prose — which is
     * the whole reason this method exists.**
     *
     * ---------------------------------------------------------------------------
     * ⚖ CONVERTED 2026-09-22 (sales step 5, commit 3) — from a pin into an IMPLICATION
     * ---------------------------------------------------------------------------
     * `GetPickList` shipped one commit ahead of `CreateFulfilment`, so the pin was
     * **not emptied** — an empty pin holds over nothing, the trap this class records —
     * but turned into *"`CreateFulfilment` is never in the spec without `GetPickList`,
     * and `GetPickList` is gated on `fulfilment.view` alone"*. The consequent is
     * asserted **unconditionally** (it is shipped), and its permission is read from
     * the **registry** (`TransactionBoundaryTest::contractOperations()`), because the
     * spec carries none. V2-S-1b **shipped in part** (owner ruling R8): clauses 1, 2, 3,
     * 6 and clause 5's backend half were met, clause 4 was re-carried to `SEC` and clause
     * 5's frontend half to `FE` + `UX` (see the sibling method). All six are met now, and
     * `SEC` discharged it on 2026-12-27; this check keeps clause 3 met.
     *
     * **Mutations run for the conversion (2026-09-22):** see the progress note
     * `docs/session12/output9-sales-6-progress.md`, C3.
     *
     * *(What follows is the pin's history, kept.)*
     *
     * **The carry, recorded 2026-09-16 (V4 batch B8b), owner `BE-LEAD` + `SEC` +
     * `UX`:** the money-free pick read exists as its own resource, with an
     * additions row, gated on `fulfilment.view`, conferring no `sales_order`
     * table under PC-8, on IA's N-3/N-8 route.
     *
     * **⚖ RE-ANCHORED BY OWNER RULING, 2026-09-20.** The gate read *"before the
     * first sales read"* and was **crossed on 2026-09-19 when `GetSalesOrder`
     * shipped** — a sales read, gated on `sales_order.view` — unruled and
     * unrecorded, and it stood crossed for nine days because the only thing
     * holding it was a sentence in five documents. The owner moved the trigger
     * onto `CreateFulfilment`, which is reachable and scheduled.
     *
     * **It is a RESCHEDULE, NOT A DISCHARGE, and nothing here may be read as a
     * reduction.** The obligation is unchanged in scope. `SECURITY_MODEL.md`'s
     * *"until then no operation projects those fields"* stays true, which is why
     * the re-anchor costs nothing in exposure — and is also why this is not the
     * `SEC-O-1` shape, where a gate was keyed to a state that had been ruled
     * impossible. This trigger is reachable, scheduled and now mechanical.
     *
     * **Keyed by `operationId`, not by path (changed 2026-09-20, same day).**
     * The original pin was the path `POST /api/v1/sales-orders/{id}/fulfilments`,
     * which nothing has built and which was therefore a guess; measured against
     * the live spec, this codebase spells action sub-resources singular
     * (`cancellation`, `confirmation`) and document creates plural
     * (`goods-receipts`), so the guess was a coin flip whose losing side is
     * **silent**: a path pin that does not match simply never fires.
     * {@see self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT} for the measurement.
     *
     * **What it did NOT claim, while it was a pin.** It could not detect whether the
     * pick read had been built — no resource for it existed to name. *(False from
     * 2026-09-22: the resource exists and the converted check names it.)*
     * It detects the *trigger* and refuses to let it pass silently. Clearing it
     * is a deliberate edit to {@see self::OPERATIONS_OWING_THE_PICK_READ}, made
     * in the same commit that builds the pick read — the `PINNED_ALLOWLIST`
     * mechanism this suite uses elsewhere, and the same residual the two sibling
     * methods carry.
     *
     * **Mutation proof (re-run 2026-09-20 against the `operationId` keying, not
     * carried over from the path version).** Planting `'CreateGoodsReceipt'` —
     * a BUILT operation — turns this **RED**, naming it and printing the whole
     * message below; removing it returns it to **GREEN**. The planted line was
     * grepped back out of the file before the run, because a green after a
     * mutation that never applied is this project's recorded trap. A pin nobody
     * has seen fail is not evidence — and a mutation proof written for a
     * previous keying is not evidence for this one.
     */
    #[Test]
    public function noOperationOwingThePickReadHasBeenBuilt(): void
    {
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));

        // Keyed by `operationId`, never by path: the path this row will be built
        // at is a guess, and a pin that guesses wrong does not fail -- it stops
        // firing, silently. `operationId` is the §4.2 row name (§12.3).
        $built = [];
        foreach (GeneratedSpec::operations($spec) as $data) {
            $operationId = $data['operation']['operationId'] ?? null;
            if (\is_string($operationId) && '' !== $operationId) {
                $built[$operationId] = true;
            }
        }

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it, '
            .'so the check below would compare the pin against an empty or differently-spelled set and pass '
            .'on everything. Re-derive the key from the spec before trusting any result from this method.');

        // Anti-vacuity: the implication has an antecedent. Emptying the map is the
        // empty-set trap -- every implication over nothing holds.
        self::assertNotSame([], self::OPERATIONS_OWING_THE_PICK_READ,
            'The pick-read implication has no antecedent, so it asserts nothing. It was converted from a pin on '
            .'2026-09-22 precisely so it could never be cleared; restore CreateFulfilment => GetPickList.');

        // The permission is read from the REGISTRY: the spec carries none, and
        // reading §4.2 instead would SKIP wherever docs/ is absent.
        $registry = TransactionBoundaryTest::contractOperations();

        $defects = [];
        foreach (self::OPERATIONS_OWING_THE_PICK_READ as $operation => $pickRead) {
            // The consequent is shipped, so it is asserted whether or not the
            // antecedent is: a pick read that disappears is red today, not only on
            // the day CreateFulfilment ships.
            if (!isset($built[$pickRead])) {
                $defects[] = \sprintf('%s is not in the generated spec%s.', $pickRead,
                    isset($built[$operation]) ? ', and '.$operation.' IS' : '');
                continue;
            }
            // P-0: read through the one parser; "alone" is exactly ALL_OF of the one code (a list adding a second code, or a
            // derived requirement, is mis-gated too).
            $permission = isset($registry[$pickRead]) ? PermissionRequirement::of($registry[$pickRead])->describe() : 'not registered';
            if (PermissionRequirement::fromDeclaration(self::THE_PICK_READS_PERMISSION)->describe() !== $permission) {
                $defects[] = \sprintf('%s is gated on %s, not on %s alone.', $pickRead, $permission, self::THE_PICK_READS_PERMISSION);
            }
        }

        self::assertSame([], $defects, \sprintf(
            "V2-S-1b's pick read is missing or mis-gated:\n  %s\n\n"
            ."THE OBLIGATION (V2-S-1b, owner re-anchor 2026-09-20; shipped IN PART on 2026-09-22 by owner ruling R8,\n"
            ."discharged as a whole on 2026-12-27 by SEC -- these six are what keeps it so):\n"
            ."  1. The money-free PICK READ exists as ITS OWN RESOURCE -- `GetPickList`, not a projection of a\n"
            ."     sales-order read and not a field set toggled by permission. Money-free is held by\n"
            ."     PickListReadTest::thePickReadCarriesNoMoneyColumn (server-derived).\n"
            ."  2. It has its own rows in `docs/API.md` 4.2 / 4.4.3 / 15.1.\n"
            ."  3. It is gated on `fulfilment.view` ALONE -- warehouse_operator holds no `sales_order.view` since\n"
            ."     the owner's cost-exposure ruling of 2026-09-15. THIS is what this method checks.\n"
            ."  4. It confers NO `sales_order` table under PC-8 -- held by AiReadMapTest: `sales_to_ship` reads the\n"
            ."     sales tables under `sales_order.view` only (2026-12-27), not met by anything here.\n"
            ."  5. IA N-3/N-8: it lives on `/sales-orders/[id]/fulfil`. The BACKEND half is this read; the\n"
            ."     FRONTEND half + B1N-12's screen, re-carried to FE + UX by R8, are met in code from the merge e4a75a1\n"
            ."     (S-1a + S-1b) and held by noFrontendShipsWithoutThePickRouteCarry's pin.\n"
            ."  6. PC-9's SECOND DELIBERATE EXCEPTION names its columns -- held by\n"
            ."     PickListReadTest::pc9sSecondExceptionNamesExactlyTheColumnsThisReadProjects.\n\n"
            ."CreateFulfilment may never be in the spec without the pick read, gated as above. Do not clear the map\n"
            ."to get green: it is an implication, and an empty one holds over nothing.\n"
            ."Copies of V2-S-1b: derive them with `grep -rn V2-S-1b docs backend` -- never by a count written here\n"
            ."(this message said FIVE until 2026-09-22; there were ten in five files).\n"
            ."Full entry: `docs/API.md` 15.1, rows `GetPickList` and `CreateFulfilment`; rulings at\n"
            ."`docs/session12/v2s1b-reanchor-ruling.md` and `docs/session12/output9-sales-6-ruling.md` (R7, R8).",
            implode("\n  ", $defects),
        ));
    }

    /**
     * **V2-S-1b clause 5's FRONTEND half and B1N-12's screen, re-carried to `FE` + `UX` by owner ruling R8
     * (2026-09-22), trigger RE-ANCHORED by the owner on 2026-11-03 (`docs/design/fe-merge-r8-ruling.md`).**
     *
     * **History.** Until 2026-11-03 this asserted that no `frontend/` directory existed beside `backend/` (R8's
     * written trigger: "the first `frontend/` commit"). That trigger was crossed on 2026-10-27 on the frontend's
     * own branch, unenforced, because this test runs only in the backend suite. The owner re-anchored it when the
     * frontend branch merged into main. **That discharged nothing; `SEC` discharged V2-S-1b on 2026-12-27.**
     *
     * **The implication now.** Every `page.{tsx,ts,jsx,js}` under `frontend/src/app` is given the URL Next.js
     * serves a static-segment page at ({@see self::frontendPageUrl()}). Antecedent (a): some page's URL is `/sales-orders` or below
     * it. Antecedent (b): `CreateFulfilment` or `GetPickList` is named in frontend source outside
     * `frontend/src/generated/`. Either one requires BOTH a page at exactly `/sales-orders/[<one param>]/fulfil`
     * AND a use of `GetPickList` outside `src/generated/`. Keyed on the URL, never on a guessed file path: the
     * URL is fixed by IA N-8a and by the frontend's own navigation (`/sales-orders`), while the folder that holds
     * it is the frontend's choice — a path guess that loses never fires (`1076ba3`).
     *
     * **What it cannot check, and says so.** R1 (the screen shows on-hand per bin, never an available figure) and
     * B1N-12 (after a CreateFulfilment 201 the screen shows the order's resulting status) are not mechanically
     * checkable; they travel in the failure message. A stub page that names `GetPickList` satisfies the
     * implication, and nothing here stops that — the same residual the sibling pins carry.
     *
     * **The pin (from the merge that brought S-1a and S-1b into main).** The "trigger still false" control that
     * used to close this method was removed in that merge: S-1a (`485cca5`) hand-checked R1 on the read-only pick
     * screen, and S-1b (`6f665cc`) hand-checked B1N-12 when it added Ship. Its place is taken by an exact pin of the
     * trigger lines ({@see self::pickRouteCarryTriggers()}, {@see self::PICK_PIN}), copied from the frontend twin's
     * `PICK_PIN` and its rule, byte for byte. Any commit that adds or removes a trigger line moves the pin in both
     * twins deliberately and re-states R1. The pin's message is {@see self::PICK_PIN_PREAMBLE} then the message
     * below, joined only inside the assertion. The G-47 and G-51 pins were re-checked at this merge and do not move
     * (no S-1 line names their tokens). The ship-form implication the twin runs once a page other than the fulfil
     * page is served at `/sales-orders` or below is {@see self::noSalesOrderPageShipsBeforeTheShipForm()}.
     *
     * **Routes the URL model cannot see, and how each is held (twin RED M-2, 2026-11-03).** A page whose first
     * URL segment is dynamic (`[x]`, `[...x]`, `[[...x]]` at the app root) can serve `/sales-orders` while its URL
     * derives as `/[x]`; a `middleware.*` or `proxy.*` file can rewrite a URL to any page; `rewrites` or `redirects`
     * in `next.config.*` can do the same. None exists today, and {@see self::frontendTree()} refuses all three
     * (the dynamic-segment allow-list is empty), so a person must teach the walk before adding one. A config value
     * imported from another module (`next.config.ts` already imports `./src/lib/bff/loopback`) is invisible to a
     * text search of the config. An intercepting segment (`(..)x`) is kept verbatim (see below).
     * **Blind spot shared with noFrontendCallsCreateUserWhileG89IsOpen:** an intercepting segment ABOVE `sales-orders`
     * (for example `(app)/@modal/(.)sales-orders/[id]/fulfil/page.tsx`) keeps its `(.)` prefix in the URL model, so the
     * page is not seen at `/sales-orders` or below; the route scan does not see it.
     *
     * **Symlinks (twin RED M-1).** The `src/app` walk refuses any symlink. The `src` source walk reads a file
     * symlink's target (`isFile()` follows it) but does NOT descend into a directory symlink
     * (`RecursiveDirectoryIterator` defaults to not following links), so a source behind a linked directory is
     * invisible here. The frontend twin refuses every symlink under `src`, so the two walks cannot disagree while
     * its control holds.
     *
     * **Where it runs.** This is the merge-time backstop: it fires when the frontend reaches main, not when the
     * frontend commits. Its twin runs on every frontend gate: `frontend/test/architecture.test.ts`, block "FE-R2"
     * (landed `f199cee`, merged at `af08775`). Keep this one after the twin exists. A merge into main confirms by
     * hand that the twin still exists and that its suite ran green at the merged head. From S-1a the twin's FE-R2
     * pick-pin block holds its `PICK_ROUTE_MESSAGE` equal to `$message` below byte for byte on every frontend gate,
     * reading this file; the rule, its controls and the preamble are compared by commit review (the preamble is
     * copied by hand).
     *
     * **The operator's way in (BK-21, 2026-11-05; owner D-5 of 2026-11-03, N-2).** When the check is due it also
     * demands (i) that the generated spec carries {@see self::QUEUE_OPERATION_ID}, keyed on the `operationId` and never
     * on a path (`1076ba3`), and (ii) a page served at exactly {@see self::QUEUE_PAGE_URL} whose own page file names
     * that operation. The URL is binding unless UX writes another before the BK-21 commit (final review M-3); **if UX
     * changes it later, one frontend commit plus its merge moves all of these together:** the constant here, the
     * `IA.md` §5.6 `/pick-queue` rows (or adds the API-19a mapping row), the twin's constant and the planted rows. Both
     * consequents were vacuous on the real tree until the screen's commit (S-1a, merged `e4a75a1`), which was correct:
     * the queue and the screen came due together. **Honest limit:** a stub page that merely names the operation satisfies (ii), the same residual
     * the `GetPickList` consequent carries; the screen commit's hand check covers it.
     *
     * **Planted controls, same test:** the predicate is a pure function of a path list, a source map and the spec's
     * operation set, run here on synthetic trees that must trip and must pass — including a component preview at
     * `(dev)/component-preview/sales-orders/[id]/fulfil` (URL `/component-preview/…`, which must NOT satisfy it).
     * The last six trees each isolate ONE rule (empty or generated-only sources, so antecedent (b) cannot carry the
     * verdict; twin RED H-1): `page.jsx`, `page.js`, "or below", the consequent's `generated/` exclusion, and the
     * `_` rule above and below `sales-orders`. Same names and verdicts as the twin's planted table.
     * **Real-tree controls:** {@see self::frontendTree()}'s, shared with
     * {@see self::noFrontendShowsAStockRowUnmarked()};
     * plus, per method, that `src/generated/` really holds the token the exclusion boundary removes.
     */
    #[Test]
    public function noFrontendShipsWithoutThePickRouteCarry(): void
    {
        // Planted controls first: the predicate must be able to fail and to pass, whatever the real tree holds.
        $uses = ['lib/api/pick.ts' => "viewerMay('GetPickList')"];
        // BK-21: every tree states its spec set; a due tree that passes also carries the queue page, its source keyed
        // `app/<page>` as `frontendTree()` keys it.
        $withQueue = [self::QUEUE_OPERATION_ID, 'GetPickList', 'CreateFulfilment'];
        $withoutQueue = ['GetPickList', 'CreateFulfilment'];
        $queuePage = '(app)/pick-queue/page.tsx';
        $queueUses = $uses + ['app/'.$queuePage => "viewerMay('".self::QUEUE_OPERATION_ID."')"];
        $due = ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'];
        $planted = [
            'a sales-orders list alone' => [['(app)/sales-orders/page.tsx'], $uses, false],
            'the list and the fulfil page' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx', $queuePage], $queueUses, true],
            'the fulfil page under a nested group' => [['(app)/sales-orders/[id]/(actions)/fulfil/page.tsx', $queuePage], $queueUses, true],
            'the fulfil page under a parallel slot' => [['(app)/sales-orders/[id]/@panel/fulfil/page.tsx', $queuePage], $queueUses, true],
            'a component preview of the fulfil page' => [['(dev)/component-preview/sales-orders/[id]/fulfil/page.tsx', '(app)/sales-orders/page.tsx'], $uses, false],
            'a catch-all under sales-orders' => [['(app)/sales-orders/[...rest]/page.tsx'], $uses, false],
            'an optional catch-all as the param' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[[...id]]/fulfil/page.tsx'], $uses, false],
            'a route handler, not a page' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/route.ts'], $uses, false],
            'a layout, not a page' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/layout.tsx'], $uses, false],
            'a fulfil page in a private folder' => [['_wip/sales-orders/[id]/fulfil/page.tsx', '(app)/sales-orders/page.tsx'], $uses, false],
            'an intercepting segment' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/(.)fulfil/page.tsx'], $uses, false],
            'a fulfil page one level too deep' => [['(app)/sales-orders/x/[id]/fulfil/page.tsx'], $uses, false],
            'the fulfil page without GetPickList' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'], [], false],
            'GetPickList only in generated code' => [['(app)/admin/page.tsx'], ['generated/api-surface.server.ts' => 'GetPickList'], true],
            'CreateFulfilment used with no fulfil page' => [['(app)/admin/page.tsx'], ['components/Ship.tsx' => 'CreateFulfilment'], false],
            'a frontend with no sales screens' => [['(app)/admin/users/page.tsx', '(auth)/login/page.tsx'], [], true],
            // Each tree below isolates ONE rule (empty or generated-only sources, so antecedent (b) cannot carry it;
            // twin RED H-1). Mirrored from the twin's planted table, same names and verdicts.
            'a page.jsx counts as a page' => [['(app)/sales-orders/page.jsx'], [], false],
            'a page.js counts as a page' => [['(app)/sales-orders/page.js'], [], false],
            'a page below /sales-orders makes the screen due' => [['(app)/sales-orders/[id]/page.tsx'], [], false],
            'GetPickList named only in generated code does not satisfy the screen' => [['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'], ['generated/api-surface.server.ts' => 'GetPickList'], false],
            'a sales-orders page in a private folder is not routable' => [['(app)/_wip/sales-orders/page.tsx'], [], true],
            'a private folder below sales-orders is not routable' => [['(app)/sales-orders/_wip/page.tsx'], [], true],
            // BK-21's two consequents (design R4; final review M-3). Each row below is due unless it says otherwise.
            'the queue page names the queue operation' => [[...$due, $queuePage], $queueUses, true, $withQueue],
            'the queue operation named only on the fulfilments page' => [[...$due, '(app)/fulfilments/page.tsx'], $uses + ['app/(app)/fulfilments/page.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue page at the wrong URL' => [[...$due, '(app)/admin/pick-queue/page.tsx'], $uses + ['app/(app)/admin/pick-queue/page.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue page source keyed without app/' => [[...$due, $queuePage], $uses + [$queuePage => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the spec without the queue operation' => [[...$due, $queuePage], $queueUses, false, $withoutQueue],
            'no queue page' => [$due, $uses, false, $withQueue],
            'the queue operation only in generated code' => [[...$due, $queuePage], $uses + ['generated/api-surface.server.ts' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue operation only in a component' => [[...$due, $queuePage], $uses + ['components/PickQueue.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue page in a private folder' => [[...$due, '(app)/_wip/pick-queue/page.tsx'], $uses + ['app/(app)/_wip/pick-queue/page.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue page in a component preview' => [[...$due, '(dev)/component-preview/pick-queue/page.tsx'], $uses + ['app/(dev)/component-preview/pick-queue/page.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue page under a route group' => [[...$due, '(app)/(ops)/pick-queue/page.tsx'], $uses + ['app/(app)/(ops)/pick-queue/page.tsx' => self::QUEUE_OPERATION_ID], true, $withQueue],
            'not due, no queue page, spec without the queue operation' => [['(app)/admin/users/page.tsx'], [], true, $withoutQueue],
            // Mirrored from the twin (frontend RED pickqueue-twin-red.md L-1...L-4, same names and verdicts): "exactly
            // /pick-queue" refuses a page below it or at another case; the queue operation is matched as a whole word in
            // the page and as an exact operationId in the spec.
            'the queue page one level too deep' => [[...$due, '(app)/pick-queue/x/page.tsx'], $uses + ['app/(app)/pick-queue/x/page.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the queue page names only a longer identifier' => [[...$due, $queuePage], $uses + ['app/'.$queuePage => self::QUEUE_OPERATION_ID.'Summary'], false, $withQueue],
            'the queue page at another case' => [[...$due, '(app)/Pick-Queue/page.tsx'], $uses + ['app/(app)/Pick-Queue/page.tsx' => self::QUEUE_OPERATION_ID], false, $withQueue],
            'the spec holds only a longer operationId' => [[...$due, $queuePage], $queueUses, false, [self::QUEUE_OPERATION_ID.'V2', 'GetPickList', 'CreateFulfilment']],
        ];
        foreach ($planted as $name => $row) {
            [$pages, $sources, $passes] = $row;
            $defects = self::pickRouteCarryDefects($pages, $sources, $row[3] ?? $withQueue);
            self::assertSame($passes, [] === $defects, \sprintf(
                'Planted control "%s" should %s, but the predicate reported: %s. The URL model or the token search is '
                .'broken, so its verdict on the real tree below means nothing.',
                $name, $passes ? 'pass' : 'trip', [] === $defects ? 'no defect' : implode(' | ', $defects)));
        }
        // Planted control for the shared dynamic-first-segment refusal (twin RED M-2): caught unless allowed; a
        // deeper one, a private folder and a route handler are not.
        $dynamic = ['(app)/[module]/page.tsx', '[...slug]/page.tsx', '(app)/[[...all]]/page.tsx', '(app)/admin/roles/[id]/page.tsx',
            '(app)/page.tsx', '_x/[y]/page.tsx', 'bff/[...p]/route.ts'];
        self::assertSame(['(app)/[module]/page.tsx', '[...slug]/page.tsx', '(app)/[[...all]]/page.tsx'], self::dynamicRootPages($dynamic, []),
            'Planted control: the dynamic-first-segment refusal does not catch exactly the three root dynamic pages.');
        self::assertSame(['(app)/[module]/page.tsx', '(app)/[[...all]]/page.tsx'], self::dynamicRootPages($dynamic, ['[...slug]/page.tsx']),
            'Planted control: the dynamic-first-segment allow-list does not let an allowed page through.');
        // Planted pin controls (the twin's order plant, byte for byte, plus two of this file's own): pages in byte order,
        // then sources in byte order and token order (`generated/` skipped), then client ops in token order; the pages
        // passed reversed (P-ORDER, so a dropped page sort cannot survive); and a whole-word token.
        self::assertSame([
            'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
            'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
            'src/a.ts names GetPickList outside src/generated/',
            'src/z.ts names CreateFulfilment outside src/generated/',
            'src/z.ts names GetPickList outside src/generated/',
            self::CLIENT_OPS_FILE.' wires CreateFulfilment for the browser',
            self::CLIENT_OPS_FILE.' wires GetPickList for the browser',
        ], self::pickRouteCarryTriggers(['(app)/sales-orders/[id]/fulfil/page.tsx', '(app)/sales-orders/page.tsx'],
            ['z.ts' => 'GetPickList CreateFulfilment', 'a.ts' => 'GetPickList', 'generated/x.ts' => 'GetPickList'], ['GetPickList', 'CreateFulfilment']),
            'Planted control: the pin lines are not in the twin\'s order (pages, sources, client ops; byte order; token order).');
        self::assertSame([
            'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
            'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
        ], self::pickRouteCarryTriggers(['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'], [], []),
            'Planted control (P-ORDER): pages given in reverse byte order come out unsorted, so the pin depends on the walk order.');
        self::assertSame([], self::pickRouteCarryTriggers([], ['lib/x.ts' => 'GetPickListRow CreateFulfilmentInput'], []),
            'Planted control: a longer identifier counts as a trigger token, so the pin lines are not the twin\'s (whole word).');

        ['pages' => $pages, 'sources' => $sources] = self::frontendTree();
        // BK-21 real-tree control (design R4, L-5): the source map keys a page file as `app/<page>`, so consequent (ii)'s
        // lookup has a real subject. Read the real key first.
        self::assertContains('(app)/page.tsx', $pages, 'Real-tree control: the known page (app)/page.tsx is gone; pick another.');
        self::assertArrayHasKey('app/(app)/page.tsx', $sources,
            'Real-tree control: frontendTree() no longer keys page sources as app/<page>, so consequent (ii) reads nothing.');
        $specOperationIds = array_keys($this->builtOperationIds());
        $generatedNamesIt = array_filter($sources, static fn (string $text, string $path): bool => str_starts_with($path, 'generated/')
            && 1 === preg_match(self::PICK_OPERATION_TOKEN, $text), \ARRAY_FILTER_USE_BOTH);
        self::assertNotSame([], $generatedNamesIt,
            'Positive control: frontend/src/generated/ no longer names GetPickList or CreateFulfilment, so excluding it proves '
            .'nothing about where the boundary is. Re-derive the token or the folder.');

        $message = "V2-S-1b clause 5's FRONTEND half is met in code from S-1a and S-1b, brought into main by the merge of c4d5ab4\n"
            ."(owner ruling R8, 2026-09-22; trigger re-anchored by the owner on 2026-11-03, docs/design/fe-merge-r8-ruling.md:\n"
            ."a page at /sales-orders or below, or frontend source outside src/generated/ naming CreateFulfilment or\n"
            ."GetPickList; owner FE + UX). This check keeps it met: the trigger lines are pinned in both twins.\n\n"
            ."  - The pick screen lives on `/sales-orders/[id]/fulfil` -- the action on the parent order (IA N-3/N-8,\n"
            ."    N-8a), not a standalone `/new` route -- and consumes `GET /api/v1/sales-orders/{id}/pick-list`.\n"
            ."  - B1N-12 (UX): after a CreateFulfilment 201 the screen re-reads the pick list and says \"The order is now\n"
            ."    partly shipped / fully shipped / cancelled\"; if the re-read fails it keeps the shipment's success\n"
            ."    message and says the status could not be loaded (docs/ux/FLOWS.md F-5 step 6).\n"
            ."  - The pick read shows on-hand per candidate bin, never an available figure (owner ruling R1).\n"
            ."  - The operator's way in (BK-21; D-5, N-7): a page at exactly /pick-queue (its own Sales nav item, gated\n"
            ."    fulfilment.create) lists ListPickQueueEntries; a row opens the fulfil page only for a viewer who passes\n"
            ."    FULFIL_GATES (GetPickList and GetItem); the fulfil page gates on FULFIL_GATES; its back link goes first to\n"
            ."    where the person came from (the queue, the order, the fulfilments list or the shipment) if that page is\n"
            ."    built and they may still open it, else three-way -- ORDER_GATES (GetSalesOrder and GetItem) with the order\n"
            ."    page built -> the order, else the queue operation -> the queue, else /fulfilments if permitted, else none\n"
            ."    (D-5 as refined 2026-11-06, docs/session13/bk21-roles/f2-f7-recommendation.md; sales-plan.md M-2).\n"
            ."  - The order page /sales-orders/[id] (from S-2) is another way in, for a viewer who passes ORDER_GATES: it\n"
            ."    links to the fulfil page as Ship (FULFIL_GATES and CreateFulfilment) or Pick list (FULFIL_GATES alone),\n"
            ."    only while the order is confirmed or partly shipped, computed on the server (sales-plan.md M-2, M-6).\n"
            ."  - The shipment page /fulfilments/[id] (from F-1a) is a third way in, for a viewer who passes FULFIL_GATES but\n"
            ."    not ORDER_GATES: it links to the fulfil page as Pick list, computed on the server, and a plain click leaves\n"
            ."    the shipment as the back link's origin (b4-architecture.md R15-5).\n"
            ."The screen was built in two commits (S-1a read-only, R1 hand-checked; S-1b Ship, B1N-12 checked on a stubbed\n"
            ."render and, for partly and fully shipped, live at the merge window). Any later commit that adds or removes a\n"
            ."trigger line moves the pin in both twins deliberately. V2-S-1b was discharged on 2026-12-27 (SEC); this\n"
            ."check keeps clause 5 met.";

        $defects = self::pickRouteCarryDefects($pages, $sources, $specOperationIds);
        self::assertSame([], $defects, "  ".implode("\n  ", $defects)."\n\n".$message);

        // The pin (replaces the "trigger still false" control, removed at the merge after S-1a's R1 and S-1b's B1N-12
        // hand checks): the real tree's trigger lines equal the twin's PICK_PIN exactly.
        $opsFile = \dirname(__DIR__, 3).'/frontend/'.self::CLIENT_OPS_FILE;
        self::assertFileExists($opsFile, 'Positive control: the client wiring list moved, so the pin\'s client-ops lines read nothing.');
        $clientOps = json_decode((string) file_get_contents($opsFile), true);
        self::assertIsArray($clientOps, 'Positive control: the client wiring list is not a JSON list, so the pin\'s client-ops lines read nothing.');
        self::assertContains('ListUsers', $clientOps, 'Positive control: the client wiring list no longer holds ListUsers, so it is not the list the pin means.');
        $pinMessage = self::PICK_PIN_PREAMBLE."\n\n".$message;
        self::assertStringStartsWith(self::PICK_PIN_PREAMBLE."\n\n", $pinMessage, 'The pin message lost its preamble.');
        self::assertSame(self::PICK_PIN, self::pickRouteCarryTriggers($pages, $sources, $clientOps), $pinMessage);
    }

    /** BK-21: the queue's `operationId` (consequent (i)) and the token its page names (consequent (ii)). */
    private const QUEUE_OPERATION_ID = 'ListPickQueueEntries';

    /** BK-21: the queue page's one exact URL (final review M-3: binding unless UX writes another before the commit). */
    private const QUEUE_PAGE_URL = '/pick-queue';

    /** The identifiers that make the pick screen due (antecedent (b)); `GetPickList` alone is the consequent's use. */
    private const PICK_OPERATION_TOKEN = '/\b(?:CreateFulfilment|GetPickList)\b/';

    /** Exactly one single-segment dynamic parameter, then `fulfil`: no catch-all, no optional catch-all. */
    private const PICK_ROUTE_URL = '~^/sales-orders/\[[A-Za-z][A-Za-z0-9]*\]/fulfil$~D';

    /**
     * The URL Next.js serves a file at, or null when the file is not a page or is not routable.
     *
     * `$path` is relative to `frontend/src/app`. Only `page.{tsx,ts,jsx,js}` is a page (`route.ts`, `layout.tsx`,
     * `default.tsx` are not). A segment starting with `_` is a private folder, so nothing beneath it is routable.
     * A route group `(name)` and a parallel slot `@name` add nothing to the URL, at any depth. An intercepting
     * segment (`(.)x`, `(..)x`, `(...)x`) is kept verbatim: it is not a URL a person navigates to, so it can make
     * the screen due but can never satisfy it — fail-closed.
     */
    private static function frontendPageUrl(string $path): ?string
    {
        $segments = explode('/', str_replace('\\', '/', $path));
        if (!\in_array(array_pop($segments), ['page.tsx', 'page.ts', 'page.jsx', 'page.js'], true)) {
            return null;
        }
        $url = [];
        foreach ($segments as $segment) {
            if (str_starts_with($segment, '_')) {
                return null;
            }
            if (1 === preg_match('/^\((?!\.)[^()]+\)$/D', $segment) || str_starts_with($segment, '@')) {
                continue;
            }
            $url[] = $segment;
        }

        return '/'.implode('/', $url);
    }

    /**
     * @param list<string>          $pages   files relative to `frontend/src/app`
     * @param array<string, string> $sources contents of files, keyed by path relative to `frontend/src`
     */
    private static function pickRouteCarryIsDue(array $pages, array $sources): bool
    {
        foreach ($pages as $page) {
            $url = self::frontendPageUrl($page);
            if (null !== $url && ('/sales-orders' === $url || str_starts_with($url, '/sales-orders/'))) {
                return true;
            }
        }
        foreach ($sources as $path => $text) {
            if (!str_starts_with($path, 'generated/') && 1 === preg_match(self::PICK_OPERATION_TOKEN, $text)) {
                return true;
            }
        }

        return false;
    }

    /**
     * @param list<string>          $pages            files relative to `frontend/src/app`
     * @param array<string, string> $sources          contents of files, keyed by path relative to `frontend/src`
     * @param list<string>          $specOperationIds the generated spec's `operationId`s
     *
     * @return list<string>
     */
    private static function pickRouteCarryDefects(array $pages, array $sources, array $specOperationIds): array
    {
        if (!self::pickRouteCarryIsDue($pages, $sources)) {
            return [];
        }
        $defects = [];
        $routed = array_filter($pages, static fn (string $page): bool => 1 === preg_match(self::PICK_ROUTE_URL, (string) self::frontendPageUrl($page)));
        if ([] === $routed) {
            $defects[] = 'the frontend has a /sales-orders page or names a pick operation, but no page is served at exactly '
                .'/sales-orders/[param]/fulfil';
        }
        $used = array_filter($sources, static fn (string $text, string $path): bool => !str_starts_with($path, 'generated/')
            && 1 === preg_match('/\bGetPickList\b/', $text), \ARRAY_FILTER_USE_BOTH);
        if ([] === $used) {
            $defects[] = 'no frontend source outside src/generated/ uses GetPickList (the read the pick screen consumes)';
        }
        // BK-21 consequent (i): the operator's way in exists in the spec.
        if (!\in_array(self::QUEUE_OPERATION_ID, $specOperationIds, true)) {
            $defects[] = 'the generated spec does not contain '.self::QUEUE_OPERATION_ID;
        }
        // BK-21 consequent (ii): a page at exactly the queue URL whose own page file names the operation.
        $queued = array_filter($pages, static fn (string $page): bool => self::QUEUE_PAGE_URL === self::frontendPageUrl($page)
            && 1 === preg_match('/\b'.self::QUEUE_OPERATION_ID.'\b/', $sources['app/'.$page] ?? ''));
        if ([] === $queued) {
            $defects[] = 'no page served at exactly '.self::QUEUE_PAGE_URL.' names '.self::QUEUE_OPERATION_ID;
        }

        return $defects;
    }

    /**
     * The pin's preamble, copied by hand from the frontend twin's `PICK_PIN_PREAMBLE` (no parity test holds it; commit
     * review does). It names the S-1a commit by its subject, as the twin's does.
     */
    private const PICK_PIN_PREAMBLE = 'From S-1a (the commit "Show the orders waiting to be picked, and a read-only pick list for each", R1 hand-checked) the pick screen is built; S-1b added Ship, where B1N-12 was hand-checked.';

    /** The two tokens of the trigger lines, in this order (the twin's `PICK_TRIGGER_TOKENS`). */
    private const PICK_TRIGGER_TOKENS = ['CreateFulfilment', 'GetPickList'];

    /**
     * The pin: the real tree's trigger lines, equal to the frontend twin's `PICK_PIN` byte for byte. Set at the merge
     * that brought S-1a (`485cca5`) and S-1b (`6f665cc`) into main; a commit that adds or removes a line moves both.
     * Moved at S-2 by exactly its four lines: the pages at `/sales-orders/[id]` and `/sales-orders`, the order page's
     * server gate naming `CreateFulfilment` (Ship or Pick list), and `copy/sales.ts`, whose docblock for those keys
     * names it.
     * Moved at S-3 by exactly its one line: the page at `/sales-orders/new` (the create page names neither token).
     *
     * @var list<string>
     */
    private const PICK_PIN = [
        'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
        'the frontend serves a page at /sales-orders/[id] (src/app/(app)/sales-orders/[id]/page.tsx)',
        'the frontend serves a page at /sales-orders/new (src/app/(app)/sales-orders/new/page.tsx)',
        'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
        'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx names CreateFulfilment outside src/generated/',
        'src/app/(app)/sales-orders/[id]/fulfil/FulfilStates.tsx names GetPickList outside src/generated/',
        'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names CreateFulfilment outside src/generated/',
        'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names GetPickList outside src/generated/',
        'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names CreateFulfilment outside src/generated/',
        'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names GetPickList outside src/generated/',
        'src/app/(app)/sales-orders/[id]/page.tsx names CreateFulfilment outside src/generated/',
        'src/components/sales/FulfilForm.tsx names CreateFulfilment outside src/generated/',
        'src/copy/sales.ts names CreateFulfilment outside src/generated/',
        'src/lib/api/sales.ts names CreateFulfilment outside src/generated/',
        'src/lib/api/sales.ts names GetPickList outside src/generated/',
        'src/lib/sales/load.ts names GetPickList outside src/generated/',
        'src/lib/sales/results.ts names GetPickList outside src/generated/',
        'src/lib/sales/wired.ts names CreateFulfilment outside src/generated/',
        'src/lib/sales/wired.ts names GetPickList outside src/generated/',
        'scripts/api-surface.client-ops.json wires CreateFulfilment for the browser',
        'scripts/api-surface.client-ops.json wires GetPickList for the browser',
    ];

    /**
     * One line per reason the pick screen's trigger holds, in the twin's order (`pickRouteTriggers`): pages served at
     * `/sales-orders` or below (byte order), then sources outside `src/generated/` (byte order, token order; whole
     * word, comments included), then the client wiring list (token order). Each line is the twin's, byte for byte.
     *
     * @param list<string>          $pages     files relative to `frontend/src/app`
     * @param array<string, string> $sources   contents keyed by path relative to `frontend/src`
     * @param list<mixed>           $clientOps operationIds in the client wiring list
     *
     * @return list<string>
     */
    private static function pickRouteCarryTriggers(array $pages, array $sources, array $clientOps): array
    {
        $lines = [];
        $salesPages = array_values(array_filter($pages, static function (string $page): bool {
            $url = self::frontendPageUrl($page);

            return null !== $url && ('/sales-orders' === $url || str_starts_with($url, '/sales-orders/'));
        }));
        sort($salesPages, \SORT_STRING);
        foreach ($salesPages as $page) {
            $lines[] = \sprintf('the frontend serves a page at %s (src/app/%s)', self::frontendPageUrl($page), $page);
        }
        ksort($sources, \SORT_STRING);
        foreach ($sources as $path => $text) {
            if (str_starts_with((string) $path, 'generated/')) {
                continue;
            }
            foreach (self::PICK_TRIGGER_TOKENS as $token) {
                if (1 === preg_match('/\b'.$token.'\b/', $text)) {
                    $lines[] = \sprintf('src/%s names %s outside src/generated/', $path, $token);
                }
            }
        }
        foreach (self::PICK_TRIGGER_TOKENS as $token) {
            if (\in_array($token, $clientOps, true)) {
                $lines[] = self::CLIENT_OPS_FILE.' wires '.$token.' for the browser';
            }
        }

        return $lines;
    }

    /**
     * **The ship-form implication (the twin's FE-R2 M-4, ported at the merge that brought S-1b into main).** Once a page
     * other than the fulfil page is served at `/sales-orders` or below (a trigger line names a page whose URL is not
     * exactly `/sales-orders/[param]/fulfil`), the Ship form must already exist: (a) `src/components/sales/FulfilForm.tsx`
     * names `CreateFulfilment`; (b) the client wiring list wires `CreateFulfilment`; (c-held) `src/lib/sales/wired.ts`
     * sends `CreateFulfilment` under a held key; (c-reach) some file under the fulfil folder reaches `wired.ts`. The
     * defect strings are the twin's, byte for byte. From S-2 the premise is true on the real tree (S-2 serves
     * `/sales-orders` and `/sales-orders/[id]`), and the check holds because S-1b's files meet every clause; a real-tree
     * assertion that the premise is true keeps that verdict from falling back to vacuous.
     *
     * **(c-held) is a text approximation of the twin's AST check (`heldKeyViolations`), fail-closed.** Comments are
     * stripped (block, then line); an import must bind the unaliased name `heldKey` from a specifier that resolves to
     * `lib/bff/heldKey.ts`; every `.call('CreateFulfilment', …)` must pass `idempotencyKey: <name>.key()`, and there must
     * be at least one such call; each name must be bound by `const|let|var <name> = heldKey(`.
     *
     * **Stated differences from the twin.** (c-held) is text, not AST. It refuses an aliased import the twin accepts. It
     * does not check that the holder is declared outside the sending function. It does not see a call through
     * `caller.operation(…)`. Comment stripping also cuts a string literal holding `//` or `/*` (none in the real
     * `wired.ts`). `[^;]*?` between the call and its key assumes the call holds no semicolon. The domain is
     * {@see self::frontendTree()} (every file under `src/app`), so a `page.js`/`page.jsx` the twin's `walk('src')` does
     * not see can make the premise true here only (fail-closed). Like the twin, it proves the held call exists and is
     * reached from the fulfil folder, not that the form's button invokes it.
     *
     * **Planted controls, same test.** The base tree is the real tree minus `components/sales/FulfilForm.tsx`,
     * `lib/sales/wired.ts` and everything under the sales-orders route folder (S-2's pages, and the fulfil folder
     * inside it), with the client wiring list minus `CreateFulfilment` (the twin's S-1a re-basing). Rows 1–6 are the
     * twin's (same sources, same verdicts); rows 7–15 isolate the rules the
     * text approximation adds. Planting a page adds it to the page list and to the source map as `app/<page>`.
     */
    #[Test]
    public function noSalesOrderPageShipsBeforeTheShipForm(): void
    {
        ['pages' => $realPages, 'sources' => $realSources] = self::frontendTree();
        $opsFile = \dirname(__DIR__, 3).'/frontend/'.self::CLIENT_OPS_FILE;
        self::assertFileExists($opsFile, 'Positive control: the client wiring list moved, so clause (b) reads nothing.');
        $realOps = json_decode((string) file_get_contents($opsFile), true);
        self::assertIsArray($realOps, 'Positive control: the client wiring list is not a JSON list, so clause (b) reads nothing.');
        self::assertContains('ListUsers', $realOps, 'Positive control: the client wiring list no longer holds ListUsers, so it is not the list clause (b) means.');
        self::assertNotSame('', $realSources[self::PICK_HELD_KEY_FILE] ?? '',
            'Positive control: src/lib/bff/heldKey.ts is gone or empty, so (c-held)\'s import rule resolves to nothing.');

        $salesOrdersDir = 'app/(app)/sales-orders/';
        $basePages = array_values(array_filter($realPages, static fn (string $page): bool => !str_starts_with('app/'.$page, $salesOrdersDir)));
        $baseSources = array_filter($realSources, static fn (string $path): bool => !str_starts_with($path, $salesOrdersDir)
            && !\in_array($path, [self::PICK_FORM_FILE, self::PICK_WIRED_FILE], true), \ARRAY_FILTER_USE_KEY);
        self::assertNotSame(\count($realPages), \count($basePages), 'Planted base: no page was removed from the sales-orders folder; the re-basing reads nothing.');
        $ops = array_values(array_filter($realOps, static fn (mixed $op): bool => 'CreateFulfilment' !== $op));
        $withOps = [...$ops, 'CreateFulfilment'];

        $none = 'export default function P() { return null; }';
        $orderPage = [self::PICK_ORDER_PAGE => $none];
        $fulfilPage = [self::PICK_FULFIL_FOLDER.'/page.tsx' => "import { ship } from '@/lib/sales/wired';\nexport default function P() { return ship; }"];
        $fulfilAlone = [self::PICK_FULFIL_FOLDER.'/page.tsx' => $none];
        $form = [self::PICK_FORM_FILE => "// the Ship form; its action calls CreateFulfilment through lib/sales/wired.ts\nexport function FulfilForm() { return null; }"];
        $import = "import { heldKey } from '@/lib/bff/heldKey';\n";
        $call = "export const ship = (caller: any) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: held.key() });";
        $heldCall = $import."const held = heldKey();\n".$call;
        $wired = static fn (string $text): array => [self::PICK_WIRED_FILE => $text];
        $tree = static function (array $planted, array $sources) use ($basePages, $baseSources): array {
            $pages = $basePages;
            foreach ($planted as $page => $text) {
                $pages[] = $page;
                $sources['app/'.$page] = $text;
            }

            return [$pages, $sources + $baseSources];
        };
        $a = '(a) src/components/sales/FulfilForm.tsx is absent or does not name CreateFulfilment';
        $b = '(b) the client-ops list does not wire CreateFulfilment';
        $held = '(c) src/lib/sales/wired.ts has no held-key CreateFulfilment call';
        $reach = '(c) no file under src/app/'.self::PICK_FULFIL_FOLDER.'/ reaches src/lib/sales/wired.ts';
        $row2 = static fn (array $form, array $wiredFile) => [$orderPage + $fulfilPage, $form + $wiredFile];
        $planted = [
            '1: a /sales-orders page; CreateFulfilment named only in sales-orders/[id]/page.tsx' => [[self::PICK_ORDER_PAGE => "// CreateFulfilment\n".$none] + $fulfilPage, $wired('export const ship = null;'), $ops, [$a, $b, $held]],
            '2: row 1\'s tree with all three clauses met' => [...$row2($form, $wired($heldCall)), $withOps, []],
            '3: the fulfil page alone (S-1a)' => [$fulfilAlone, [], $ops, []],
            '4: (a) and (b) met; wired.ts names CreateFulfilment only in a comment' => [...$row2($form, $wired("// CreateFulfilment\nexport const ship = null;")), $withOps, [$held]],
            '5: (a) and (c) met; client-ops lacks CreateFulfilment' => [...$row2($form, $wired($heldCall)), $ops, [$b]],
            '6: (a), (b) and the held call met; no file under the fulfil folder reaches wired.ts' => [$orderPage + $fulfilAlone, $form + $wired($heldCall), $withOps, [$reach]],
            '7: row 2 without FulfilForm.tsx' => [...$row2([], $wired($heldCall)), $withOps, [$a]],
            '8: an aliased import, and the holder bound by the alias' => [...$row2($form, $wired("import { heldKey as hk } from '@/lib/bff/heldKey';\nconst held = hk();\n".$call)), $withOps, [$held]],
            '8b: an aliased import, and the holder bound by the bare name' => [...$row2($form, $wired("import { heldKey as hk } from '@/lib/bff/heldKey';\nconst held = heldKey();\n".$call)), $withOps, [$held]],
            '9: the call passes a fresh key' => [...$row2($form, $wired($import."const held = heldKey();\nexport const ship = (caller: any) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: newKey() });")), $withOps, [$held]],
            '10: the form names only a longer identifier' => [...$row2([self::PICK_FORM_FILE => 'export function FulfilForm() { return "CreateFulfilmentX"; }'], $wired($heldCall)), $withOps, [$a]],
            '11: the holder is not bound by heldKey()' => [...$row2($form, $wired($import."const held = makeKey();\n".$call)), $withOps, [$held]],
            '12: heldKey imported from another module' => [...$row2($form, $wired("import { heldKey } from '@/lib/other';\nconst held = heldKey();\n".$call)), $withOps, [$held]],
            '13: a commented-out held call beside a live call with a fresh key' => [...$row2($form, $wired($import."const held = heldKey();\n// ".$call."\nexport const send = (caller: any) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: newKey() });")), $withOps, [$held]],
            '13b: the only call is in a line comment' => [...$row2($form, $wired($import."const held = heldKey();\n// export const send = (caller: any) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: held.key() })\nexport const ship = null;")), $withOps, [$held]],
            '13c: the only call is in a block comment' => [...$row2($form, $wired($import."const held = heldKey();\n/* export const send = (caller: any) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: held.key() }) */\nexport const ship = null;")), $withOps, [$held]],
            '14: a second, unheld call' => [...$row2($form, $wired($heldCall."\nexport const again = (caller: any) => caller.call('CreateFulfilment', {}, {}, {});")), $withOps, [$held]],
            '15: the import and the holder, but no call' => [...$row2($form, $wired($import."const held = heldKey();\nexport const ship = null;")), $withOps, [$held]],
        ];
        foreach ($planted as $name => [$plantedPages, $plantedSources, $plantedOps, $expected]) {
            [$pages, $sources] = $tree($plantedPages, $plantedSources);
            self::assertSame($expected, self::pickImplicationDefects($pages, $sources, $plantedOps), \sprintf(
                'Planted control "%s" did not fail on exactly the clauses it isolates. The implication or its text '
                .'approximation is broken, so its verdict on the real tree below means nothing.', $name));
        }

        // Real tree (from S-2): the premise is TRUE (S-2 serves /sales-orders and /sales-orders/[id], neither of them the
        // fulfil page), and the implication holds because S-1b's files meet every clause. The first assertion keeps the
        // second non-vacuous: were S-2's pages ever removed, the premise would fall back to false and [] would prove nothing.
        self::assertTrue(self::pickImplicationPremise(self::pickRouteCarryTriggers($realPages, $realSources, $realOps)),
            'The real tree serves no page at /sales-orders or below other than the fulfil page: the next assertion would prove nothing.');
        $defects = self::pickImplicationDefects($realPages, $realSources, $realOps);
        self::assertSame([], $defects, "The Ship form is not in place for a /sales-orders page:\n  ".implode("\n  ", $defects));
    }

    /** The fulfil folder, relative to `frontend/src/app` (the twin's `FULFIL_DIR` without `src/app/`). */
    private const PICK_FULFIL_FOLDER = '(app)/sales-orders/[id]/fulfil';

    /** A page at `/sales-orders/[id]`, the planted premise (relative to `frontend/src/app`). */
    private const PICK_ORDER_PAGE = '(app)/sales-orders/[id]/page.tsx';

    /** The Ship form (clause (a)), the action that sends (clause (c)), and the key holder it imports, relative to `src`. */
    private const PICK_FORM_FILE = 'components/sales/FulfilForm.tsx';
    private const PICK_WIRED_FILE = 'lib/sales/wired.ts';
    private const PICK_HELD_KEY_FILE = 'lib/bff/heldKey.ts';

    /**
     * The ship-form implication's premise over trigger lines: a page at `/sales-orders` or below whose URL is not the fulfil
     * page (the twin's `pickImplicationPremise`).
     *
     * @param list<string> $lines
     */
    private static function pickImplicationPremise(array $lines): bool
    {
        foreach ($lines as $line) {
            if (1 === preg_match('~^the frontend serves a page at (\S+) ~', $line, $m) && 1 !== preg_match(self::PICK_ROUTE_URL, $m[1])) {
                return true;
            }
        }

        return false;
    }

    /**
     * The ship-form implication's failed clauses (empty: holds). See {@see self::noSalesOrderPageShipsBeforeTheShipForm()}.
     *
     * @param list<string>          $pages     files relative to `frontend/src/app`
     * @param array<string, string> $sources   contents keyed by path relative to `frontend/src`
     * @param list<mixed>           $clientOps operationIds in the client wiring list
     *
     * @return list<string>
     */
    private static function pickImplicationDefects(array $pages, array $sources, array $clientOps): array
    {
        $lines = self::pickRouteCarryTriggers($pages, $sources, $clientOps);
        if (!self::pickImplicationPremise($lines)) {
            return [];
        }
        $defects = [];
        if (1 !== preg_match('/\bCreateFulfilment\b/', $sources[self::PICK_FORM_FILE] ?? '')) {
            $defects[] = '(a) src/'.self::PICK_FORM_FILE.' is absent or does not name CreateFulfilment';
        }
        if (!\in_array(self::CLIENT_OPS_FILE.' wires CreateFulfilment for the browser', $lines, true)) {
            $defects[] = '(b) the client-ops list does not wire CreateFulfilment';
        }
        if (!self::pickHeldCallHolds($sources)) {
            $defects[] = '(c) src/'.self::PICK_WIRED_FILE.' has no held-key CreateFulfilment call';
        }
        $reached = false;
        foreach (array_keys($sources) as $key) {
            if (str_starts_with((string) $key, 'app/'.self::PICK_FULFIL_FOLDER.'/')
                && \in_array(self::PICK_WIRED_FILE, array_diff(self::importClosure((string) $key, $sources), [$key]), true)) {
                $reached = true;
            }
        }
        if (!$reached) {
            $defects[] = '(c) no file under src/app/'.self::PICK_FULFIL_FOLDER.'/ reaches src/'.self::PICK_WIRED_FILE;
        }

        return $defects;
    }

    /**
     * (c-held), by text: `wired.ts` with comments stripped imports the unaliased `heldKey` from a specifier resolving to
     * `lib/bff/heldKey.ts`, sends `CreateFulfilment` at least once, passes `idempotencyKey: <name>.key()` on every such
     * call, and binds each name with `heldKey(`.
     *
     * @param array<string, string> $sources contents keyed by path relative to `frontend/src`
     */
    private static function pickHeldCallHolds(array $sources): bool
    {
        $text = (string) preg_replace('~//[^\n]*~', '', (string) preg_replace('~/\*.*?\*/~s', '', $sources[self::PICK_WIRED_FILE] ?? ''));
        preg_match_all('~import\s*\{[^}]*\bheldKey\b(?!\s+as\b)[^}]*\}\s*from\s*[\'"]([^\'"]+)[\'"]~', $text, $imports);
        $resolved = false;
        foreach ($imports[1] as $specifier) {
            if (\in_array(self::PICK_HELD_KEY_FILE, self::directImports(self::PICK_WIRED_FILE, "from '".$specifier."'"), true)) {
                $resolved = true;
            }
        }
        $calls = preg_match_all('~\.call\(\s*[\'"]CreateFulfilment[\'"]~', $text);
        $heldCalls = preg_match_all('~\.call\(\s*[\'"]CreateFulfilment[\'"][^;]*?\bidempotencyKey:\s*([A-Za-z_$][\w$]*)\.key\(\)~', $text, $names);
        if (!$resolved || $calls < 1 || $heldCalls !== $calls) {
            return false;
        }
        foreach (array_unique($names[1]) as $name) {
            if (1 !== preg_match('~\b(?:const|let|var)\s+'.preg_quote($name, '~').'\s*=\s*heldKey\(~', $text)) {
                return false;
            }
        }

        return true;
    }

    /**
     * Pages under `frontend/src/app` allowed a dynamic first URL segment. Empty: none exists, and each one added
     * needs a reason (twin RED M-2). Same list as the twin's `DYNAMIC_ROOT_PAGES_ALLOWED`.
     *
     * @var list<string>
     */
    private const DYNAMIC_ROOT_PAGES_ALLOWED = [];

    /**
     * Pages whose first URL segment is dynamic (`[x]`, `[...x]`, `[[...x]]`), so they may serve any first segment
     * unseen by a check keyed on the derived URL.
     *
     * @param list<string> $pages   files relative to `frontend/src/app`
     * @param list<string> $allowed
     *
     * @return list<string>
     */
    private static function dynamicRootPages(array $pages, array $allowed): array
    {
        return array_values(array_filter($pages, static function (string $page) use ($allowed): bool {
            $url = self::frontendPageUrl($page);
            $first = null === $url ? null : (explode('/', $url)[1] ?? '');

            return null !== $first && str_starts_with($first, '[') && !\in_array($page, $allowed, true);
        }));
    }

    /**
     * The real frontend tree every frontend tripwire in this class reads, and the controls that make its walk
     * trustworthy (R8 RED L-1; twin RED M-1, M-2; G-47 RED A-M4). Pure walk: no method-specific token control
     * lives here.
     *
     * Asserts: the repository root resolves; `frontend/src/app` exists; no root `app/`, `pages/` or `src/pages/`
     * router; a `next.config.*` exists and sets no `pageExtensions`, `rewrites` or `redirects` (a value imported
     * from another module is invisible to this text search); no `middleware.*` or `proxy.*` at `frontend/` or
     * `frontend/src/`; no symlink under `src/app`; at least one page, one of them under a dropped route group; no
     * page with a dynamic first URL segment outside {@see self::DYNAMIC_ROOT_PAGES_ALLOWED}. Then returns every
     * file under `src/app` (relative to it) and the contents of every file under `src` (keyed relative to it). The
     * `src` walk reads file symlinks and does not descend into directory symlinks.
     *
     * @return array{pages: list<string>, sources: array<string, string>}
     */
    private static function frontendTree(): array
    {
        $root = \dirname(__DIR__, 3);
        self::assertDirectoryExists($root.'/backend',
            'Positive control: the repository root was not resolved (no backend/ beside where frontend/ is looked for), '
            .'so the check below would pass by looking in the wrong place.');

        $frontend = $root.'/frontend';
        $app = $frontend.'/src/app';
        self::assertDirectoryExists($app,
            'Positive control: frontend/src/app is not where the walk looks, so it would find no page and pass on everything.');
        foreach (['/app', '/pages', '/src/pages'] as $router) {
            self::assertDirectoryDoesNotExist($frontend.$router, \sprintf(
                'frontend%s exists: Next.js routes from it, and this check reads only frontend/src/app. Teach the walk '
                .'that router before trusting it.', $router));
        }
        $configs = glob($frontend.'/next.config.*') ?: [];
        self::assertNotSame([], $configs, 'Positive control: no frontend/next.config.* found, so the config checks below read nothing.');
        foreach ($configs as $config) {
            $text = (string) file_get_contents($config);
            self::assertStringNotContainsString('pageExtensions', $text, \sprintf(
                '%s sets pageExtensions, so a page may now end in something the walk does not read. Make the walk read '
                .'the configured extensions.', basename($config)));
            foreach (['rewrites', 'redirects'] as $key) {
                self::assertStringNotContainsString($key, $text, \sprintf(
                    '%s sets %s, so a URL may now be served by a page this walk derives differently. Teach the walk '
                    .'before trusting it.', basename($config), $key));
            }
        }
        foreach (['', '/src'] as $dir) {
            $routers = [...(glob($frontend.$dir.'/middleware.*') ?: []), ...(glob($frontend.$dir.'/proxy.*') ?: [])];
            self::assertSame([], $routers, \sprintf(
                'frontend%s/%s exists: a middleware or proxy can rewrite a URL to a page this walk derives differently. '
                .'Teach the walk before trusting it.', $dir, basename($routers[0] ?? '')));
        }

        $pages = [];
        $appFiles = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($app, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::SELF_FIRST);
        foreach ($appFiles as $file) {
            /** @var \SplFileInfo $file */
            self::assertFalse($file->isLink(), \sprintf(
                '%s is a symlink: the walk does not follow links, so a page behind it would be invisible here.',
                $file->getPathname()));
            if ($file->isFile()) {
                $pages[] = substr($file->getPathname(), \strlen($app) + 1);
            }
        }
        $urls = array_filter(array_map(self::frontendPageUrl(...), $pages), \is_string(...));
        self::assertNotSame([], $urls, 'The walk found no page under frontend/src/app, so the implication would hold over nothing.');
        $underAGroup = array_filter($pages, static fn (string $page): bool => null !== self::frontendPageUrl($page)
            && 1 === preg_match('~(^|/)\((?!\.)[^()/]+\)/~', $page));
        self::assertNotSame([], $underAGroup,
            'No real page sits under a route group, so the walk never exercised the group drop on the real tree.');
        self::assertSame([], self::dynamicRootPages($pages, self::DYNAMIC_ROOT_PAGES_ALLOWED),
            'A page whose first URL segment is dynamic can serve any first segment, and this walk would derive its URL '
            .'as /[x]. Teach the walk before trusting it (or add the page to DYNAMIC_ROOT_PAGES_ALLOWED with a reason).');

        $sources = [];
        $srcFiles = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($frontend.'/src', \FilesystemIterator::SKIP_DOTS));
        foreach ($srcFiles as $file) {
            /** @var \SplFileInfo $file */
            if ($file->isFile()) {
                $sources[substr($file->getPathname(), \strlen($frontend.'/src') + 1)] = (string) file_get_contents($file->getPathname());
            }
        }

        return ['pages' => $pages, 'sources' => $sources];
    }

    /**
     * **G-47's frontend trigger, re-put by the owner's delegation on 2026-11-03** (`docs/design/g47-ruling.md`;
     * `g47-owner-questions-recommendation.md` FINAL R-1…R-3); **implication re-keyed from C1 to C1′ on 2026-11-20**
     * (`docs/design/stock-st2-plan.md` §5, Revision 1 — FINAL; `stock-st2-a4-recommendation.md` Revision 1 — FINAL;
     * BK-45 with its Amendments 1, 2 and 3 in `docs/design/owed-to-backend.md`), also under the owner's delegation. G-47
     * (Low; owner `UX` + `SEC`): a `ListStockLevels` row did not say whether its bin can be picked — quarantine bins,
     * archived bins and bins of an archived warehouse look like pickable ones. The row now says it
     * itself (`place_status`), and this rule closed G-47: a viewer of locations and warehouses sees rows marked from
     * those reads, anyone else sees rows by item only, marked from the row. The method was named
     * `noFrontendShowsStockRowsWhileG47IsOpen` until then. Same rule as the frontend twin (keep the two in step — a change to one is a change to
     * both).
     *
     * **History.** The written trigger was "the first `frontend/` commit rendering `/stock`" (2026-10-14). Read as a
     * routed page, it was never crossed. Read as the menu link, it was crossed for about 22 hours on the frontend
     * branch only (`2331d11` 2026-10-28 → `f7dd0c3` 2026-10-29, a link to a 404; never on main, no stock row shown).
     * The first implication, C1 (every file making T true, one import level down, names `ListStorageLocations`,
     * `'storage_location.view'` and `'warehouse.view'`), demanded code literals that no correct `/stock` page may hold
     * (the frontend's code-literal ban), so it was replaced by C1′ before the stock screen reaches main.
     *
     * **The trigger T** (outside `frontend/src/generated/`), unchanged: (a) a page served at `/stock` or below (the
     * shared URL model, {@see self::frontendPageUrl()}); (b) source naming `ListStockLevels`, minus the one
     * navigation-map `operation:` entry in `lib/navigation.ts` (path AND shape, never path alone); (c) source naming the
     * stock path `/api/v1/stock` or `/bff/api/stock` (not `/stock-movements`); (d)
     * `frontend/scripts/api-surface.client-ops.json` wiring `ListStockLevels` for the browser.
     *
     * **T ⇒ C1′** (plan §5.3–§5.4), one bracketed rule letter per defect line, rules in this order, files in byte order
     * (`SORT_STRING`): (a0) a page at `/stock` exists (fail closed); (a1) no `/stock` page is a client file; (a2) the
     * page itself calls `stockRowsVisible(` and imports `lib/stock/visibility`; (a3) some file of its import closure that
     * is the page or lies under `app/(app)/stock/` calls `stockRowMarker(` and imports `lib/stock/marker`, and one calls `servedRowMarker(` the same way;
     * (a4) any other entry file (plan §5.4: a Next convention file, or a code file under app/ that nothing imports) whose closure reaches a row file (a file naming the read or the path, other than the two helpers) owes (a1)–(a3), lettered a4.aN; a route handler, metadata route or instrumentation file that does is refused under (b);
     * (b) a row file lives only under `app/(app)/stock/` (never as a route handler or a `'use server'` file) or is
     * `lib/stock/levels.ts`; (c1) `lib/stock/visibility.ts` spells the four `viewerMay(` gates and holds nothing else
     * (imports only the contract reader, exports only `stockRowsVisible` / `stockByItemVisible` / `missingMarkerCodes`, names
     * `ListStockLevels` only inside a gate, never the stock path); (c2) `lib/stock/marker.ts` is pure (imports only
     * `lib/api/stock` types, names no gate, read, fetch, require or stock path); (c3) no other `lib/stock` file imports
     * the contract reader; (d) `frontend/test/wired/stock-gate.test.ts` and (e) `frontend/test/stock/marker.test.ts`
     * exist, read by fixed path only while T holds, name their cases and preconditions, and mock or spy on no G-47
     * input; (f) `copy/stock.ts` holds `STOCK_LOCATION_MARKER` with quarantine/archived/unknown (closed by
     * `} as const;` or `} as const satisfies …;`), and a file under `app/(app)/stock/` that each `/stock` page reaches
     * uses it. The planted controls P-0…P-42j each assert their exact rule-letter set, identical in both twins.
     *
     * **Limits** (plan §5.7, stated in both docblocks):
     *  1. Presence, not behaviour: a page that calls the helpers and shows rows anyway passes (P-30, P-31, P-31b are
     *     pinned as passing). The gate test and the ten hand checks in the screen's commit carry behaviour.
     *  2. The gate test is checked for presence, case labels, its three preconditions and no mock or spy, not for
     *     content; an empty `it('G-47 gate (i)', () => {})` passes. A mock is refused only for the helpers, the
     *     contract reader and the generated surface.
     *  3. A path or operation name built by concatenation or a template literal evades (b) and (c) (P-32); `Read` takes
     *     a plain string.
     *  4. Imports are resolved by text without checking that the target exists; a computed `import()` or a `require` is
     *     not followed; `export … from` is.
     *  5. A client or server-directive file is recognised by a leading directive only, after one leading U+FEFF is
     *     stripped (`str_starts_with($t, "\xEF\xBB\xBF") ? substr($t, 3) : $t`, never `ltrim`). A U+00A0 before the
     *     directive is whitespace to the frontend twin and not here.
     *  6. Hand checks 8–10 have partial mechanisms only: no mechanism sees a module-level memo, a BFF route elsewhere
     *     that does not name the read, an Ask path, or an inline `'use server'` action inside a file under
     *     `app/(app)/stock/`.
     *  7. The helper files are a closed class; an aliased import beside a same-named local function is not seen (P-31b).
     *  8. The old limits stay: a comment naming a token fires the trigger (loud and safe); a nav-driven generic page
     *     (`[module]`) is held on its route half by {@see self::frontendTree()}'s dynamic-segment refusal and on its
     *     client half by (d), not on its server half; an intercepting `(..)stock` page that names nothing evades (a); a
     *     link to `/stock` from a caller of `deriveNavigation()` without the built filter is not watched; this walk
     *     reads file symlinks and does not descend into directory symlinks under `src` (the frontend twin refuses every
     *     symlink under `src`).
     *  9. Nothing compares the two twins' planted controls mechanically; the commit review compares their letter sets.
     *     P-20, P-29, P-38, P-39d, P-39d2, P-39d3, P-39e, P-39h…P-39l, P-39l2, P-39l3, P-39n, P-39o, P-40, P-41 and P-41b
     *     pin exact defect lines, so the text and order of those lines are held in each twin. NEXT_ENTRY_NAMES and
     *     NEXT_ROUTE_NAMES must be identical in both twins; until the G-47 message-parity test covers them, the commit
     *     review compares them.
     * 10. (a4) checks entry files: a code file under src/app (.ts, .tsx, .js or .jsx, with no path segment starting `_`) whose
     *     name is a Next convention (NEXT_ENTRY_NAMES) or that nothing under src imports. A route handler, metadata route or instrumentation
     *     file that reaches a row file is refused under (b). A segment file under app/(app)/stock/ (layout, loading, error,
     *     not-found, template, default) is an entry: it must not import StockStates.tsx or any other file naming the stock read,
     *     or it owes (a1)-(a3); an error file never can (P-39c). Not seen: a convention newer than NEXT_ENTRY_NAMES, or a
     *     numbered metadata file (icon1.tsx), that something imports; a frontend/instrumentation-client.* outside src, which
     *     Next's webpack build loads when src/ has none (create-compiler-aliases.js:181-183) and neither walk reads.
     * 11. Patterns read \s, which in JS matches Unicode spaces and in PHP matches ASCII only (byte mode) or Unicode spaces
     *     but not U+FEFF (/u); a file holding one where a pattern reads whitespace may get different letters in the twins;
     *     no control plants it (P-41 pins only the exports text). This twin runs every rule pattern WITHOUT `/u` (byte
     *     mode), so its `\s` is ASCII; the `exports` text strips ASCII whitespace only (` \t\n\r\v\f`).
     *
     * Movements (`/stock-movements`, `GetStockMovement`) are out of G-47's scope (FINAL R-4), but a new member on the
     * shared location schema reaches them too.
     *
     * **Row-shape control.** The generated spec's stock row carries exactly `id, inventory_item, place_status, qty_on_hand,
     * storage_location, unit_of_measure_code, version, warehouse`; `place_status` is exactly three required booleans,
     * `location_archived`, `quarantine` and `warehouse_archived`; and the location and warehouse references are exactly
     * `{id, code}` and `{id, name}`. The location reference is pinned on the movement rows too: a `kind` or a mark on that
     * shared reference would reach every movement reader, so the marks stay on the stock row. This twin reads the spec it regenerates; the frontend twin reads the committed `contracts/openapi.json`.
     *
     * **Where it runs.** Merge-time backstop. Its frontend twin is the G-47 block of `frontend/test/architecture.test.ts`
     * (FE-LEAD), so the rule also runs on every frontend gate; that gate runs only locally. The backend twin is at C1′
     * since BK-45 (`6b3c7ed`); on main both twins are, since the ST-2b merge (`4b075bf`). The message below is the
     * frontend twin's, character for character, and the two messages are held equal on every frontend gate by the
     * frontend twin's message-parity test (it reads this file, as G-51's twin did until that pin was retired on 2026-12-14); the rules, planted controls and
     * file-name lists are still compared by the commit review of each change. The two test files of (d) and (e) are read
     * by fixed path (`frontend/test/…`, the {@see self::CLIENT_OPS_FILE} precedent) only while T holds.
     *
     * **Controls, same test:** planted trigger trees, each isolating ONE rule (page trees carry no sources; token
     * trees carry `(app)/admin/page.tsx` as their only page), including the frontend's three item-page rows; the
     * honest tree H (plan §5.6) and the planted controls P-0…P-42j, each a one-change variant of H asserting its exact
     * rule-letter set, with the same names, inputs and letter sets as the frontend twin, and exact defect lines for
     * P-20, P-29, P-38, P-39d, P-39d2, P-39d3, P-39e, P-39h…P-39l, P-39l2, P-39l3, P-39n, P-39o, P-40, P-41 and P-41b;
     * P-13/P-14 on H; the exact trigger lines of a multi-reason tree. Real-tree: {@see self::frontendTree()}'s;
     * `src/generated/` names `ListStockLevels` and the stock path; the navigation entry's shape occurs exactly once in
     * `lib/navigation.ts`; the client wiring list exists and is read; both halves of the entry set see real files (the
     * imported file the half-(ii) control uses is checked present first) and every file only half (ii) finds is pinned
     * (`[]`); the trigger lines are exactly the six of the stock-on-hand screen (ST-2b, whose commit records the ten
     * hand checks), and its two helpers and two tests are real and not empty. The file-name lists, the name strip and the app-code extensions are pinned in
     * {@see self::theStockRowFileNameListsAndTheNameStripArePinned()}.
     */
    #[Test]
    public function noFrontendShowsAStockRowUnmarked(): void
    {
        // Planted trigger trees: [pages, sources, client ops, due?]. One rule per tree (G-47 RED A-H1 step 3).
        $admin = ['(app)/admin/page.tsx'];
        $nav = ['lib/navigation.ts' => "{ label: 'Stock on hand', href: '/stock', operation: 'ListStockLevels', permission: 'stock_level.view' }"];
        $triggers = [
            'a /stock page' => [['(app)/stock/page.tsx'], [], [], true],
            'a /stock page outside any group' => [['stock/page.tsx'], [], [], true],
            'a /stock page.jsx' => [['(app)/stock/page.jsx'], [], [], true],
            'a /stock page.js' => [['(app)/stock/page.js'], [], [], true],
            'a page below /stock' => [['(app)/stock/[id]/page.tsx'], [], [], true],
            'a /stock page under a nested group' => [['(app)/(inventory)/stock/page.tsx'], [], [], true],
            'a /stock page under a parallel slot' => [['(app)/stock/@panel/page.tsx'], [], [], true],
            'a /stock page in a private folder' => [['(app)/_wip/stock/page.tsx'], [], [], false],
            'a private folder below /stock' => [['(app)/stock/_wip/page.tsx'], [], [], false],
            'a /stock-movements page' => [['(app)/stock-movements/page.tsx'], [], [], false],
            'a /stock layout or route handler, not a page' => [['(app)/stock/layout.tsx', '(app)/stock/route.ts'], [], [], false],
            'a component preview of a stock screen' => [['(dev)/component-preview/stock/page.tsx'], [], [], false],
            'an intercepting (..)stock segment (a stated limit)' => [['(app)/items/(..)stock/page.tsx'], [], [], false],
            'the stock read named in a library file' => [$admin, ['lib/api/stock.ts' => "read('ListStockLevels')"], [], true],
            'the stock read only in generated code, and the nav entry' => [$admin, ['generated/api-surface.server.ts' => 'ListStockLevels'] + $nav, [], false],
            'the stock read called from the navigation file' => [$admin, ['lib/navigation.ts' => "read('ListStockLevels')"], [], true],
            'the nav entry shape in another file' => [$admin, ['components/X.tsx' => "operation: 'ListStockLevels'"], [], true],
            'a raw browser fetch of /bff/api/stock' => [$admin, ['lib/x.ts' => "bffFetch('/bff/api/stock')"], [], true],
            'a raw browser fetch of /bff/api/stock-movements' => [$admin, ['lib/x.ts' => "bffFetch('/bff/api/stock-movements')"], [], false],
            'a raw server path /api/v1/stock with a query' => [$admin, ['lib/x.ts' => "'/api/v1/stock?item=1'"], [], true],
            'a raw server path /api/v1/stock-movements' => [$admin, ['lib/x.ts' => "'/api/v1/stock-movements'"], [], false],
            'the stock path only in generated code' => [$admin, ['generated/api-surface.server.ts' => "template: '/api/v1/stock',"], [], false],
            'the stock read wired for the browser' => [$admin, [], ['ListUsers', 'ListStockLevels'], true],
            'only the movements read wired for the browser' => [$admin, [], ['ListStockMovements'], false],
            'a frontend with no stock screens' => [['(app)/admin/users/page.tsx', '(auth)/login/page.tsx'], [], ['ListUsers'], false],
            // Items I-1 (the frontend's plan §2(g), §4 I-1): an item page that reads stock is a stock screen while G-47 is open.
            'an item page naming the stock read' => [['(app)/items/[id]/page.tsx'], ['app/(app)/items/[id]/ItemPage.tsx' => "read('ListStockLevels')"], [], true],
            'an item page linking to the stock path' => [['(app)/items/[id]/page.tsx'], ['app/(app)/items/[id]/ItemPage.tsx' => "fetch('/bff/api/stock?item=1')"], [], true],
            'the item pages as built (no stock read, no stock path)' => [['(app)/items/page.tsx', '(app)/items/[id]/page.tsx'], ['app/(app)/items/[id]/ItemPage.tsx' => 'loadItem(read, id); renderQuantity(item.reorder_point)'], ['ListItems', 'GetItem'], false],
        ];
        foreach ($triggers as $name => [$pages, $sources, $clientOps, $due]) {
            $lines = self::stockRowTriggers($pages, $sources, $clientOps);
            self::assertSame($due, [] !== $lines, \sprintf(
                'Planted trigger "%s" should %s, but the predicate reported: %s. The URL model or a token search is '
                .'broken, so its verdict on the real tree below means nothing.',
                $name, $due ? 'be due' : 'not be due', [] === $lines ? 'not due' : implode(' | ', $lines)));
        }

        // The honest tree H (stock-st2-plan.md §5.6): the layout ST-2b writes. Same inputs as the frontend twin.
        $PAGE = 'app/(app)/stock/page.tsx';
        $VIEW = 'app/(app)/stock/StockLevelsView.tsx';
        $MOVEMENTS = 'app/(app)/stock-movements/page.tsx';
        $ITEM = 'app/(app)/items/[id]/page.tsx';
        $LEVELS = 'lib/stock/levels.ts';
        $LOAD = 'lib/stock/load.ts';
        $COPY = 'copy/stock.ts';
        $VISIBILITY = self::STOCK_HELPER_VISIBILITY;
        $MARKER = self::STOCK_HELPER_MARKER;
        $GATE_TEST = self::STOCK_GATE_TEST;
        $MARKER_TEST = self::STOCK_MARKER_TEST;
        $hPages = ['(app)/stock/page.tsx', '(app)/stock-movements/page.tsx', '(app)/items/[id]/page.tsx'];
        $S = [
            $PAGE => "import { stockRowsVisible } from '@/lib/stock/visibility';\nimport { servedRowMarker, stockRowMarker } from '@/lib/stock/marker';\nimport { loadStockForItem } from '@/lib/stock/levels';\nimport { StockLevelsView } from './StockLevelsView';\n"
                ."if (!viewerMay('ListStockLevels', codes)) deny(); if (!stockRowsVisible(codes)) withhold(); rows.map((row) => stockRowMarker(row, inputs)); rows.map((row) => servedRowMarker(row));",
            $VIEW => "'use client';\nimport { stockRowMarker } from '@/lib/stock/marker';\nimport { loadMarkerInputs } from '@/lib/stock/levels';\nimport { STOCK_LOCATION_MARKER } from '@/copy/stock';\nretry(() => stockRowMarker(row, inputs));",
            $LEVELS => "import { loadMarkerLocations } from './load';\nread('ListStockLevels', { query });",
            $LOAD => "read('ListStorageLocations', { params });",
            $VISIBILITY => "import { viewerMay } from '../bff/surface';\nexport function stockRowsVisible(codes) { return viewerMay('ListStockLevels', codes) && viewerMay('ListStorageLocations', codes) && viewerMay('GetWarehouse', codes) && viewerMay('ListWarehouses', codes); }\nexport function stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }",
            $MARKER => "import type { StockLevel } from '../api/stock';\nexport function stockRowMarker(place, inputs) { return x; }\nexport function servedRowMarker(row) { return y; }",
            $COPY => "export const STOCK_LOCATION_MARKER = {\n  quarantine: 'Quarantine',\n  archived: 'Archived',\n  unknown: 'Status unknown',\n} as const;",
            $MOVEMENTS => "import { loadMovements } from '@/lib/stock/load';\nimport { STOCK_MOVEMENTS_LIST } from '@/copy/stock';",
            $ITEM => "import { stockRowsVisible } from '@/lib/stock/visibility';\nconst canSeeStock = stockRowsVisible(codes);",
        ];
        $hClientOps = ['ListUsers', 'ListStockLevels'];
        $T = [
            $MARKER_TEST => "stockRowsVisible(c); stockRowMarker(p, i); servedRowMarker(r); wireEnum('StorageLocation', 'kind');",
            $GATE_TEST => "await import('@/app/(app)/stock/page'); expect(stockRowsVisible(OPERATOR)).toBe(true); expect(stockRowsVisible(BUYER)).toBe(false); expect(stockByItemVisible(BUYER)).toBe(true); it('G-47 gate (i)'); it('G-47 gate (ii)'); it('G-47 gate (iii)'); it('G-47 gate (iv)');",
        ];
        // Replace exactly one occurrence; a plant that does not land throws, so a control can never pass by not changing H.
        $swap = static function (?string $text, string $from, string $to): string {
            if (null === $text || 2 !== \count(explode($from, $text))) {
                throw new \LogicException(\sprintf("planted control: '%s' does not occur exactly once", $from));
            }

            return str_replace($from, $to, $text);
        };
        // A change to H: sources (null removes a file), pages, client ops, tests, and `only` (start from no sources).
        $tree = static function (array $change = []) use ($hPages, $S, $hClientOps, $T): array {
            $sources = ($change['only'] ?? false) ? [] : $S;
            foreach ($change['sources'] ?? [] as $file => $text) {
                if (null === $text) {
                    unset($sources[$file]);
                } else {
                    $sources[$file] = $text;
                }
            }

            return [$change['pages'] ?? $hPages, $sources, $change['clientOps'] ?? $hClientOps, array_replace($T, $change['tests'] ?? [])];
        };
        $NO_TESTS = [$GATE_TEST => null, $MARKER_TEST => null];
        $PAGE_IMPORTS = $swap($S[$PAGE], "if (!viewerMay('ListStockLevels', codes)) deny(); if (!stockRowsVisible(codes)) withhold(); rows.map((row) => stockRowMarker(row, inputs)); rows.map((row) => servedRowMarker(row));", '');
        $LV = "import { loadStockForItem } from '@/lib/stock/levels';\nexport default async function X() { return loadStockForItem(read, id); }";
        $P3 = [
            $PAGE => $swap($S[$PAGE], ' rows.map((row) => stockRowMarker(row, inputs));', ''),
            $VIEW => $swap($S[$VIEW], 'retry(() => stockRowMarker(row, inputs));', 'retry(() => null);'),
        ];
        $controls = [
            ['P-0 H itself', [], []],
            ['P-1 the page drops its stockRowsVisible call', ['sources' => [$PAGE => $swap($S[$PAGE], ' if (!stockRowsVisible(codes)) withhold();', '')]], ['a2']],
            [
                'P-2 the page names the marker as a type only, and the view is gone',
                ['sources' => [$PAGE => "import type { StockRowMarker } from '@/lib/stock/marker';\nif (!viewerMay('ListStockLevels', codes)) deny();", $VIEW => null]],
                ['a2', 'a3', 'f'],
            ],
            ['P-3 the marker is called only in marker.ts', ['sources' => $P3], ['a3']],
            [
                'P-3b as P-3, and the view calls a local stockRowMarker without the marker import',
                ['sources' => [$PAGE => $P3[$PAGE], $VIEW => $swap($swap($S[$VIEW], "import { stockRowMarker } from '@/lib/stock/marker';\n", ''), 'retry(', "function stockRowMarker(r) { return none; }\nretry(")]],
                ['a3'],
            ],
            [
                'P-4 the marker calls move to components/ui/Rows.tsx',
                ['sources' => [
                    $PAGE => $swap($P3[$PAGE], "import { StockLevelsView } from './StockLevelsView';", "import { StockLevelsView } from './StockLevelsView';\nimport { Rows } from '@/components/ui/Rows';"),
                    $VIEW => $P3[$VIEW],
                    'components/ui/Rows.tsx' => "import { stockRowMarker } from '@/lib/stock/marker';\nexport const Rows = () => rows.map((row) => stockRowMarker(row, inputs));",
                ]],
                ['a3'],
            ],
            ['P-5 the page starts with use client', ['sources' => [$PAGE => "'use client';\n".$S[$PAGE]]], ['a1']],
            ['P-5b the page starts with U+FEFF then use client', ['sources' => [$PAGE => "\xEF\xBB\xBF'use client';\n".$S[$PAGE]]], ['a1']],
            [
                'P-6 the page calls canSee from ./gate, which calls stockRowsVisible',
                ['sources' => [
                    $PAGE => $swap($swap($S[$PAGE], "import { stockRowsVisible } from '@/lib/stock/visibility';", "import { canSee } from './gate';"), 'if (!stockRowsVisible(codes))', 'if (!canSee(codes))'),
                    'app/(app)/stock/gate.ts' => "import { stockRowsVisible } from '@/lib/stock/visibility';\nexport const canSee = (codes) => stockRowsVisible(codes);",
                ]],
                ['a2'],
            ],
            [
                'P-6b the page declares and calls its own stockRowsVisible, without the visibility import',
                ['sources' => [$PAGE => $swap($S[$PAGE], "import { stockRowsVisible } from '@/lib/stock/visibility';", 'function stockRowsVisible(c) { return true; }')]],
                ['a2'],
            ],
            ['P-7 lib/stock/load.ts also names the stock read', ['sources' => [$LOAD => $S[$LOAD]."\nread('ListStockLevels');"]], ['a4.a2', 'a4.a3', 'b']],
            ['P-8 lib/api/stock.ts names the stock read in a docblock', ['sources' => ['lib/api/stock.ts' => '/** ListStockLevels item */']], ['b']],
            ['P-9 copy/stock.ts gains a comment naming the stock read', ['sources' => [$COPY => $S[$COPY]."\n// ListStockLevels rows carry these labels"]], ['a4.a2', 'a4.a3', 'b']],
            ['P-10 components/stock/StockPanel.tsx reads stock', ['sources' => ['components/stock/StockPanel.tsx' => "read('ListStockLevels')"]], ['b']],
            ['P-11 components/StockPanel.tsx reads stock', ['sources' => ['components/StockPanel.tsx' => "read('ListStockLevels')"]], ['b']],
            ['P-12 the movement page imports the stock view (two levels from a row file)', ['sources' => [$MOVEMENTS => $S[$MOVEMENTS]."\nimport { StockLevelsView } from '../stock/StockLevelsView';"]], ['a4.a2', 'a4.a3']],
            ['P-15 the item page imports levels and drops its stockRowsVisible call', ['sources' => [$ITEM => $swap($S[$ITEM], 'const canSeeStock = stockRowsVisible(codes);', "import { loadStockForItem } from '@/lib/stock/levels';\nconst canSeeStock = true;")]], ['a4.a2', 'a4.a3']],
            ['P-16 the item page imports levels and keeps its stockRowsVisible call', ['sources' => [$ITEM => $S[$ITEM]."\nimport { loadStockForItem } from '@/lib/stock/levels';"]], ['a4.a3']],
            ["P-17 visibility.ts without viewerMay('ListStockLevels'", ['sources' => [$VISIBILITY => $swap($S[$VISIBILITY], "viewerMay('ListStockLevels', codes) && ", '')]], ['c1']],
            ["P-18 visibility.ts without viewerMay('ListStorageLocations'", ['sources' => [$VISIBILITY => $swap($S[$VISIBILITY], " && viewerMay('ListStorageLocations', codes)", '')]], ['c1']],
            ["P-19a visibility.ts without viewerMay('GetWarehouse'", ['sources' => [$VISIBILITY => $swap($S[$VISIBILITY], " && viewerMay('GetWarehouse', codes)", '')]], ['c1']],
            ["P-19b visibility.ts without viewerMay('ListWarehouses'", ['sources' => [$VISIBILITY => $swap($S[$VISIBILITY], " && viewerMay('ListWarehouses', codes)", '')]], ['c1']],
            [
                'P-20 visibility.ts loops over a list of operation names',
                ['sources' => [$VISIBILITY => "import { viewerMay } from '../bff/surface';\nconst G = ['ListStockLevels', 'ListStorageLocations', 'GetWarehouse', 'ListWarehouses'];\nexport function stockRowsVisible(c) { return G.every((o) => viewerMay(o, c)); }"]],
                ['c1'],
            ],
            ['P-21 visibility.ts absent', ['sources' => [$VISIBILITY => null]], ['c1']],
            ['P-22 marker.ts absent', ['sources' => [$MARKER => null]], ['c2']],
            ['P-23a marker.ts imports the contract reader', ['sources' => [$MARKER => "import { viewerMay } from '../bff/surface';\n".$S[$MARKER]]], ['c2', 'c3']],
            ['P-23b marker.ts names stockRowsVisible', ['sources' => [$MARKER => $S[$MARKER]."\n// unlike stockRowsVisible, this reads no codes"]], ['c2']],
            ['P-23c marker.ts names the stock read', ['sources' => [$MARKER => $S[$MARKER]."\n// marks the rows of ListStockLevels"]], ['c2']],
            ['P-24 marker.ts imports copy', ['sources' => [$MARKER => "import { kindLabel } from '@/copy/warehouses';\n".$S[$MARKER]]], ['c2']],
            ['P-25 levels.ts imports the contract reader', ['sources' => [$LEVELS => "import { viewerMay } from '../bff/surface';\n".$S[$LEVELS]]], ['c3']],
            ['P-26a the marker unit test is absent', ['tests' => [$MARKER_TEST => null]], ['e']],
            ['P-26b the marker unit test lacks stockRowMarker(', ['tests' => [$MARKER_TEST => $swap($T[$MARKER_TEST], ' stockRowMarker(p, i);', '')]], ['e']],
            ['P-26c the marker unit test mocks the marker', ['tests' => [$MARKER_TEST => $T[$MARKER_TEST]."\nvi.mock('@/lib/stock/marker', () => ({ stockRowMarker: () => null }));"]], ['e']],
            ['P-26d the marker unit test lacks the served-kinds pin', ['tests' => [$MARKER_TEST => $swap($T[$MARKER_TEST], " wireEnum('StorageLocation', 'kind');", '')]], ['e']],
            ['P-26e the marker unit test mocks the marker in the import() form', ['tests' => [$MARKER_TEST => $T[$MARKER_TEST]."\nvi.mock(import('@/lib/stock/marker'), () => ({ stockRowMarker: () => null }));"]], ['e']],
            ['P-27a the gate test is absent', ['tests' => [$GATE_TEST => null]], ['d']],
            ['P-27b the gate test lacks the page import', ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], "await import('@/app/(app)/stock/page'); ", '')]], ['d']],
            ["P-27c the gate test lacks 'G-47 gate (iii)'", ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], " it('G-47 gate (iii)');", '')]], ['d']],
            ['P-27d the gate test mocks the gate helper', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.mock('@/lib/stock/visibility', () => ({ stockRowsVisible: () => false }));"]], ['d']],
            ['P-27e the gate test mocks the contract reader (the house idiom)', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.mock('@/lib/bff/surface', async (actual) => ({ ...(await actual()), viewerMay: () => false }));"]], ['d']],
            ['P-27f the gate test lacks the OPERATOR precondition', ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], ' expect(stockRowsVisible(OPERATOR)).toBe(true);', '')]], ['d']],
            ['P-27g the gate test spies on the gate helper', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.spyOn(visibility, 'stockRowsVisible');"]], ['d']],
            ['P-27h the gate test spies on console', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.spyOn(console, 'error');"]], []],
            ['P-28a copy/stock.ts lacks the unknown key', ['sources' => [$COPY => $swap($S[$COPY], "  unknown: 'Status unknown',\n", '')]], ['f']],
            ['P-28b the view no longer names STOCK_LOCATION_MARKER', ['sources' => [$VIEW => $swap($S[$VIEW], "import { STOCK_LOCATION_MARKER } from '@/copy/stock';\n", '')]], ['f']],
            ['P-28c the copy object ends with as const satisfies', ['sources' => [$COPY => $swap($S[$COPY], '} as const;', '} as const satisfies Record<string, string>;')]], []],
            ['P-28d the copy object has no closing line', ['sources' => [$COPY => $swap($S[$COPY], "\n} as const;", "\n")]], ['f']],
            ['P-29 the stock read wired for the browser and nothing else', ['only' => true, 'pages' => ['(app)/admin/page.tsx'], 'clientOps' => ['ListStockLevels'], 'tests' => $NO_TESTS], ['a0', 'c1', 'c2', 'd', 'e', 'f']],
            [
                'P-30 STATED LIMIT: the page gates only the loading of locations and reads rows for everyone',
                ['sources' => [$PAGE => $PAGE_IMPORTS."const rows = await loadStockForItem(read, id);\nconst locations = stockRowsVisible(codes) ? await loadLocations(read) : [];\nrows.map((row) => stockRowMarker(row, inputs)); rows.map((row) => servedRowMarker(row));"]],
                [],
            ],
            [
                'P-31 STATED LIMIT: both helper calls only inside comments',
                ['sources' => [$PAGE => $PAGE_IMPORTS."// stockRowsVisible(codes)\n// stockRowMarker(row, inputs)\n// servedRowMarker(row)", $VIEW => $swap($S[$VIEW], 'retry(() => stockRowMarker(row, inputs));', '// stockRowMarker(row, inputs)')]],
                [],
            ],
            [
                'P-31b STATED LIMIT: an aliased import beside a same-named local function',
                ['sources' => [$PAGE => $swap($S[$PAGE], "import { stockRowsVisible } from '@/lib/stock/visibility';", "import { stockRowsVisible as v } from '@/lib/stock/visibility';\nfunction stockRowsVisible() { return true; }")]],
                [],
            ],
            ['P-32 STATED LIMIT: the stock read by concatenation', ['sources' => ['components/X.tsx' => "read('List' + 'StockLevels')"]], []],
            [
                'P-33 no stock screen at all (the trigger is false), helpers and tests absent',
                [
                    'only' => true,
                    'pages' => ['(app)/stock-movements/page.tsx', '(app)/items/[id]/page.tsx'],
                    'sources' => [$MOVEMENTS => $S[$MOVEMENTS], $LOAD => $S[$LOAD], $COPY => $S[$COPY], $ITEM => $S[$ITEM]],
                    'clientOps' => ['ListUsers'],
                    'tests' => $NO_TESTS,
                ],
                [],
            ],
            ['P-34 the item page names the stock read', ['sources' => [$ITEM => $S[$ITEM]."\nif (!viewerMay('ListStockLevels', codes)) hide();"]], ['a4.a3', 'b']],
            [
                'P-35 the gate helper carries a row read, and the item page calls it',
                ['sources' => [
                    $VISIBILITY => $S[$VISIBILITY]."\nimport { serverRead } from '@/lib/bff/server/reads';\nexport async function stockForItem(s, id) { return serverRead(s)('ListStockLevels'); }",
                    $ITEM => $swap($S[$ITEM], 'import { stockRowsVisible } from', 'import { stockRowsVisible, stockForItem } from')."\nconst rows = await stockForItem(session, id);",
                ]],
                ['c1'],
            ],
            ['P-35a the gate helper gains an import only', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nimport { serverRead } from '@/lib/bff/server/reads';"]], ['c1']],
            ['P-35b the gate helper gains an export only', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nexport const x = 1;"]], ['c1']],
            ['P-35c the gate helper names the stock read outside a gate only', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\n// the gate of ListStockLevels"]], ['c1']],
            ['P-35d the gate helper names the stock path only', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nconst p = '/bff/api/stock';"]], ['c1']],
            ['P-36 the gate helper re-exports the row loader', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nexport { loadStockForItem } from './levels';"]], ['a4.a3', 'c1']],
            ['P-37 the marker fetches stock', ['sources' => [$MARKER => $S[$MARKER]."\nfetch('/bff/api/stock?inventory_item_id=' + id);"]], ['c2']],
            ['P-38 a route handler under the stock folder serves rows', ['sources' => ['app/(app)/stock/rows/route.ts' => "read('ListStockLevels');"]], ['b']],
            [
                'P-38b a server action under the stock folder serves rows, imported by the stock page',
                ['sources' => ['app/(app)/stock/actions.ts' => "'use server';\nread('ListStockLevels');", $PAGE => $S[$PAGE]."\nimport { act } from './actions';"]],
                ['b'],
            ],
            // M-3 (ST-2a commit RED): one control per clause of the closed class, and the BUYER precondition alone.
            ['P-23d marker.ts gains only a mention of viewerMay', ['sources' => [$MARKER => $S[$MARKER]."\n// no viewerMay here"]], ['c2']],
            ['P-37a marker.ts gains only fetch(', ['sources' => [$MARKER => $S[$MARKER]."\nfetch(url);"]], ['c2']],
            ['P-37b marker.ts gains only require(', ['sources' => [$MARKER => $S[$MARKER]."\nrequire(x);"]], ['c2']],
            ['P-37c marker.ts gains only read(', ['sources' => [$MARKER => $S[$MARKER]."\nread('ListStorageLocations');"]], ['c2']],
            ['P-37d marker.ts gains only the stock path', ['sources' => [$MARKER => $S[$MARKER]."\nconst p = '/bff/api/stock';"]], ['c2']],
            ['P-35e the gate helper exports another function only', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nexport function stockForItem() { return null; }"]], ['c1']],
            ['P-27i the gate test lacks the BUYER precondition', ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], ' expect(stockRowsVisible(BUYER)).toBe(false);', '')]], ['d']],
            // L-2 (optional, taken): more single-clause controls.
            ['P-26f the marker unit test lacks stockRowsVisible(', ['tests' => [$MARKER_TEST => $swap($T[$MARKER_TEST], 'stockRowsVisible(c); ', '')]], ['e']],
            ["P-27j the gate test lacks 'G-47 gate (i)' and 'G-47 gate (ii)'", ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], " it('G-47 gate (i)'); it('G-47 gate (ii)');", '')]], ['d']],
            ['P-27k the gate test mocks the generated surface', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.mock('@/generated/api-surface.server', () => ({}));"]], ['d']],
            ['P-27l the gate test mocks the marker with vi.doMock', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.doMock('@/lib/stock/marker', () => ({ stockRowMarker: () => null }));"]], ['d']],
            ['P-28e copy/stock.ts lacks the quarantine key', ['sources' => [$COPY => $swap($S[$COPY], "  quarantine: 'Quarantine',\n", '')]], ['f']],
            // ST-2a2 (stock-st2-a4-recommendation.md R1.5): (a4) reaches every entry file; routes, metadata and instrumentation fall under (b).
            ['P-39 an item layout reaches the row loader', ['sources' => ['app/(app)/items/[id]/layout.tsx' => $LV]], ['a4.a2', 'a4.a3']],
            ['P-39b an item not-found file reaches the row loader', ['sources' => ['app/(app)/items/[id]/not-found.tsx' => $LV]], ['a4.a2', 'a4.a3']],
            ['P-39c an item error file (a client file) reaches the row loader', ['sources' => ['app/(app)/items/[id]/error.tsx' => "'use client';\n".$LV]], ['a4.a1', 'a4.a2', 'a4.a3']],
            ['P-39d a route handler reaches the row loader', ['sources' => ['app/bff/stock-rows/route.ts' => $LV]], ['b']],
            [
                'P-39d2 a route handler that gates and marks still reaches the row loader',
                ['sources' => [
                    'app/bff/stock-rows/route.ts' => "import { stockRowsVisible } from '@/lib/stock/visibility';\nimport { stockRowMarker } from '@/lib/stock/marker';\nimport { loadStockForItem } from '@/lib/stock/levels';\nif (stockRowsVisible(codes)) return rows.map((r) => ({ r, m: stockRowMarker(r, inputs) }));",
                ]],
                ['b'],
            ],
            ['P-39e an item stock panel the item page imports', ['sources' => ['app/(app)/items/[id]/StockPanel.tsx' => $LV, $ITEM => $S[$ITEM]."\nimport { StockPanel } from './StockPanel';"]], ['a4.a3']],
            ['P-39f a layout in the stock folder reaches the row loader', ['sources' => ['app/(app)/stock/layout.tsx' => $LV]], ['a4.a2', 'a4.a3']],
            ['P-39g a code file under app/ that nothing imports reaches the row loader', ['sources' => ['app/(app)/items/unused.ts' => $LV]], ['a4.a2', 'a4.a3']],
            ['P-39h as P-39e, imported by an @/ path', ['sources' => ['app/(app)/items/[id]/StockPanel.tsx' => $LV, $ITEM => $S[$ITEM]."\nimport { StockPanel } from '@/app/(app)/items/[id]/StockPanel';"]], ['a4.a3']],
            ['P-39i P-1 with its lines pinned (no a4 line for the stock page)', ['sources' => [$PAGE => $swap($S[$PAGE], ' if (!stockRowsVisible(codes)) withhold();', '')]], ['a2']],
            [
                'P-39j as P-39e, and the panel imports a type from the item page (a cycle)',
                ['sources' => ['app/(app)/items/[id]/StockPanel.tsx' => "import type { ItemPageProps } from './page';\n".$LV, $ITEM => $S[$ITEM]."\nimport { StockPanel } from './StockPanel';"]],
                ['a4.a3'],
            ],
            [
                'P-39k the item page reads stock rows, and the stock page imports a type from it',
                ['sources' => [
                    $ITEM => "import { loadStockForItem } from '@/lib/stock/levels';\nconst rows = await loadStockForItem(read, id);",
                    $PAGE => $S[$PAGE]."\nimport type { Props } from '@/app/(app)/items/[id]/page';",
                ]],
                ['a4.a2', 'a4.a3'],
            ],
            ['P-39l an instrumentation file reaches the row loader', ['sources' => ['instrumentation-client.ts' => "import { loadStockForItem } from '@/lib/stock/levels';"]], ['b']],
            // ST-2a3 (stock-st2a2-commit-red.md L-2, L-3, L-5): the private-folder exclusion, the server instrumentation arm and the order inside (b).
            ['P-39l2 a server instrumentation file reaches the row loader', ['sources' => ['instrumentation.ts' => "import { loadStockForItem } from '@/lib/stock/levels';"]], ['b']],
            ['P-39m an unimported file in a private folder reaches the row loader', ['sources' => ['app/(app)/items/_wip/x.ts' => $LV]], []],
            [
                'P-39n a route handler and an instrumentation file both reach the row loader',
                ['sources' => ['app/bff/stock-rows/route.ts' => $LV, 'instrumentation-client.ts' => "import { loadStockForItem } from '@/lib/stock/levels';"]],
                ['b'],
            ],
            // ST-2a3 amend (stock-st2a3-commit-red.md L-A…L-D): half (ii)'s "no other key", the .js arms, the private-segment shape,
            // and order and "first row file" inside both (b) branches. Keep the source keys in this insertion order (P-39l3 needs it).
            ['P-39o a code file under app/ that imports itself, and nothing else imports, reaches the row loader', ['sources' => ['app/(app)/items/Self.ts' => "import { me } from './Self';\n".$LV]], ['a4.a2', 'a4.a3']],
            ['P-39p a .js layout and a .js instrumentation file reach the row loader', ['sources' => ['app/(app)/items/[id]/layout.js' => $LV, 'instrumentation.js' => "import { loadStockForItem } from '@/lib/stock/levels';"]], ['a4.a2', 'a4.a3', 'b']],
            ['P-39m2 a page in a private folder and a file whose name starts with _ reach the row loader', ['sources' => ['app/(app)/items/_wip/page.tsx' => $LV, 'app/(app)/items/_x.ts' => $LV]], []],
            [
                'P-39l3 both instrumentation files reach row files, and the server one reaches a second row file first',
                ['sources' => [
                    'instrumentation.ts' => "import { loadStockForItem } from '@/lib/stock/levels';\nimport { r } from '@/app/(app)/stock/source';",
                    'app/(app)/stock/source.ts' => "export const r = read('ListStockLevels');",
                    'instrumentation-client.ts' => "import { loadStockForItem } from '@/lib/stock/levels';",
                ]],
                ['b'],
            ],
            [
                'P-39d3 two route handlers reach row files, and the first reaches a second row file first',
                ['sources' => [
                    'app/bff/a/route.ts' => "import { loadStockForItem } from '@/lib/stock/levels';\nimport { r } from '@/app/(app)/stock/source';",
                    'app/(app)/stock/source.ts' => "export const r = read('ListStockLevels');",
                    'app/bff/b/route.ts' => $LV,
                ]],
                ['b'],
            ],
            // BK-45 build review L-4 / R-3 (owed to both twins): (a3) admits "F = the page" on purpose, so an entry outside the stock
            // folder that calls the gate and the marker itself owes nothing more. Plant: drop `$reached === $file ||` from (a3) → red.
            [
                'P-39q an entry outside the stock folder that calls the gate and the marker itself reaches the row loader',
                ['sources' => [
                    'app/(app)/items/[id]/layout.tsx' => "import { stockRowsVisible } from '@/lib/stock/visibility';\nimport { stockRowMarker } from '@/lib/stock/marker';\n".$LV."\nif (stockRowsVisible(codes)) rows.map((r) => stockRowMarker(r, inputs));\nelse rows.map((r) => servedRowMarker(r));",
                ]],
                [],
            ],
            // M-1: defect text and order are pinned (exact lines below).
            [
                'P-40 four changes at once: two pages reach row files, two components and a shared file name the read',
                ['sources' => [
                    $LOAD => $S[$LOAD]."\nread('ListStockLevels');",
                    'components/StockPanel.tsx' => "read('ListStockLevels')",
                    'components/stock/StockPanel.tsx' => "read('ListStockLevels')",
                    $ITEM => $swap($S[$ITEM], 'const canSeeStock = stockRowsVisible(codes);', "import { loadStockForItem } from '@/lib/stock/levels';\nconst canSeeStock = true;"),
                ]],
                ['a4.a2', 'a4.a3', 'b'],
            ],
            // D-4 (BK-45 Amendment 1): the exports text strips ASCII whitespace only, so a leading U+00A0 is kept.
            ['P-41 the gate helper exports a line that starts with U+00A0', ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nexport \u{00A0}const y = 2;"]], ['c1']],
            ["P-41b the gate helper exports a line wrapped in ASCII \v \f \t", ['sources' => [$VISIBILITY => $S[$VISIBILITY]."\nexport \v\f const z = 3; \f\t"]], ['c1']],
            // The rows by item only: one control per clause it added.
            ['P-42a no servedRowMarker call is reached', ['sources' => [$PAGE => $swap($S[$PAGE], ' rows.map((row) => servedRowMarker(row));', '')]], ['a3']],
            ['P-42b the gate helper lacks stockByItemVisible', ['sources' => [$VISIBILITY => $swap($S[$VISIBILITY], "\nexport function stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }", '')]], ['c1']],
            ['P-42c stockByItemVisible asks no gate', ['sources' => [$VISIBILITY => $swap($S[$VISIBILITY], "stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }", 'stockByItemVisible(codes) { return true; }')]], ['c1']],
            ['P-42d marker.ts lacks servedRowMarker', ['sources' => [$MARKER => $swap($S[$MARKER], "\nexport function servedRowMarker(row) { return y; }", '')]], ['c2']],
            ["P-42e the gate test lacks 'G-47 gate (iv)'", ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], " it('G-47 gate (iv)');", '')]], ['d']],
            ['P-42f the gate test lacks the by-item precondition', ['tests' => [$GATE_TEST => $swap($T[$GATE_TEST], ' expect(stockByItemVisible(BUYER)).toBe(true);', '')]], ['d']],
            ['P-42g the marker unit test lacks servedRowMarker(', ['tests' => [$MARKER_TEST => $swap($T[$MARKER_TEST], ' servedRowMarker(r);', '')]], ['e']],
            ['P-42h the gate test spies on stockByItemVisible', ['tests' => [$GATE_TEST => $T[$GATE_TEST]."\nvi.spyOn(visibility, 'stockByItemVisible');"]], ['d']],
            ['P-42i the marker unit test spies on servedRowMarker', ['tests' => [$MARKER_TEST => $T[$MARKER_TEST]."\nvi.spyOn(marker, 'servedRowMarker');"]], ['e']],
            ['P-42j the locations gate moves from stockRowsVisible to stockByItemVisible', ['sources' => [$VISIBILITY => $swap(
                $swap($S[$VISIBILITY], " && viewerMay('ListStorageLocations', codes)", ''),
                "stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }",
                "stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes) && viewerMay('ListStorageLocations', codes); }",
            )]], ['c1']],
        ];
        $expected = [];
        $verdicts = [];
        foreach ($controls as [$name, $change, $letters]) {
            [$p, $s, $c, $t] = $tree($change);
            sort($letters, \SORT_STRING);
            $expected[$name] = $letters;
            $verdicts[$name] = self::stockRuleLetters(self::stockRowDefects($p, $s, $c, $t));
        }
        self::assertSame($expected, $verdicts,
            'A planted control gave other rule letters than the frontend twin asserts for it, so C1′ here and there are no '
            .'longer the same rule. Each control is one change to the honest tree H (stock-st2-plan.md §5.6).');
        $ids = array_map(static fn (array $control): string => explode(' ', $control[0])[0], $controls);
        self::assertSame(\count($ids), \count(array_unique($ids)), 'Two planted controls share an id.');

        // M-1, ST-2a2 and ST-2a3: exact defect lines, in order, for P-20, P-29, P-38, P-39d, P-39d2, P-39d3, P-39e, P-39h…P-39l,
        // P-39l2, P-39l3, P-39n, P-39o, P-40, P-41 and P-41b -- the text and order the frontend twin pins.
        $B_TEXT = 'names the stock read outside the stock-on-hand files; keep it out of the shared stock files (lib/api/stock.ts, '
            .'lib/stock/load.ts, copy/stock.ts), whose importers include the movement pages, and name it only in lib/stock/levels.ts '
            .'or under app/(app)/stock/';
        $A2_TEXT = 'must call stockRowsVisible( itself, imported from lib/stock/visibility';
        $A3_TEXT = 'does not reach a call of stockRowMarker( and one of servedRowMarker( (both imported from lib/stock/marker) under app/(app)/stock/';
        $GATE_ONLY = 'the gate helper holds the gate only';
        $P39D_LINE = '[b] src/app/bff/stock-rows/route.ts is a route handler or metadata route that reaches the row file src/lib/stock/levels.ts; no route serves stock rows';
        $P39E_LINE = '[a4.a3] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and '.$A3_TEXT;
        $P39L_LINE = '[b] src/instrumentation-client.ts is an instrumentation file that reaches the row file src/lib/stock/levels.ts; no route serves stock rows';
        $exactLines = [
            'P-20' => [
                "[c1] src/lib/stock/visibility.ts is missing viewerMay('ListStockLevels',; ".$GATE_ONLY,
                "[c1] src/lib/stock/visibility.ts is missing viewerMay('ListStorageLocations',; ".$GATE_ONLY,
                "[c1] src/lib/stock/visibility.ts is missing viewerMay('GetWarehouse',; ".$GATE_ONLY,
                "[c1] src/lib/stock/visibility.ts is missing viewerMay('ListWarehouses',; ".$GATE_ONLY,
                "[c1] src/lib/stock/visibility.ts is missing viewerMay('ListStockLevels', in stockByItemVisible; ".$GATE_ONLY,
                '[c1] src/lib/stock/visibility.ts names ListStockLevels outside a viewerMay( gate; '.$GATE_ONLY,
            ],
            'P-29' => [
                '[a0] the stock trigger is true but no page at /stock exists, so nothing can be checked (fail closed)',
                '[c1] src/lib/stock/visibility.ts is absent; '.$GATE_ONLY,
                '[c2] src/lib/stock/marker.ts is absent; the row marker is pure',
                '[d] frontend/test/wired/stock-gate.test.ts is absent',
                '[e] frontend/test/stock/marker.test.ts is absent',
                '[f] src/copy/stock.ts lacks export const STOCK_LOCATION_MARKER',
            ],
            'P-40' => [
                '[a4.a2] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and '.$A2_TEXT,
                '[a4.a3] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and '.$A3_TEXT,
                '[a4.a2] src/app/(app)/stock-movements/page.tsx reaches the row file src/lib/stock/load.ts and '.$A2_TEXT,
                '[a4.a3] src/app/(app)/stock-movements/page.tsx reaches the row file src/lib/stock/load.ts and '.$A3_TEXT,
                '[b] src/components/StockPanel.tsx '.$B_TEXT,
                '[b] src/components/stock/StockPanel.tsx '.$B_TEXT,
                '[b] src/lib/stock/load.ts '.$B_TEXT,
            ],
            'P-41' => ["[c1] src/lib/stock/visibility.ts exports '\u{00A0}const y = 2;'; ".$GATE_ONLY],
            'P-41b' => ["[c1] src/lib/stock/visibility.ts exports 'const z = 3;'; ".$GATE_ONLY],
            'P-39d' => [$P39D_LINE],
            'P-39d2' => [$P39D_LINE],
            'P-39e' => [$P39E_LINE],
            'P-39h' => [$P39E_LINE],
            'P-39i' => ['[a2] src/app/(app)/stock/page.tsx must call stockRowsVisible( itself, imported from lib/stock/visibility'],
            'P-39j' => [$P39E_LINE],
            'P-39k' => [
                '[a4.a2] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and '.$A2_TEXT,
                '[a4.a3] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and '.$A3_TEXT,
            ],
            'P-39l' => [$P39L_LINE],
            // ST-2a3 (stock-st2a2-commit-red.md L-1, L-3, L-5): an entry that is itself a row file prints both (b) lines; the
            // server instrumentation arm; branch 1 (routes) before branch 2 (instrumentation).
            'P-38' => [
                '[b] src/app/(app)/stock/rows/route.ts is a route handler or server action naming the stock read; no route serves stock rows',
                '[b] src/app/(app)/stock/rows/route.ts is a route handler or metadata route that reaches the row file src/app/(app)/stock/rows/route.ts; no route serves stock rows',
            ],
            'P-39l2' => ['[b] src/instrumentation.ts is an instrumentation file that reaches the row file src/lib/stock/levels.ts; no route serves stock rows'],
            'P-39n' => [$P39D_LINE, $P39L_LINE],
            // ST-2a3 amend (stock-st2a3-commit-red.md L-A, L-D).
            'P-39o' => [
                '[a4.a2] src/app/(app)/items/Self.ts reaches the row file src/lib/stock/levels.ts and '.$A2_TEXT,
                '[a4.a3] src/app/(app)/items/Self.ts reaches the row file src/lib/stock/levels.ts and '.$A3_TEXT,
            ],
            'P-39l3' => [
                $P39L_LINE,
                '[b] src/instrumentation.ts is an instrumentation file that reaches the row file src/app/(app)/stock/source.ts; no route serves stock rows',
            ],
            'P-39d3' => [
                '[b] src/app/bff/a/route.ts is a route handler or metadata route that reaches the row file src/app/(app)/stock/source.ts; no route serves stock rows',
                '[b] src/app/bff/b/route.ts is a route handler or metadata route that reaches the row file src/lib/stock/levels.ts; no route serves stock rows',
            ],
        ];
        foreach ($exactLines as $id => $lines) {
            $found = array_values(array_filter($controls, static fn (array $control): bool => explode(' ', $control[0])[0] === $id));
            self::assertCount(1, $found, \sprintf('%s is not among the planted controls.', $id));
            [$p, $s, $c, $t] = $tree($found[0][1]);
            self::assertSame($lines, self::stockRowDefects($p, $s, $c, $t), \sprintf('%s: the exact defect lines, in order.', $id));
        }

        // P-13 and P-14 (assertions on P-0): the movement pages carry no obligation, and the item page, which imports the
        // gate helper for its link, owes nothing (helper files are not row files).
        [$hp, $hs, $hc, $ht] = $tree();
        $honest = self::stockRowDefects($hp, $hs, $hc, $ht);
        self::assertSame([], array_values(array_filter($honest, static fn (string $line): bool => str_contains($line, 'stock-movements/page.tsx'))), 'P-13');
        self::assertSame([], array_values(array_filter($honest, static fn (string $line): bool => str_contains($line, 'items/[id]/page.tsx'))), 'P-14');
        // Positive controls: H makes the trigger true, so P-0's empty set is C1′ holding, not the rules switched off; and
        // the test files are passed apart from the sources (rules (d)/(e) read them by fixed path, never from src).
        self::assertNotSame([], self::stockRowTriggers($hp, $hs, $hc), 'P-0: the honest tree does not make the trigger true.');
        self::assertSame([], array_values(array_filter(array_keys($hs), static fn (string $file): bool => str_starts_with($file, 'test/'))),
            'H carries a test file among its sources.');

        self::assertSame([
            'the frontend serves a page at /stock (src/app/(app)/stock/page.tsx)',
            'src/components/A.tsx names ListStockLevels outside src/generated/',
            'src/lib/x.ts names the stock path (/api/v1/stock or /bff/api/stock) outside src/generated/',
            'scripts/api-surface.client-ops.json wires ListStockLevels for the browser',
        ], self::stockRowTriggers(['(app)/stock/page.tsx'], ['lib/x.ts' => "'/bff/api/stock'", 'components/A.tsx' => 'ListStockLevels'], ['ListStockLevels']),
            'Planted control: the trigger lines for a four-reason tree are not the exact lines, in order, that a red run prints.');

        // Real tree.
        ['pages' => $pages, 'sources' => $sources] = self::frontendTree();
        $generated = array_filter($sources, static fn (string $text, string $path): bool => str_starts_with($path, 'generated/')
            && 1 === preg_match(self::STOCK_OPERATION_TOKEN, $text) && 1 === preg_match(self::STOCK_PATH_TOKEN, $text), \ARRAY_FILTER_USE_BOTH);
        self::assertNotSame([], $generated,
            'Positive control: frontend/src/generated/ no longer names ListStockLevels and its path, so excluding it proves '
            .'nothing about where the boundary is. Re-derive the tokens or the folder.');
        self::assertSame(1, preg_match_all(self::STOCK_NAV_ENTRY, $sources[self::STOCK_NAV_FILE] ?? ''), \sprintf(
            '%s does not hold the navigation entry `operation: \'ListStockLevels\'` exactly once. The exclusion below removes '
            .'that shape from that file only, on the premise that the nav map renders nothing but built links; it has '
            .'moved or changed shape, so re-derive the exclusion before trusting it.', 'frontend/src/'.self::STOCK_NAV_FILE));
        $opsFile = \dirname(__DIR__, 3).'/frontend/'.self::CLIENT_OPS_FILE;
        self::assertFileExists($opsFile, 'Positive control: the client wiring list moved, so trigger (d) reads nothing.');
        $clientOps = json_decode((string) file_get_contents($opsFile), true);
        self::assertIsArray($clientOps, 'Positive control: the client wiring list is not a JSON list, so trigger (d) reads nothing.');
        self::assertContains('ListUsers', $clientOps, 'Positive control: the client wiring list no longer holds ListUsers, so it is not the list trigger (d) means.');

        // Row-shape control: the row's marks are `place_status`, three booleans, and nothing is added to the location reference.
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));
        $row = self::stockRowSchema($spec);
        $shape = static function (array $schema): array {
            $names = array_map('strval', array_keys((array) ($schema['properties'] ?? [])));
            sort($names);

            return $names;
        };
        $rowShape = "The stock row (ListStockLevels' items) or a reference it shares with the movement rows changed shape. The web\n"
            ."app marks a row from place_status, which is exactly three required booleans, and the location reference stays\n"
            ."{id, code}: a mark or a kind there would reach every movement reader. Dropping or loosening a mark reopens G-47\n"
            ."(docs/RESIDUAL_GAPS.md). Otherwise update the expected shape with a stated reason, in both twins.";
        self::assertSame(['id', 'inventory_item', 'place_status', 'qty_on_hand', 'storage_location', 'unit_of_measure_code', 'version', 'warehouse'], $shape($row), $rowShape);
        $placeStatus = self::resolveRef($spec, (array) ($row['properties']['place_status'] ?? []));
        self::assertSame('object', $placeStatus['type'] ?? null, $rowShape); // never null
        self::assertSame(['location_archived', 'quarantine', 'warehouse_archived'], $shape($placeStatus), $rowShape);
        self::assertSame(['boolean', 'boolean', 'boolean'], array_values(array_map(static fn (mixed $p): mixed => ((array) $p)['type'] ?? null, (array) $placeStatus['properties'])), $rowShape);
        $marksRequired = (array) ($placeStatus['required'] ?? []);
        sort($marksRequired);
        self::assertSame(['location_archived', 'quarantine', 'warehouse_archived'], $marksRequired, $rowShape);
        self::assertContains('place_status', (array) ($row['required'] ?? []), $rowShape);
        self::assertSame(['code', 'id'], $shape(self::resolveRef($spec, (array) ($row['properties']['storage_location'] ?? []))), $rowShape);
        $movement = (array) ($spec['components']['schemas']['StockMovement'] ?? []);
        self::assertSame(['code', 'id'], $shape(self::resolveRef($spec, (array) ($movement['properties']['storage_location'] ?? []))), $rowShape);
        self::assertSame(['id', 'name'], $shape(self::resolveRef($spec, (array) ($row['properties']['warehouse'] ?? []))), $rowShape);

        // Real-tree controls for the entry set (BK-45 Amendment 2 step 5): both halves see real files, and every
        // unimported entry is a Next convention.
        ['named' => $named, 'unimported' => $unimported] = self::stockEntryHalves($sources);
        // 1. Half (i) holds these six (a floor, not a list).
        foreach (['app/layout.tsx', 'app/not-found.tsx', 'app/error.tsx', 'app/(app)/items/[id]/page.tsx', 'app/(app)/items/[id]/not-found.tsx', 'app/bff/session/route.ts'] as $file) {
            self::assertContains($file, $named, \sprintf(
                "Positive control: src/%s is not among the entry files named by a Next convention, so half (i) of (a4)'s "
                .'entry set reads less than it should.', $file));
        }
        // 2. Half (ii) is not vacuous: an imported file is out of it, a file nothing imports is in it.
        self::assertArrayHasKey('app/(app)/items/[id]/ItemPage.tsx', $sources,
            'Positive control: src/app/(app)/items/[id]/ItemPage.tsx is gone; pick another imported app file for this control.');
        // BK-45 commit RED RM-4: a negative control on half (i).
        self::assertNotContains('app/(app)/items/[id]/ItemPage.tsx', $named,
            'src/app/(app)/items/[id]/ItemPage.tsx is not named by a Next convention, yet half (i) of the entry set holds it: '
            .'the name test admits non-convention files.');
        self::assertNotContains('app/(app)/items/[id]/ItemPage.tsx', $unimported,
            'src/app/(app)/items/[id]/ItemPage.tsx is imported by its page, yet half (ii) of the entry set counts it as '
            .'imported by nothing: the reverse pass is broken.');
        self::assertContains('app/layout.tsx', $unimported,
            'Positive control: src/app/layout.tsx is imported by nothing, yet half (ii) of the entry set does not hold it: '
            .'the reverse pass sees imports that are not there.');
        // 3. Entries only half (ii) finds: a dead code file under src/app, or a Next convention newer than NEXT_ENTRY_NAMES.
        self::assertSame([], array_values(array_diff($unimported, $named)),
            'A code file under src/app is imported by nothing and is not named by a Next convention. Delete it if it is '
            ."dead; if it is a Next convention, add its name to NEXT_ENTRY_NAMES (and the frontend twin's), or add it here "
            .'with a reason.');

        $message = "Every stock row on screen carries its text badge (Quarantine / Archived). A viewer holding storage_location.view\n"
            ."and warehouse.view sees rows by location or by item, marked from the location and warehouse reads. Anyone else\n"
            ."holding stock_level.view sees rows by item only, marked from the row's own place_status.\n"
            ."\n"
            ."FAIL CLOSED: a row whose marker reads did not all load, whose bin is in neither loaded location list, or\n"
            ."whose warehouse was not read, is never shown as pickable ('Status unknown'). A row without a valid\n"
            ."place_status fails the whole read.\n"
            ."\n"
            ."While the trigger holds, this check requires: (a) every page at /stock, and every other page, layout,\n"
            ."template, loading, error, not-found or default file, or any file under src/app that nothing imports, whose\n"
            ."imports reach a file naming the stock read (the two helper files do not count), is a server file that\n"
            ."calls stockRowsVisible( itself (from lib/stock/visibility) and reaches a call of stockRowMarker( and one of\n"
            ."servedRowMarker( (both from lib/stock/marker) under app/(app)/stock/; a page at /stock exists; (b) the stock\n"
            ."read is named only in lib/stock/levels.ts, under app/(app)/stock/ (never in a route handler or server action),\n"
            ."or in the gate helper, and no route handler, metadata route or instrumentation file reaches it; (c)\n"
            ."lib/stock/visibility.ts spells the gates of ListStockLevels, ListStorageLocations, GetWarehouse and\n"
            ."ListWarehouses, and ListStockLevels' own again in stockByItemVisible, holds nothing else, and is the only\n"
            ."lib/stock file reading the contract; lib/stock/marker.ts is pure and exports stockRowMarker and\n"
            ."servedRowMarker; (d) frontend/test/wired/stock-gate.test.ts and (e) frontend/test/stock/marker.test.ts exist,\n"
            ."name their cases and preconditions (stockByItemVisible and servedRowMarker( among them), and mock or spy on\n"
            ."none of the helpers, the contract reader or the generated surface; (f) copy/stock.ts holds\n"
            ."STOCK_LOCATION_MARKER and the /stock files use it.\n"
            ."\n"
            ."This check proves PRESENCE, not behaviour. A page that calls the helpers and shows rows anyway passes it;\n"
            ."only an honest gate test catches that. A commit that builds the screen or changes who sees its rows checks\n"
            ."these ten by hand and says so:\n"
            ."  1. rows render to a viewer without both codes only by item, each with the badge its own place_status gives,\n"
            ."     and without Count, Move or a link to a location;\n"
            ."  2. for a viewer holding both codes, the badge uses all three inputs: kind = quarantine, the bin's\n"
            ."     archived_at, the warehouse's archived_at;\n"
            ."  3. for a viewer holding both codes, fail closed: a row whose marker reads did not all load, whose bin is in\n"
            ."     neither loaded location list, or whose warehouse was not read, is shown as Status unknown, never unmarked;\n"
            ."  4. the badge is text, never colour only;\n"
            ."  5. IA.md H-3a's hint stays under qty_on_hand (on /stock: the line directly above the table, tied to the\n"
            ."     On hand column header);\n"
            ."  6. for a viewer holding both codes, an item-scoped view covers every warehouse its rows name;\n"
            ."  7. the server-side first render, generateMetadata included, applies the same gate as the browser re-read; a\n"
            ."     viewer without both codes causes no location or warehouse read, in generateMetadata either, because each\n"
            ."     refusal is recorded against them;\n"
            ."  8. every input is read with the viewer's own session, and none is cached across viewers (no unstable_cache,\n"
            ."     'use cache' or module-level memo around a stock loader; React's per-request cache() is allowed, it is\n"
            ."     not a cross-viewer cache);\n"
            ."  9. no BFF route serves the joined value;\n"
            ." 10. no Ask path carries it, and the web app offers no Export on /stock.\n"
            ."G-47 closed with this rule. Removing the badge, or this check, reopens it.";

        // (d), (e): the two tests are read by fixed path from frontend/, and only while the trigger holds.
        $due = [] !== self::stockRowTriggers($pages, $sources, $clientOps);
        $tests = [];
        foreach ([self::STOCK_GATE_TEST, self::STOCK_MARKER_TEST] as $path) {
            $full = \dirname(__DIR__, 3).'/frontend/'.$path;
            $tests[$path] = $due && is_file($full) ? (string) file_get_contents($full) : null;
        }
        $defects = self::stockRowDefects($pages, $sources, $clientOps, $tests);
        self::assertSame([], $defects, "  ".implode("\n  ", $defects)."\n\n".$message);

        // Stock ST-2 (stock-st2-plan.md §5.6, stock-st2-red.md L-1): the "trigger is still false" control was removed in the
        // merge that brought the stock-on-hand screen (ST-2b) to main, after that screen's commit made the ten hand checks
        // (recorded in its commit message). In its place, the exact trigger lines, re-derived from the real tree and copied
        // from the frontend twin: any new file naming the stock read is a deliberate edit of this pin, in both twins.
        self::assertSame([
            'the frontend serves a page at /stock (src/app/(app)/stock/page.tsx)',
            'src/app/(app)/stock/StockStates.tsx names ListStockLevels outside src/generated/',
            'src/app/(app)/stock/page.tsx names ListStockLevels outside src/generated/',
            'src/lib/stock/levels.ts names ListStockLevels outside src/generated/',
            'src/lib/stock/visibility.ts names ListStockLevels outside src/generated/',
            'scripts/api-surface.client-ops.json wires ListStockLevels for the browser',
        ], self::stockRowTriggers($pages, $sources, $clientOps), $message);
        // Positive controls: the real helpers and the two tests are found, and are not empty.
        foreach (self::STOCK_HELPERS as $helper) {
            self::assertNotSame('', (string) ($sources[$helper] ?? ''), \sprintf('src/%s is missing or empty', $helper));
        }
        foreach ([self::STOCK_GATE_TEST, self::STOCK_MARKER_TEST] as $path) {
            self::assertNotSame('', (string) ($tests[$path] ?? ''), \sprintf('frontend/%s is missing or empty', $path));
        }
    }

    /**
     * **G-47's file-name lists and name strip, pinned** (BK-45 Amendment 3 items 1, 2 and 7; the frontend twin's
     * `stock-st2a2-commit-red.md` M-1 and L-4, and review plant O-6). An edit to either list inside this twin goes red here;
     * the frontend twin pins the same literals. The name strip removes one final `.ts`, `.tsx`, `.js` or `.jsx`, and only
     * that; and a file under `app/` with any of the four extensions is an app-code file (dropping one would let such a
     * file escape (a4) with no other test going red).
     */
    #[Test]
    public function theStockRowFileNameListsAndTheNameStripArePinned(): void
    {
        self::assertSame(
            ['page', 'layout', 'template', 'loading', 'error', 'global-error', 'not-found', 'global-not-found', 'forbidden', 'unauthorized', 'default', 'route', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest'],
            self::NEXT_ENTRY_NAMES,
            "NEXT_ENTRY_NAMES changed. Change the frontend twin's list (frontend/test/architecture.test.ts) to the same names, in the same order, in the same step, then move this pin.");
        self::assertSame(
            ['route', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest'],
            self::NEXT_ROUTE_NAMES,
            "NEXT_ROUTE_NAMES changed. Change the frontend twin's list (frontend/test/architecture.test.ts) to the same names, in the same order, in the same step, then move this pin.");
        self::assertSame([], array_values(array_diff(self::NEXT_ROUTE_NAMES, self::NEXT_ENTRY_NAMES)),
            'A name in NEXT_ROUTE_NAMES is missing from NEXT_ENTRY_NAMES, so a route or metadata file of that name is an entry only while nothing imports it, and (b) misses it once something does. Add it to NEXT_ENTRY_NAMES here and in the frontend twin\'s list (frontend/test/architecture.test.ts) in the same step.');
        // L-4: the strip removes one final .ts, .tsx, .js or .jsx, and only that.
        self::assertSame(['layout', 'layout', 'layout', 'layout'],
            array_map(self::stockFileName(...), ['app/a/layout.ts', 'app/a/layout.tsx', 'app/a/layout.js', 'app/a/layout.jsx']));
        self::assertSame('page.test', self::stockFileName('app/a/page.test.tsx'));
        // BK-45 commit RED RM-1: a bare name (no folder) strips the same way.
        self::assertSame('page.test', self::stockFileName('page.test.tsx'));
        // O-6: every one of the four extensions makes a file under app/ an app-code file.
        self::assertSame([true, true, true, true],
            array_map(self::isAppCodeFile(...), ['app/a/x.ts', 'app/a/x.tsx', 'app/a/x.js', 'app/a/x.jsx']),
            'A .ts, .tsx, .js or .jsx file under app/ is no longer an app-code file, so it would escape (a4).');
    }

    /** G-47 trigger (b): the stock read's operationId. */
    private const STOCK_OPERATION_TOKEN = '/\bListStockLevels\b/';

    /** G-47 trigger (c): the stock path the server (`/api/v1/stock`) or the browser (`/bff/api/stock`) uses. */
    private const STOCK_PATH_TOKEN = '~(?:/api/v1|/bff/api)/stock(?![-A-Za-z0-9_])~';

    /** The one navigation-map entry excluded from (b), in {@see self::STOCK_NAV_FILE} only. */
    private const STOCK_NAV_ENTRY = "/operation:\\s*'ListStockLevels'/";

    private const STOCK_NAV_FILE = 'lib/navigation.ts';

    /** G-47 trigger (d), relative to `frontend/`. */
    private const CLIENT_OPS_FILE = 'scripts/api-surface.client-ops.json';

    /** C1′ (stock-st2-plan.md §5.3): the two helper files. A closed class ((c1), (c2)); never row files. Relative to `src`. */
    private const STOCK_HELPER_VISIBILITY = 'lib/stock/visibility.ts';

    private const STOCK_HELPER_MARKER = 'lib/stock/marker.ts';

    private const STOCK_HELPERS = [self::STOCK_HELPER_VISIBILITY, self::STOCK_HELPER_MARKER];

    /** The row homes: the stock-on-hand route folder (the trailing slash keeps `app/(app)/stock-movements/` out) and one loader file. */
    private const STOCK_ROW_DIR = 'app/(app)/stock/';

    private const STOCK_ROW_LIB = 'lib/stock/levels.ts';

    /** (d) and (e): the two mandatory tests, relative to `frontend/`, read by fixed path only while the trigger holds. */
    private const STOCK_GATE_TEST = 'test/wired/stock-gate.test.ts';

    private const STOCK_MARKER_TEST = 'test/stock/marker.test.ts';

    /** (f): C2, the badge copy key. */
    private const STOCK_COPY_FILE = 'copy/stock.ts';

    private const STOCK_COPY_EXPORT = 'export const STOCK_LOCATION_MARKER';

    private const STOCK_COPY_KEYS = ['quarantine', 'archived', 'unknown'];

    /** The house forms `} as const;` and `} as const satisfies …;`. No match is a defect, never "to the end of the file". */
    private const STOCK_COPY_CLOSE = '/\n\}(?:\s+as\s+const)?(?:\s+satisfies\s+[^;\n]+)?;/';

    private const STOCK_COPY_USE = '/\bSTOCK_LOCATION_MARKER\b/';

    /** (a2), (a3): the call shapes. A name alone (an import, a type) is not a call. */
    private const STOCK_GATE_CALL = '/\bstockRowsVisible\s*\(/';

    /** Both markers: one for a viewer who may see locations and warehouses, one for everyone else. */
    private const STOCK_MARKER_CALLS = ['/\bstockRowMarker\s*\(/', '/\bservedRowMarker\s*\(/'];

    /** (c1): what the gate helper must spell, each call written out (a list or a loop over names does not count). */
    private const STOCK_VISIBILITY_MUST = [
        'export function stockRowsVisible' => '/export function stockRowsVisible\b/',
        "viewerMay('ListStockLevels'," => '/export function stockRowsVisible\b[^}]*viewerMay\(\s*\'ListStockLevels\'\s*,/',
        "viewerMay('ListStorageLocations'," => '/export function stockRowsVisible\b[^}]*viewerMay\(\s*\'ListStorageLocations\'\s*,/',
        "viewerMay('GetWarehouse'," => '/export function stockRowsVisible\b[^}]*viewerMay\(\s*\'GetWarehouse\'\s*,/',
        "viewerMay('ListWarehouses'," => '/export function stockRowsVisible\b[^}]*viewerMay\(\s*\'ListWarehouses\'\s*,/',
        "viewerMay('ListStockLevels', in stockByItemVisible" => '/export function stockByItemVisible\b[^}]*viewerMay\(\s*\'ListStockLevels\'\s*,/',
    ];

    private const STOCK_VISIBILITY_IMPORTS = ['../bff/surface', '@/lib/bff/surface'];

    private const STOCK_VISIBILITY_EXPORT = '/\bexport\b/';

    /** What must follow every `export` in the gate helper. */
    private const STOCK_VISIBILITY_EXPORTS = '/^\s+(?:async\s+)?function\s+(?:stockRowsVisible|stockByItemVisible|missingMarkerCodes)\b/';

    private const STOCK_VISIBILITY_GATED_READ = '/viewerMay\(\s*\'ListStockLevels\'\s*,/';

    /** (c2): the marker is pure. What it may never name, and what it may import. */
    private const STOCK_MARKER_EXPORTS = [
        'export function stockRowMarker' => '/export function stockRowMarker\b/',
        'export function servedRowMarker' => '/export function servedRowMarker\b/',
    ];

    private const STOCK_MARKER_FORBIDDEN = [
        'viewerMay' => '/\bviewerMay\b/',
        'stockRowsVisible' => '/\bstockRowsVisible\b/',
        'ListStockLevels' => '/\bListStockLevels\b/',
        'fetch(' => '/\bfetch\s*\(/',
        'require(' => '/\brequire\s*\(/',
        'read(' => '/\bread\s*\(/',
    ];

    private const STOCK_MARKER_IMPORTS = ['../api/stock', '@/lib/api/stock'];

    /** (c3): the contract reader, as {@see self::directImports()} resolves it. */
    private const STOCK_SURFACE_FILE = 'lib/bff/surface.ts';

    /** Every import specifier, bare packages included; `export … from` and `import(…)` count ((c1), (c2)). */
    private const IMPORT_SPECIFIER = '~(?:\bfrom|\bimport)\s*\(?\s*[\'"]([^\'"]+)[\'"]~';

    /** A leading directive, after one leading U+FEFF is stripped (the frontend twin's pattern, with the `s` flag). */
    private const CLIENT_DIRECTIVE = '~^\s*(?://[^\n]*\n\s*|/\*.*?\*/\s*)*[\'"]use client[\'"]~s';

    private const SERVER_DIRECTIVE = '~^\s*(?://[^\n]*\n\s*|/\*.*?\*/\s*)*[\'"]use server[\'"]~s';

    /** (d), (e): a mock of a helper, the contract reader or the generated surface, in any of the house forms. */
    private const STOCK_MOCK = '~\bvi\.(?:do)?[mM]ock\s*\(\s*(?:import\s*\(\s*)?[\'"][^\'"]*(?:lib/stock/(?:visibility|marker)|lib/bff/surface|generated/api-surface)[^\'"]*[\'"]~';

    /** (d), (e): a spy on a helper or gate name only (a spy on `console` or `performance` is allowed). */
    private const STOCK_SPY = '~\bvi\.spyOn\s*\(\s*[^,()]+,\s*[\'"](?:stockRowsVisible|stockByItemVisible|stockRowMarker|servedRowMarker|missingMarkerCodes|viewerMay|gateAllows|gateCode|operation)[\'"]~';

    /** (d)'s "a call of stockRowsVisible(" is subsumed by the preconditions, which contain that text: it never fires alone (L-2). */
    private const STOCK_GATE_TEST_MUST = [
        "an import of '@/app/(app)/stock/page'" => '~[\'"]@/app/\(app\)/stock/page[\'"]~',
        'a call of stockRowsVisible(' => '/\bstockRowsVisible\s*\(/',
    ];

    private const STOCK_GATE_TEST_CASES = [
        "the case 'G-47 gate (i)'" => '/G-47 gate \(i\)/',
        "the case 'G-47 gate (ii)'" => '/G-47 gate \(ii\)/',
        "the case 'G-47 gate (iii)'" => '/G-47 gate \(iii\)/',
        "the case 'G-47 gate (iv)'" => '/G-47 gate \(iv\)/',
    ];

    private const STOCK_GATE_TEST_PRECONDITIONS = [
        'the precondition expect(stockRowsVisible(OPERATOR)).toBe(true)' => '/expect\(\s*stockRowsVisible\(\s*OPERATOR\s*\)\s*\)\.toBe\(\s*true\s*\)/',
        'the precondition expect(stockRowsVisible(BUYER)).toBe(false)' => '/expect\(\s*stockRowsVisible\(\s*BUYER\s*\)\s*\)\.toBe\(\s*false\s*\)/',
        'the precondition expect(stockByItemVisible(BUYER)).toBe(true)' => '/expect\(\s*stockByItemVisible\(\s*BUYER\s*\)\s*\)\.toBe\(\s*true\s*\)/',
    ];

    private const STOCK_MARKER_TEST_MUST = [
        'a call of stockRowsVisible(' => '/\bstockRowsVisible\s*\(/',
        'a call of stockRowMarker(' => '/\bstockRowMarker\s*\(/',
        'a call of servedRowMarker(' => '/\bservedRowMarker\s*\(/',
        "the pin wireEnum('StorageLocation', 'kind')" => '/wireEnum\(\s*\'StorageLocation\'\s*,\s*\'kind\'\s*\)/',
    ];

    /** ASCII whitespace only: space, \t, \n, \r, \v (U+000B), \f. PHP's default trim() strips \0 and not \f, so never use it here. */
    private const ASCII_SPACE = " \t\n\r\v\f";

    /** (a4), (b) (stock-st2-a4-recommendation.md R1.1): the files Next loads by name (Next 16.4.5 next-app-loader), in order. */
    private const NEXT_ENTRY_NAMES = [
        'page',
        'layout',
        'template',
        'loading',
        'error',
        'global-error',
        'not-found',
        'global-not-found',
        'forbidden',
        'unauthorized',
        'default',
        'route',
        'opengraph-image',
        'twitter-image',
        'icon',
        'apple-icon',
        'sitemap',
        'robots',
        'manifest',
    ];

    /** The subset that serves a response, not a rendered segment: refused under (b) when it reaches a row file. */
    private const NEXT_ROUTE_NAMES = ['route', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest'];

    /** An instrumentation file at the top of src (L-2): refused under (b) when it reaches a row file. */
    private const INSTRUMENTATION_FILE = '~^instrumentation(?:-client)?\.(?:ts|tsx|js|jsx)\z~';

    /**
     * One line per reason G-47's frontend trigger is true; empty when it is not. Pages first, then sources (byte
     * order), then the client wiring list.
     *
     * @param list<string>          $pages     files relative to `frontend/src/app`
     * @param array<string, string> $sources   contents keyed by path relative to `frontend/src`
     * @param list<mixed>           $clientOps operationIds in the client wiring list
     *
     * @return list<string>
     */
    private static function stockRowTriggers(array $pages, array $sources, array $clientOps): array
    {
        $lines = [];
        $stockPages = self::stockPages($pages);
        sort($stockPages, \SORT_STRING);
        foreach ($stockPages as $page) {
            $lines[] = \sprintf('the frontend serves a page at %s (src/app/%s)', self::frontendPageUrl($page), $page);
        }
        ksort($sources, \SORT_STRING);
        foreach ($sources as $path => $text) {
            foreach (self::stockSourceReasons((string) $path, $text) as $reason) {
                $lines[] = 'src/'.$path.' '.$reason.' outside src/generated/';
            }
        }
        if (\in_array('ListStockLevels', $clientOps, true)) {
            $lines[] = self::CLIENT_OPS_FILE.' wires ListStockLevels for the browser';
        }

        return $lines;
    }

    /**
     * @param list<string> $pages
     *
     * @return list<string>
     */
    private static function stockPages(array $pages): array
    {
        return array_values(array_filter($pages, static function (string $page): bool {
            $url = self::frontendPageUrl($page);

            return null !== $url && ('/stock' === $url || str_starts_with($url, '/stock/'));
        }));
    }

    /** @return list<string> */
    private static function stockSourceReasons(string $path, string $text): array
    {
        if (str_starts_with($path, 'generated/')) {
            return [];
        }
        $reasons = [];
        $searched = self::STOCK_NAV_FILE === $path ? (string) preg_replace(self::STOCK_NAV_ENTRY, '', $text) : $text;
        if (1 === preg_match(self::STOCK_OPERATION_TOKEN, $searched)) {
            $reasons[] = 'names ListStockLevels';
        }
        if (1 === preg_match(self::STOCK_PATH_TOKEN, $text)) {
            $reasons[] = 'names the stock path (/api/v1/stock or /bff/api/stock)';
        }

        return $reasons;
    }

    /** One leading U+FEFF is stripped before a directive test, so a BOM-prefixed file reads the same in both twins (L-9). */
    private static function withoutBom(string $text): string
    {
        return str_starts_with($text, "\xEF\xBB\xBF") ? substr($text, 3) : $text;
    }

    private static function isClientText(string $text): bool
    {
        return 1 === preg_match(self::CLIENT_DIRECTIVE, self::withoutBom($text));
    }

    private static function isServerDirectiveText(string $text): bool
    {
        return 1 === preg_match(self::SERVER_DIRECTIVE, self::withoutBom($text));
    }

    /** @return list<string> */
    private static function importSpecifiers(string $text): array
    {
        preg_match_all(self::IMPORT_SPECIFIER, $text, $matches);

        return $matches[1];
    }

    /** The name of a key: after its last `/`, minus one final .ts/.tsx/.js/.jsx (so `page.test.tsx` is `page.test`). */
    private static function stockFileName(string $file): string
    {
        $slash = strrpos($file, '/');

        return (string) preg_replace('~\.(?:ts|tsx|js|jsx)\z~', '', false === $slash ? $file : substr($file, $slash + 1));
    }

    /** A code file under app/ with no path segment starting `_`. */
    private static function isAppCodeFile(string $file): bool
    {
        return str_starts_with($file, 'app/') && 1 === preg_match('~\.(?:ts|tsx|js|jsx)\z~', $file) && 0 === preg_match('~(?:^|/)_~', $file);
    }

    /**
     * The entry files of `$sources`, byte order: code files under app/ that are (i) named by a Next convention, or (ii)
     * imported by no other key of `$sources` ({@see self::directImports()}, the existing text resolver). `named` and
     * `unimported` are the two halves.
     *
     * @param array<string, string> $sources
     *
     * @return array{entries: list<string>, named: list<string>, unimported: list<string>}
     */
    private static function stockEntryHalves(array $sources): array
    {
        $imported = [];
        foreach ($sources as $g => $text) {
            foreach (self::directImports((string) $g, $text) as $target) {
                if ($target !== (string) $g) {
                    $imported[$target] = true;
                }
            }
        }
        $code = array_values(array_filter(array_map('strval', array_keys($sources)), self::isAppCodeFile(...)));
        sort($code, \SORT_STRING);
        $named = array_values(array_filter($code, static fn (string $f): bool => \in_array(self::stockFileName($f), self::NEXT_ENTRY_NAMES, true)));
        $unimported = array_values(array_filter($code, static fn (string $f): bool => !isset($imported[$f])));
        $entries = array_values(array_filter($code, static fn (string $f): bool => \in_array(self::stockFileName($f), self::NEXT_ENTRY_NAMES, true) || !isset($imported[$f])));

        return ['entries' => $entries, 'named' => $named, 'unimported' => $unimported];
    }

    /**
     * The transitive set of files reached from `$file` through {@see self::directImports()} (resolved by text, one hop
     * at a time), with a visited set, following only keys present in `$sources`; includes `$file` itself. Byte order.
     *
     * @param array<string, string> $sources
     *
     * @return list<string>
     */
    private static function importClosure(string $file, array $sources): array
    {
        $seen = [$file => true];
        $stack = [$file];
        while ([] !== $stack) {
            $current = (string) array_pop($stack);
            foreach (self::directImports($current, $sources[$current] ?? '') as $imported) {
                if (!\array_key_exists($imported, $sources) || isset($seen[$imported])) {
                    continue;
                }
                $seen[$imported] = true;
                $stack[] = $imported;
            }
        }
        $closure = array_map('strval', array_keys($seen));
        sort($closure, \SORT_STRING);

        return $closure;
    }

    /**
     * (a1)–(a3) for one page (relative to `src/app`): each breach as [sub-rule letter, text after the file name].
     *
     * @param array<string, string> $sources
     *
     * @return list<array{0: string, 1: string}>
     */
    private static function stockPageBreaches(string $page, array $sources): array
    {
        $file = 'app/'.$page;
        $text = $sources[$file] ?? '';
        $breaches = [];
        if (self::isClientText($text)) {
            $breaches[] = ['a1', "starts with 'use client'; the gate is computed only on the server"];
        }
        if (!(1 === preg_match(self::STOCK_GATE_CALL, $text) && \in_array(self::STOCK_HELPER_VISIBILITY, self::directImports($file, $text), true))) {
            $breaches[] = ['a2', 'must call stockRowsVisible( itself, imported from lib/stock/visibility'];
        }
        $called = [];
        foreach (self::importClosure($file, $sources) as $reached) {
            $reachedText = $sources[$reached] ?? '';
            if (($reached === $file || str_starts_with($reached, self::STOCK_ROW_DIR))
                && \in_array(self::STOCK_HELPER_MARKER, self::directImports($reached, $reachedText), true)) {
                foreach (self::STOCK_MARKER_CALLS as $call) {
                    if (1 === preg_match($call, $reachedText)) {
                        $called[$call] = true;
                    }
                }
            }
        }
        if (\count($called) !== \count(self::STOCK_MARKER_CALLS)) {
            $breaches[] = ['a3', 'does not reach a call of stockRowMarker( and one of servedRowMarker( (both imported from lib/stock/marker) under app/(app)/stock/'];
        }

        return $breaches;
    }

    /**
     * (d) and (e): presence, case labels and preconditions by pattern, and no mock or spy of a G-47 input.
     *
     * @param array<string, string> $must name => pattern
     *
     * @return list<string>
     */
    private static function stockTestDefects(string $letter, string $file, ?string $text, array $must): array
    {
        if (null === $text) {
            return [\sprintf('[%s] frontend/%s is absent', $letter, $file)];
        }
        $defects = [];
        foreach ($must as $name => $pattern) {
            if (1 !== preg_match($pattern, $text)) {
                $defects[] = \sprintf('[%s] frontend/%s lacks %s', $letter, $file, $name);
            }
        }
        if (1 === preg_match(self::STOCK_MOCK, $text) || 1 === preg_match(self::STOCK_SPY, $text)) {
            $defects[] = \sprintf('[%s] frontend/%s mocks or spies on a G-47 input', $letter, $file);
        }

        return $defects;
    }

    /**
     * C1′ (stock-st2-plan.md §5.4), when the trigger holds: rules (a0)–(f) in that order, one line per breach, each
     * starting with its rule letter in brackets (`a4.aN` for an entry file that is not a stock page); within a rule,
     * files in byte order (`SORT_STRING`). The defect lines are the frontend twin's, byte for byte.
     *
     * @param list<string>               $pages     files relative to `frontend/src/app`
     * @param array<string, string>      $sources   contents keyed by path relative to `frontend/src`
     * @param list<mixed>                $clientOps operationIds in the client wiring list
     * @param array<string, string|null> $tests     the two test paths (relative to `frontend/`) to their text, or null when absent
     *
     * @return list<string>
     */
    private static function stockRowDefects(array $pages, array $sources, array $clientOps, array $tests): array
    {
        if ([] === self::stockRowTriggers($pages, $sources, $clientOps)) {
            return [];
        }
        $defects = [];
        $stock = self::stockPages($pages);
        sort($stock, \SORT_STRING);
        $rowFiles = [];
        foreach ($sources as $file => $text) {
            if (!\in_array((string) $file, self::STOCK_HELPERS, true) && [] !== self::stockSourceReasons((string) $file, $text)) {
                $rowFiles[] = (string) $file;
            }
        }
        sort($rowFiles, \SORT_STRING);
        $reachedRows = static fn (string $file): array => array_values(array_filter(
            self::importClosure($file, $sources), static fn (string $reached): bool => \in_array($reached, $rowFiles, true)));

        // (a0) fail closed: a wiring with no screen is not allowed.
        if ([] === $stock) {
            $defects[] = '[a0] the stock trigger is true but no page at /stock exists, so nothing can be checked (fail closed)';
        }

        // (a1)–(a3) for every stock page, rule by rule.
        $breaches = [];
        foreach ($stock as $page) {
            $breaches[$page] = self::stockPageBreaches($page, $sources);
        }
        foreach (['a1', 'a2', 'a3'] as $rule) {
            foreach ($stock as $page) {
                foreach ($breaches[$page] as [$letter, $text]) {
                    if ($letter === $rule) {
                        $defects[] = \sprintf('[%s] src/app/%s %s%s', $letter, $page, 'a1' === $letter ? 'is a /stock page but ' : '', $text);
                    }
                }
            }
        }

        // (a4) every other entry file (a Next convention file, or a code file under app/ that nothing imports) that is
        // not a route or metadata file and whose closure reaches a row file (the two helper files do not count) owes the same.
        $entries = self::stockEntryHalves($sources)['entries'];
        $stockKeys = array_map(static fn (string $page): string => 'app/'.$page, $stock);
        foreach ($entries as $entry) {
            if (\in_array($entry, $stockKeys, true) || \in_array(self::stockFileName($entry), self::NEXT_ROUTE_NAMES, true)) {
                continue;
            }
            $reached = $reachedRows($entry);
            if ([] === $reached) {
                continue;
            }
            foreach (self::stockPageBreaches(substr($entry, \strlen('app/')), $sources) as [$letter, $text]) {
                $defects[] = \sprintf('[a4.%s] src/%s reaches the row file src/%s and %s', $letter, $entry, $reached[0], $text);
            }
        }

        // (b) the stock read lives only in its homes, and never in a route handler or server action there.
        foreach ($rowFiles as $file) {
            if (!(str_starts_with($file, self::STOCK_ROW_DIR) || self::STOCK_ROW_LIB === $file)) {
                $defects[] = '[b] src/'.$file.' names the stock read outside the stock-on-hand files; keep it out of the shared stock '
                    .'files (lib/api/stock.ts, lib/stock/load.ts, copy/stock.ts), whose importers include the movement pages, and name '
                    .'it only in lib/stock/levels.ts or under app/(app)/stock/';
            } elseif (str_starts_with($file, self::STOCK_ROW_DIR)
                && (1 === preg_match('~(?:^|/)route\.[^/]+\z~', $file) || self::isServerDirectiveText($sources[$file] ?? ''))) {
                $defects[] = '[b] src/'.$file.' is a route handler or server action naming the stock read; no route serves stock rows';
            }
        }
        // (b), branch 1: no route handler or metadata route reaches a row file (an entry that is itself a row file prints both lines).
        foreach ($entries as $route) {
            if (!\in_array(self::stockFileName($route), self::NEXT_ROUTE_NAMES, true)) {
                continue;
            }
            $routeReached = $reachedRows($route);
            if ([] !== $routeReached) {
                $defects[] = \sprintf('[b] src/%s is a route handler or metadata route that reaches the row file src/%s; no route serves stock rows', $route, $routeReached[0]);
            }
        }
        // (b), branch 2: no instrumentation file reaches a row file.
        $instrumentationFiles = array_values(array_filter(array_map('strval', array_keys($sources)), static fn (string $f): bool => 1 === preg_match(self::INSTRUMENTATION_FILE, $f)));
        sort($instrumentationFiles, \SORT_STRING);
        foreach ($instrumentationFiles as $instrumentation) {
            $instrumentationReached = $reachedRows($instrumentation);
            if ([] !== $instrumentationReached) {
                $defects[] = \sprintf('[b] src/%s is an instrumentation file that reaches the row file src/%s; no route serves stock rows', $instrumentation, $instrumentationReached[0]);
            }
        }

        // (c1) the gate helper holds the gate, and only the gate.
        $c1 = static function (string $what) use (&$defects): void {
            $defects[] = \sprintf('[c1] src/%s %s; the gate helper holds the gate only', self::STOCK_HELPER_VISIBILITY, $what);
        };
        if (!\array_key_exists(self::STOCK_HELPER_VISIBILITY, $sources)) {
            $c1('is absent');
        } else {
            $text = $sources[self::STOCK_HELPER_VISIBILITY];
            foreach (self::STOCK_VISIBILITY_MUST as $name => $pattern) {
                if (1 !== preg_match($pattern, $text)) {
                    $c1('is missing '.$name);
                }
            }
            foreach (self::importSpecifiers($text) as $specifier) {
                if (!\in_array($specifier, self::STOCK_VISIBILITY_IMPORTS, true)) {
                    $c1(\sprintf("imports '%s'", $specifier));
                }
            }
            preg_match_all(self::STOCK_VISIBILITY_EXPORT, $text, $exports, \PREG_OFFSET_CAPTURE);
            foreach ($exports[0] as [$word, $at]) {
                $rest = substr($text, $at + \strlen($word));
                if (1 !== preg_match(self::STOCK_VISIBILITY_EXPORTS, $rest)) {
                    $c1(\sprintf("exports '%s'", trim(explode("\n", ltrim($rest, self::ASCII_SPACE), 2)[0], self::ASCII_SPACE)));
                }
            }
            if (preg_match_all(self::STOCK_OPERATION_TOKEN, $text) !== preg_match_all(self::STOCK_VISIBILITY_GATED_READ, $text)) {
                $c1('names ListStockLevels outside a viewerMay( gate');
            }
            if (1 === preg_match(self::STOCK_PATH_TOKEN, $text)) {
                $c1('names the stock path');
            }
        }

        // (c2) the marker is pure.
        $c2 = static function (string $what) use (&$defects): void {
            $defects[] = \sprintf('[c2] src/%s %s; the row marker is pure', self::STOCK_HELPER_MARKER, $what);
        };
        if (!\array_key_exists(self::STOCK_HELPER_MARKER, $sources)) {
            $c2('is absent');
        } else {
            $text = $sources[self::STOCK_HELPER_MARKER];
            foreach (self::STOCK_MARKER_EXPORTS as $name => $pattern) {
                if (1 !== preg_match($pattern, $text)) {
                    $c2('is missing '.$name);
                }
            }
            foreach (self::STOCK_MARKER_FORBIDDEN as $name => $pattern) {
                if (1 === preg_match($pattern, $text)) {
                    $c2('names '.$name);
                }
            }
            if (1 === preg_match(self::STOCK_PATH_TOKEN, $text)) {
                $c2('names the stock path');
            }
            foreach (self::importSpecifiers($text) as $specifier) {
                if (!\in_array($specifier, self::STOCK_MARKER_IMPORTS, true)) {
                    $c2(\sprintf("imports '%s'", $specifier));
                }
            }
        }

        // (c3) one stock lib file reads the contract.
        $stockLib = array_values(array_filter(array_map('strval', array_keys($sources)), static fn (string $f): bool => str_starts_with($f, 'lib/stock/') && self::STOCK_HELPER_VISIBILITY !== $f));
        sort($stockLib, \SORT_STRING);
        foreach ($stockLib as $file) {
            if (\in_array(self::STOCK_SURFACE_FILE, self::directImports($file, $sources[$file]), true)) {
                $defects[] = \sprintf('[c3] src/%s imports the contract reader; only lib/stock/visibility.ts may', $file);
            }
        }

        // (d), (e) the two tests, read by fixed path (never from `$sources`).
        $gateTest = \array_key_exists(self::STOCK_GATE_TEST, $tests) ? $tests[self::STOCK_GATE_TEST] : null;
        $markerTest = \array_key_exists(self::STOCK_MARKER_TEST, $tests) ? $tests[self::STOCK_MARKER_TEST] : null;
        array_push($defects, ...self::stockTestDefects('d', self::STOCK_GATE_TEST, $gateTest, [...self::STOCK_GATE_TEST_MUST, ...self::STOCK_GATE_TEST_CASES, ...self::STOCK_GATE_TEST_PRECONDITIONS]));
        array_push($defects, ...self::stockTestDefects('e', self::STOCK_MARKER_TEST, $markerTest, self::STOCK_MARKER_TEST_MUST));

        // (f) C2: the badge copy key, and its use by the /stock files.
        $copy = $sources[self::STOCK_COPY_FILE] ?? '';
        $at = strpos($copy, self::STOCK_COPY_EXPORT);
        if (false === $at) {
            $defects[] = \sprintf('[f] src/%s lacks %s', self::STOCK_COPY_FILE, self::STOCK_COPY_EXPORT);
        } elseif (1 !== preg_match(self::STOCK_COPY_CLOSE, substr($copy, $at), $close, \PREG_OFFSET_CAPTURE)) {
            $defects[] = \sprintf('[f] src/%s: STOCK_LOCATION_MARKER has no closing line', self::STOCK_COPY_FILE);
        } else {
            $slice = substr($copy, $at, $close[0][1] + \strlen($close[0][0]));
            foreach (self::STOCK_COPY_KEYS as $key) {
                if (1 !== preg_match('/^\s*'.$key.'\s*:/m', $slice)) {
                    $defects[] = \sprintf('[f] src/%s lacks STOCK_LOCATION_MARKER.%s', self::STOCK_COPY_FILE, $key);
                }
            }
        }
        foreach ($stock as $page) {
            $used = array_filter(self::importClosure('app/'.$page, $sources), static fn (string $file): bool => str_starts_with($file, self::STOCK_ROW_DIR)
                && 1 === preg_match(self::STOCK_COPY_USE, $sources[$file] ?? ''));
            if ([] === $used) {
                $defects[] = \sprintf('[f] no file under app/(app)/stock/ that src/app/%s reaches uses STOCK_LOCATION_MARKER', $page);
            }
        }

        return $defects;
    }

    /**
     * The rule letters a defect list carries, as a sorted set (each control asserts its exact set; L-2).
     *
     * @param list<string> $defects
     *
     * @return list<string>
     */
    private static function stockRuleLetters(array $defects): array
    {
        $letters = [];
        foreach ($defects as $line) {
            $letters[] = 1 === preg_match('/^\[([a-z0-9.]+)\]/', $line, $m) ? $m[1] : 'unlettered: '.$line;
        }
        $letters = array_values(array_unique($letters));
        sort($letters, \SORT_STRING);

        return $letters;
    }

    /**
     * Modules a file imports by a relative or `@/` specifier, resolved by text to paths relative to `frontend/src`
     * (`.ts`, `.tsx`, `.js`, `.jsx`, or an `index.*` in a folder). Unresolved specifiers are dropped.
     *
     * @return list<string>
     */
    private static function directImports(string $file, string $text): array
    {
        preg_match_all('~(?:\bfrom|\bimport)\s*\(?\s*[\'"]((?:\./|\.\./|@/)[^\'"]+)[\'"]~', $text, $matches);
        $found = [];
        foreach ($matches[1] as $specifier) {
            if (str_starts_with($specifier, '@/')) {
                $parts = explode('/', substr($specifier, 2));
            } else {
                $parts = [...\array_slice(explode('/', $file), 0, -1), ...explode('/', $specifier)];
            }
            $path = [];
            foreach ($parts as $part) {
                if ('..' === $part) {
                    array_pop($path);
                } elseif ('.' !== $part && '' !== $part) {
                    $path[] = $part;
                }
            }
            $base = implode('/', $path);
            foreach (['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'] as $suffix) {
                $found[] = $base.$suffix;
            }
        }

        return array_values(array_unique($found));
    }

    /**
     * The item schema of `ListStockLevels`' 200 response, found by operationId, `$ref`s resolved.
     *
     * @param array<string, mixed> $spec
     *
     * @return array<string, mixed>
     */
    private static function stockRowSchema(array $spec): array
    {
        foreach (GeneratedSpec::operations($spec) as $data) {
            if ('ListStockLevels' !== ($data['operation']['operationId'] ?? null)) {
                continue;
            }
            foreach ((array) ($data['operation']['responses']['200']['content'] ?? []) as $content) {
                $collection = self::resolveRef($spec, (array) ($content['schema'] ?? []));
                $items = self::resolveRef($spec, (array) ($collection['properties']['items'] ?? []));

                return self::resolveRef($spec, (array) ($items['items'] ?? []));
            }
        }
        self::fail('ListStockLevels has no 200 response schema in the generated spec, so the row-shape control reads nothing.');
    }

    /**
     * @param array<string, mixed> $spec
     * @param array<string, mixed> $schema
     *
     * @return array<string, mixed>
     */
    private static function resolveRef(array $spec, array $schema): array
    {
        while (isset($schema['$ref']) && \is_string($schema['$ref'])) {
            $target = $spec;
            foreach (\array_slice(explode('/', $schema['$ref']), 1) as $segment) {
                $target = \is_array($target) ? ($target[$segment] ?? []) : [];
            }
            $schema = \is_array($target) ? $target : [];
        }

        return $schema;
    }

    /**
     * **The order-restore implication** (order restores C2, 2026-10-21; R1.6, final RED L-3): while an order restore is in the
     * spec, every test named in {@see self::OPERATIONS_CARRYING_THE_RESTORE_COLLISIONS} must exist. Until C3 (2026-10-22) a
     * pin method beside it held the unbuilt `RestorePurchaseOrder`; it was deleted when that restore shipped (final RED
     * L-3), and this method now holds both. Detects a removed or renamed carrier, not a weakened one. **V2-R-12b's history**
     * (the order restore's second trigger, named only in docblocks until 2026-09-21, then pinned): `docs/session12/
     * output9-sales-5-design.md` §5; the owed list as the pin printed it: `docs/session13/order-restores-design.md` R1.2,
     * R1.3 and Revision 1 FINAL C2/C3.
     */
    #[Test]
    public function noOrderRestoreIsBuiltWithoutTheTestsThatCarryItsCollisions(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::A_RESTORE_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries a built restore\'s `operationId` the way this reads it.');
        self::assertNotSame([], self::OPERATIONS_CARRYING_THE_RESTORE_COLLISIONS, 'The order-restore implication has no antecedent, so it asserts nothing.');

        $missing = [];
        $antecedents = 0;
        foreach (self::OPERATIONS_CARRYING_THE_RESTORE_COLLISIONS as $operation => $carriers) {
            if (!isset($built[$operation])) {
                continue;
            }
            ++$antecedents;
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }
        self::assertGreaterThan(0, $antecedents, 'No carried order restore is in the spec, so this implication holds over nothing.');

        self::assertSame([], $missing, \sprintf(
            "%s\n\nAn ORDER restore owes V2-R-12b's collisions, each translated by constraint name on the restore path only\n"
            ."and each reached ALONE; the number proof; the line-number mapping; Q3 and the total; `<table>.restored`; the\n"
            ."party and warehouse refusals and their locks; and E9-3's twin. These tests carry them. Record:\n"
            ."`docs/session13/order-restores-design.md` §5, §6 and Revision 1 FINAL C2/C3.",
            implode("\n", $missing),
        ));
    }

    /**
     * **Q1's deduction, carried by a mechanism** (design §19 C3) — **an implication since 2026-10-01** (sales step 7 R2):
     * while `CreateSalesReturn` is in the spec, every test named in {@see self::OPERATIONS_OWING_THE_RETURNED_DEDUCTION}
     * must exist. Until that commit it was a pin that went red the moment the return was built, printing the four owed
     * items; that commit applied them. It detects a removed or renamed carrier, not a weakened one.
     */
    #[Test]
    public function noOperationOwingTheReturnedDeductionHasBeenBuilt(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        self::assertNotSame([], self::OPERATIONS_OWING_THE_RETURNED_DEDUCTION, 'The returned-deduction implication has no antecedent, so it asserts nothing.');

        $missing = [];
        foreach (self::OPERATIONS_OWING_THE_RETURNED_DEDUCTION as $operation => $carriers) {
            if (!isset($built[$operation])) {
                continue;
            }
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }

        self::assertSame([], $missing, \sprintf(
            "%s\n\nIssueInvoice's amount rule owes Q1's deduction as refined, and these tests carry it:\n\n"
            ."  1. Q1 (owner ruling 2026-09-23, \"What shipped\") AS REFINED BY Q-L (a') (2026-09-30, docs/session13/\n"
            ."     output9-sales-8-ruling.md; appended to output9-sales-7-ruling.md): IssueInvoice bills what shipped, less\n"
            ."     returns recorded before issue that were classified as deducting (`sales_return.deducts`: recorded by a\n"
            ."     `fulfilment.create` holder who did not record the shipment, or by an owner); every other return reduces\n"
            ."     the invoice through a credit note (IssueCreditNote) -- never by editing the invoice (OI-2).\n"
            ."  2. A return `recorded_in_error` against a shipment that already has a LIVE invoice is refused.\n"
            ."  3. THE LOCK REMEDY (ARCH 6): CreateSalesReturn and IssueInvoice both take SalesOrderRowLock FIRST. No grant\n"
            ."     on `fulfilment` is added for this.\n"
            ."  4. API.md 8.3's sentence on what an invoice bills is true of the code.\n\n"
            ."Restore the test, or move its obligation to another named test here, before removing it.\n"
            ."Record: docs/session13/output9-sales-8-design.md 4.3; docs/session13/output9-sales-8-build-progress.md R2.",
            implode("\n", $missing),
        ));
    }

    /**
     * **V2-R-17 and the invoice's credit fields, carried by a mechanism** (design §19 C3; `SEC` §7.3 and §16).
     * Red the moment `IssueCreditNote` is in the spec.
     */
    #[Test]
    public function noOperationOwingTheInvoiceCreditFieldsHasBeenBuilt(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        self::assertNotSame([], self::OPERATIONS_OWING_THE_INVOICE_CREDIT_FIELDS, 'The credit-fields implication has no antecedent, so it asserts nothing.');

        $missing = [];
        foreach (self::OPERATIONS_OWING_THE_INVOICE_CREDIT_FIELDS as $operation => $carriers) {
            if (!isset($built[$operation])) {
                continue;
            }
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }

        self::assertSame([], $missing, \sprintf(
            "%s\n\nIssueCreditNote owes, and these tests carry (SEC 7.3 and 16, applied 2026-10-01, sales step 7 C1):\n"
            ."  1. V2-R-17 (ruled text 2026-09-23, SEC + PO, owner-approved 2026-09-23, PO co-signed 2026-09-29): \"An invoice\n"
            ."     against which any credit note has been issued cannot be voided\" -- VoidInvoice refuses it\n"
            ."     (`invoice.is_not_credited`) under InvoiceRowLock; IssueCreditNote takes InvoiceRowLock first and refuses a\n"
            ."     void invoice; the void || credit race in BOTH orders.\n"
            ."  2. V2-C-10: amount_credited / amount_due on invoice reads.\n"
            ."  3. V2-R-16: a fully credited invoice leaves collections (the Credited segment, TB-4 3).\n"
            ."  4. ADR-008 A2.1b: applied in the same commit (see the R-39 map).\n"
            ."  5. V2-S-9: credit-note lines belong to the invoice's fulfilment; credited <= returned - already credited.\n"
            ."  6. B' precedence: status guard, then V2-R-17, then B' -- no one is exempt from V2-R-17.\n"
            ."  N-1's carry (PO, v2r17-po-cosign.md 4): V2-R-17's refusal tells the user to issue a further credit note;\n"
            ."  confirm that route exists for every credited invoice, or return the message to the owner. Discharged by\n"
            ."  owner ruling Q-A = B' (IssueAdjustmentCreditNote, C1b: a non-return credit, owner-held).\n\n"
            ."Restore the test, or move its obligation to another named test here, before removing it.",
            implode("\n", $missing),
        ));
    }

    /**
     * **The D-1 residual: an issued invoice cannot yet be corrected, and that cannot be forgotten** (design §19 C3).
     * While `IssueInvoice` is in the spec, every correction in {@see self::THE_INVOICE_CORRECTIONS} is built or is
     * named in {@see self::INVOICE_CORRECTIONS_NOT_YET_BUILT} against its `RESIDUAL_GAPS.md` row; and a correction
     * that IS built may not stay listed. So C6 turns this red until the payment half is closed, and C7 until the
     * void half is — the implication holds literally only once the map is empty.
     *
     * **Planted controls, same test:** the check is a pure function of (built set, pending map); run with
     * `ReverseInvoicePayment` both built and pending → red naming it; run with `VoidInvoice` neither built nor pending
     * → red naming it.
     */
    #[Test]
    public function anIssuedInvoiceCannotShipWithoutItsCorrectionsOrTheirResidualRow(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');

        self::assertSame([], self::invoiceCorrectionDefects($built, self::INVOICE_CORRECTIONS_NOT_YET_BUILT), \sprintf(
            "IssueInvoice is built, and the operations that correct an issued invoice are not all accounted for:\n  %s\n\n"
            ."OI-2: nothing issued is edited -- an issued invoice is corrected only by ReverseInvoicePayment (a recorded payment)\n"
            ."and VoidInvoice (the invoice). Until both ship, RESIDUAL_GAPS.md G-14 carries the gap (owner ruling Q6, four\n"
            ."chunks; triggers: the first non-demo tenant, any deployment off a laptop, hosted credentials).\n"
            ."When a correction ships: remove it from INVOICE_CORRECTIONS_NOT_YET_BUILT and close its half of G-14 IN THE SAME\n"
            ."COMMIT. Never list a correction here to get green without its residual row.",
            implode("\n  ", self::invoiceCorrectionDefects($built, self::INVOICE_CORRECTIONS_NOT_YET_BUILT)),
        ));

        // Planted controls: the function is not vacuous in either direction.
        // The pending map is planted as a literal (not `INVOICE_CORRECTIONS_NOT_YET_BUILT`) since C6 emptied that map of
        // `ReverseInvoicePayment`: a control that reads the live map would stop controlling anything the day it empties.
        $plantBuilt = $built + ['IssueInvoice' => true, 'ReverseInvoicePayment' => true];
        self::assertSame(['ReverseInvoicePayment is built and still listed as not built: close its half of the residual.'],
            self::invoiceCorrectionDefects(array_diff_key($plantBuilt, ['VoidInvoice' => true]), ['ReverseInvoicePayment' => 'x', 'VoidInvoice' => 'y']),
            'A built correction still listed as pending did not fail the check.');
        self::assertSame(['VoidInvoice is neither built nor named against a residual row.'],
            self::invoiceCorrectionDefects(['IssueInvoice' => true], ['ReverseInvoicePayment' => 'x']),
            'An unbuilt correction with no residual row did not fail the check.');
    }

    /**
     * @param array<string, true>   $built
     * @param array<string, string> $pending
     *
     * @return list<string>
     */
    private static function invoiceCorrectionDefects(array $built, array $pending): array
    {
        if (!isset($built['IssueInvoice'])) {
            return [];
        }

        $defects = [];
        foreach (self::THE_INVOICE_CORRECTIONS as $correction) {
            $isBuilt = isset($built[$correction]);
            $isPending = isset($pending[$correction]);
            if ($isBuilt && $isPending) {
                $defects[] = $correction.' is built and still listed as not built: close its half of the residual.';
            } elseif (!$isBuilt && !$isPending) {
                $defects[] = $correction.' is neither built nor named against a residual row.';
            }
        }

        return $defects;
    }

    /**
     * **The `operationId` allow-list behind TB-4's Credited exception** (sales step 7 C0; `output9-sales-8-c0-amendments.md`
     * A6-b, the BACKSTOP to `CreditedSegmentLapseTest`'s live-grant pin). Every built operation whose `operationId`
     * contains `Invoice`, `Credit` or `DebitNote` must be named here. The substrings cover every verb — `Revoke`,
     * `Reject`, `Change` included — the line resources, `AdjustmentCreditNote`, a reversal shaped as a new document
     * (`IssueCreditNoteReversal`, `IssueDebitNote`) and a total-raising `UpdateInvoice` / `UpdateInvoiceLine`, without
     * guessing names (the earlier seven-name list missed most of them, amendments RED H-1). Keyed by `operationId`, never
     * a path (`1076ba3`).
     *
     * **Adding a name is a ruling** that the operation cannot lower a credit or raise a total — the pin cannot judge
     * that; only the person moving it can. Additions, each in its own commit, as a deliberate move: C1
     * `IssueCreditNote`, `GetCreditNote`; C1b `IssueAdjustmentCreditNote`; C2 `ListCreditNotes`.
     *
     * Written as a pure function with **planted controls in the same test** (`anIssuedInvoiceCannotShipWithout…`'s
     * precedent): {@see self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT} proves only that the spec is read, not that the filter
     * matches anything (amendments RED-2 M-2).
     */
    #[Test]
    public function noCreditOrInvoiceOperationShipsOffTheAllowList(): void
    {
        $built = $this->builtOperationIds();
        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');

        // Planted controls: a literal built set with the real allow-list reports exactly the three unlisted matches.
        self::assertSame(['RevokeCreditNote', 'UpdateInvoice', 'IssueDebitNote'],
            self::unlistedCreditOrInvoiceOperations(['RevokeCreditNote', 'UpdateInvoice', 'IssueDebitNote', 'CreateGoodsReceipt', 'GetInvoice'], self::CREDIT_AND_INVOICE_OPERATIONS),
            'The allow-list filter does not report an unlisted credit or invoice operation, or reports one it should not.');
        // No allow-list entry is dead: each matches the substring filter itself.
        self::assertSame([], array_values(array_filter(self::CREDIT_AND_INVOICE_OPERATIONS,
            static fn (string $name): bool => [] === self::unlistedCreditOrInvoiceOperations([$name], []))),
            'An allow-list entry does not match the substring filter, so it can never be needed and hides nothing.');

        self::assertSame([], self::unlistedCreditOrInvoiceOperations(array_keys($built), self::CREDIT_AND_INVOICE_OPERATIONS),
            \App\Tests\Support\CreditedSegment::LAPSE."\nA built operation touching invoices or credits is not on the allow-list. If it can lower a "
            .'credit or raise an invoice total, Credited is no longer monotonic: re-rule TB-4 (UX) first. If it cannot, add it to '
            .'CREDIT_AND_INVOICE_OPERATIONS in its own commit, as a ruling, never to get green.');
    }

    /**
     * @param list<string> $built
     * @param list<string> $allowed
     *
     * @return list<string> the built operations matching `Invoice`, `Credit` or `DebitNote` that are not allowed
     */
    private static function unlistedCreditOrInvoiceOperations(array $built, array $allowed): array
    {
        return array_values(array_filter($built, static fn (string $operation): bool => 1 === preg_match('/Invoice|Credit|DebitNote/', $operation)
            && !\in_array($operation, $allowed, true)));
    }

    /**
     * **`RESIDUAL_GAPS.md` G-35's hard trigger, now wholly its IMPLICATION** (customers slice 1 C2; judge FINAL item 10;
     * converted at audit reads C1 and C2, ruling §5): while each audit read is in the spec, every test named for it in
     * {@see self::OPERATIONS_CARRYING_THE_G35_LOW_RATING} must exist. It detects a removed or renamed carrier, not a weakened
     * one (the supplier-trail implication's limit). Mutation M19: remove a carrier test → red naming it. *(Until C2 it also
     * held a pin half, red the moment a key of the pin map was in the spec; C2 built the last key and converted it, so the
     * pin half went with the empty map.)*
     *
     * The name is kept through the conversion: `DELIVERY_LEDGER.md`'s G-35 row runs it by name. **Controls, same test:** the
     * positive control every sibling uses; a non-empty antecedent; and every antecedent must be BUILT (else the implication
     * holds over nothing). **M12 (review check, not evidence):** deleting the implication's carrier list defeats this test by
     * exactly that edit.
     */
    #[Test]
    public function noAuditReadShipsWithoutReRatingG35(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        // The implication (C1, C2): every antecedent is built, and every carrier exists.
        self::assertNotSame([], self::OPERATIONS_CARRYING_THE_G35_LOW_RATING, 'The G-35 implication has no antecedent, so it asserts nothing.');
        self::assertSame(array_keys(self::OPERATIONS_CARRYING_THE_G35_LOW_RATING),
            array_keys(array_intersect_key(self::OPERATIONS_CARRYING_THE_G35_LOW_RATING, $built)),
            'A G-35 implication\'s antecedent is not in the spec, so it holds over nothing: was an audit read removed?');
        $missing = [];
        foreach (self::OPERATIONS_CARRYING_THE_G35_LOW_RATING as $operation => $carriers) {
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }
        self::assertSame([], $missing, \sprintf(
            "%s\n\nRESIDUAL_GAPS.md G-35 is rated Low (judge ruling 2026-10-20 under the owner's delegation) on the condition that the\n"
            ."audit trail serves every payment-terms value a person sets — `customer.created` {payment_terms_days} and\n"
            ."`customer.updated` {fields, payment_terms_days: {from, to}} — readable by the owner through ListAuditLogEntries and\n"
            ."filterable by event_type; the trail's carrier holds that condition, and removing it returns G-35 to Medium. The\n"
            ."History's carrier holds the clause G-35's pin carried until C2: a customer, and its contacts and addresses, are read\n"
            ."through PC-9 on customer.view. Restore the test, or move its obligation to another named test here.\n"
            ."Record: docs/session13/audit-reads-owner-q-ruling.md §2.6, §5 C1/C2.",
            implode("\n", $missing),
        ));
    }

    /**
     * **The implication's document half** (audit reads C1; final RED L-6: pin both the control test AND the ruling line).
     * While `ListAuditLogEntries` is in the spec, `RESIDUAL_GAPS.md` G-35 carries {@see self::G35_LOW_RULING_LINE}. A rating
     * edited away from Low without the implication moving — or the entry renumbered — is red here. Skipped without `docs/`,
     * like every other reader; the method-existence half above runs everywhere.
     */
    #[Test]
    public function g35CarriesItsLowRulingWhileTheTrailIsReadable(): void
    {
        if (!ResidualGapsDocument::isAvailable()) {
            self::markTestSkipped('docs/RESIDUAL_GAPS.md is gitignored and absent from this checkout; the carrier half runs in noAuditReadShipsWithoutReRatingG35.');
        }

        self::assertArrayHasKey('ListAuditLogEntries', $this->builtOperationIds(), 'The antecedent is not built, so the ruling line need not hold.');
        $entry = ResidualGapsDocument::entry('G-35');
        self::assertNotSame('', $entry, 'RESIDUAL_GAPS.md has no G-35 entry: deleted or renumbered, so the Low rating is unanchored.');
        self::assertStringContainsString('## G-35 ', $entry, 'Control: the reader did not return the G-35 entry.');
        self::assertStringContainsString(self::G35_LOW_RULING_LINE, $entry,
            'RESIDUAL_GAPS.md G-35 no longer carries its Low ruling line while ListAuditLogEntries is built. Either the rating '
            .'moved (then move the implication with it, deliberately) or the line was edited away.');
    }


    /**
     * **Every built customer child write names its parent-lock carriers** (customers slice 2 C1; see
     * {@see self::CUSTOMER_CHILD_WRITES_CARRY_THE_PARENT_LOCK}). Asserts: the map is non-empty; every key is built; every
     * carrier exists; and — DERIVED from the generated spec — every built non-GET operation whose path is
     * `/api/v1/customers/{id}/<segment>…` with `<segment>` not a party action is a key. **Controls, same test:** the positive
     * control every sibling uses; the two shipped address writes are derived as child writes; `RestoreCustomer` exists at
     * `…/restoration` (else the exclusion is stale and must go); and the pure check reports a planted key whose carrier is
     * missing and a planted child path absent from the map (mutations M1-17, M1-18 at unit level).
     */
    #[Test]
    public function everyBuiltCustomerChildWriteNamesItsParentLockCarriers(): void
    {
        $built = $this->builtOperationIds();
        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        self::assertNotSame([], self::CUSTOMER_CHILD_WRITES_CARRY_THE_PARENT_LOCK, 'The child-write map is empty, so it holds over nothing.');

        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));
        $operations = [];
        foreach (GeneratedSpec::operations($spec) as $data) {
            $operations[] = ['method' => strtoupper($data['method']), 'path' => $data['path'], 'id' => (string) ($data['operation']['operationId'] ?? '')];
        }

        $derived = self::customerChildWrites($operations);
        self::assertContains('CreateCustomerAddress', $derived, 'Control: the shipped address create is not derived as a customer child write.');
        self::assertContains('UpdateCustomerAddress', $derived, 'Control: the shipped address update is not derived as a customer child write.');
        self::assertContains(['method' => 'POST', 'path' => '/api/v1/customers/{id}/restoration', 'id' => 'RestoreCustomer'], $operations,
            'RestoreCustomer is no longer at /customers/{id}/restoration, so PARTY_ACTION_SEGMENTS\' exclusion is stale: remove it.');

        // Planted controls on the pure check: a key whose carrier is missing (M1-17's shape), a child path absent from the map
        // (M1-18's shape).
        $plantedMap = ['CreateCustomerAddress' => [[CustomerDeleteTest::class, 'noSuchCarrier']]];
        self::assertSame(['CreateCustomerAddress: '.CustomerDeleteTest::class.'::noSuchCarrier does not exist'],
            self::parentLockDefects($plantedMap, ['CreateCustomerAddress'], ['CreateCustomerAddress' => true]),
            'Control: a key whose carrier is missing was not reported.');
        $plantedOperations = [['method' => 'DELETE', 'path' => '/api/v1/customers/{id}/x/{xId}', 'id' => 'PlantedChildWrite']];
        self::assertSame(['PlantedChildWrite (DELETE /api/v1/customers/{id}/x/{xId}) is a customer child write with no carriers named'],
            self::parentLockDefects([], self::customerChildWrites($plantedOperations), ['PlantedChildWrite' => true], $plantedOperations),
            'Control: a child write absent from the map was not reported.');

        self::assertSame([], self::parentLockDefects(self::CUSTOMER_CHILD_WRITES_CARRY_THE_PARENT_LOCK, $derived, $built, $operations), \sprintf(
            "A customer child write is built without the tests that prove its parent lock, or a named carrier is gone.\n"
            ."Every write under /customers/{id}/<child> must read the customer first (address writes FOR KEY SHARE; contact writes\n"
            ."CustomerContactWriter::PARENT_LOCK, FOR NO KEY UPDATE, owner Q-1 (a)) and name its archive race (and, for contacts,\n"
            ."its two-primaries race) here. Record: docs/session13/customers-s2-design.md Revision 2 R2.4; ARCHITECTURE.md W-5.",
        ));
    }

    /**
     * The operationIds of every non-GET operation at `/api/v1/customers/{id}/<segment>…`, `<segment>` not a party action.
     *
     * @param list<array{method: string, path: string, id: string}> $operations
     *
     * @return list<string>
     */
    private static function customerChildWrites(array $operations): array
    {
        $writes = [];
        foreach ($operations as $o) {
            if ('GET' !== $o['method'] && 1 === preg_match('#^/api/v1/customers/\{id\}/([^/{]+)#', $o['path'], $m)
                && !\in_array($m[1], self::PARTY_ACTION_SEGMENTS, true)) {
                $writes[] = $o['id'];
            }
        }
        sort($writes);

        return $writes;
    }

    /**
     * @param array<string, list<array{0: class-string, 1: string}>> $map
     * @param list<string>                                         $derived
     * @param array<string, true>                                  $built
     * @param list<array{method: string, path: string, id: string}> $operations
     *
     * @return list<string>
     */
    private static function parentLockDefects(array $map, array $derived, array $built, array $operations = []): array
    {
        $defects = [];
        foreach ($map as $operation => $carriers) {
            if (!isset($built[$operation])) {
                $defects[] = $operation.' is in the map but not built: the map names a write that does not exist';
            }
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $defects[] = $operation.': '.$class.'::'.$method.' does not exist';
                }
            }
        }
        $paths = [];
        foreach ($operations as $o) {
            $paths[$o['id']] = $o['method'].' '.$o['path'];
        }
        foreach ($derived as $operation) {
            if (!\array_key_exists($operation, $map)) {
                $defects[] = $operation.' ('.($paths[$operation] ?? '?').') is a customer child write with no carriers named';
            }
        }

        return $defects;
    }

    /**
     * **The customer contact trail** (customers slice 2 C1) — {@see self::noCustomerAddressWriteShipsWithoutItsTrail()}'s
     * shape over {@see self::OPERATIONS_OWING_THE_CONTACT_TRAIL}. Mutation: rename a carrier → red naming it.
     */
    #[Test]
    public function noCustomerContactWriteShipsWithoutItsTrail(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        self::assertNotSame([], self::OPERATIONS_OWING_THE_CONTACT_TRAIL, 'The contact-trail implication has no antecedent, so it asserts nothing.');
        self::assertSame(array_keys(self::OPERATIONS_OWING_THE_CONTACT_TRAIL),
            array_keys(array_intersect_key(self::OPERATIONS_OWING_THE_CONTACT_TRAIL, $built)),
            'A contact-trail antecedent is not in the spec, so the implication holds over nothing: was a contact write removed?');

        $missing = [];
        foreach (self::OPERATIONS_OWING_THE_CONTACT_TRAIL as $operation => $carriers) {
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }

        self::assertSame([], $missing, \sprintf(
            "%s\n\nThe owner ruled \"record contact changes\" (2026-10-19, Q-2): `customer_contact.created` `{}` per INSERT (never on\n"
            ."a replay or a lost race) and `customer_contact.updated` `{fields}` per CHANGING update and per demoted sibling, names\n"
            ."never values, no row on a no-op or a refusal. Restore the test, or move its obligation to another named test here,\n"
            ."before removing it. Record: docs/session13/customers-s2-build-progress.md C1.",
            implode("\n", $missing),
        ));
    }

    /**
     * **G-7's renewed premise gets a mechanism** (stock reads C1, 2026-10-14; design §4.6, R-M1). Owner ruling Q1 renewed the
     * overselling acceptance on *"stock visible, on-hand only"*; a prose sentence could not stop the next read — model D's own,
     * a report, an export — from serving an available or reserved figure with nothing going red. This walks EVERY response
     * schema the generated spec declares (each operation's responses, `$ref`s resolved, `items` and nested objects followed,
     * and every component besides) and refuses either name anywhere.
     *
     * **Controls, same test:** a planted schema carrying `qty_available` behind a `$ref` is flagged; each anchor's members
     * (`ListStockLevels` → `qty_on_hand`, `version`) are reachable from its own 200 response, found by `operationId` — so a
     * walker that stops at `$ref` or `items` is red here, naming the anchor (mutation M10b); and more than 50 responses were
     * walked. **Residual, stated:** a differently named field (`available`, `atp`, `free_stock`) is not seen.
     */
    #[Test]
    public function noResponseServesAnAvailableOrReservedStockFigure(): void
    {
        $planted = ['components' => ['schemas' => [
            'PlantedEnvelope' => ['type' => 'object', 'properties' => ['items' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/PlantedRow']]]],
            'PlantedRow' => ['type' => 'object', 'properties' => ['qty_on_hand' => ['type' => 'string'], 'qty_available' => ['type' => 'string']]],
        ]]];
        self::assertSame(['qty_available'], array_values(array_intersect(self::STOCK_FIGURES_NEVER_SERVED,
            self::reachableProperties($planted, ['$ref' => '#/components/schemas/PlantedEnvelope']))),
            'Positive control: a planted response carrying `qty_available` behind a `$ref` and an `items` was not flagged, so the walk is blind.');

        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));

        $found = [];
        $walked = 0;
        $anchors = [];
        foreach (GeneratedSpec::operations($spec) as $key => $data) {
            $operationId = (string) ($data['operation']['operationId'] ?? $key);
            foreach ($data['operation']['responses'] ?? [] as $status => $response) {
                foreach ((\is_array($response) ? $response['content'] ?? [] : []) as $content) {
                    ++$walked;
                    $names = self::reachableProperties($spec, $content['schema'] ?? []);
                    foreach (array_intersect(self::STOCK_FIGURES_NEVER_SERVED, $names) as $name) {
                        $found[] = $operationId.' '.$status.' serves `'.$name.'`';
                    }
                    if ('200' === (string) $status && isset(self::STOCK_FIGURE_ANCHORS[$operationId])) {
                        $anchors[$operationId] = array_values(array_intersect(self::STOCK_FIGURE_ANCHORS[$operationId], $names));
                    }
                }
            }
        }
        foreach ($spec['components']['schemas'] ?? [] as $component => $schema) {
            foreach (array_intersect(self::STOCK_FIGURES_NEVER_SERVED, self::reachableProperties($spec, \is_array($schema) ? $schema : [])) as $name) {
                $found[] = 'component '.$component.' declares `'.$name.'`';
            }
        }

        self::assertGreaterThan(50, $walked, 'Fewer than fifty responses were walked, so the spec this reads is not the built surface.');
        foreach (self::STOCK_FIGURE_ANCHORS as $operationId => $members) {
            self::assertSame($members, $anchors[$operationId] ?? null, \sprintf(
                'Anti-vacuity: %s\'s own 200 response does not reach %s through the walk, so the walk cannot see a stock row.',
                $operationId, implode(', ', $members)));
        }

        self::assertSame([], array_values(array_unique($found)), "A response serves an available or reserved stock figure.\n  "
            .implode("\n  ", array_unique($found))."\n\n".self::G7_CLOSING_WORK);
    }

    /**
     * Every property name reachable from a schema: `$ref`s resolved within the document, `properties`, `items`,
     * `allOf`/`anyOf`/`oneOf` and `additionalProperties` followed, each component visited once.
     *
     * @param array<string, mixed> $document
     * @param array<string, mixed> $schema
     * @param array<string, true>  $visited
     *
     * @return list<string>
     */
    private static function reachableProperties(array $document, array $schema, array &$visited = []): array
    {
        $names = [];
        if (isset($schema['$ref']) && \is_string($schema['$ref'])) {
            if (isset($visited[$schema['$ref']])) {
                return [];
            }
            $visited[$schema['$ref']] = true;
            $target = $document;
            foreach (\array_slice(explode('/', $schema['$ref']), 1) as $segment) {
                $target = \is_array($target) ? ($target[$segment] ?? []) : [];
            }

            return \is_array($target) ? self::reachableProperties($document, $target, $visited) : [];
        }
        foreach ((array) ($schema['properties'] ?? []) as $name => $property) {
            $names[] = (string) $name;
            if (\is_array($property)) {
                $names = [...$names, ...self::reachableProperties($document, $property, $visited)];
            }
        }
        foreach (['items', 'additionalProperties'] as $key) {
            if (isset($schema[$key]) && \is_array($schema[$key])) {
                $names = [...$names, ...self::reachableProperties($document, $schema[$key], $visited)];
            }
        }
        foreach (['allOf', 'anyOf', 'oneOf'] as $key) {
            foreach ((array) ($schema[$key] ?? []) as $part) {
                if (\is_array($part)) {
                    $names = [...$names, ...self::reachableProperties($document, $part, $visited)];
                }
            }
        }

        return $names;
    }

    /**
     * **The supplier trail decision** (customers slice 1 C2; judge FINAL item 10, C-5/C-7) — **an implication since
     * 2026-10-12** (suppliers slice 1 C2): while `UpdateSupplier` is in the spec, every test named in
     * {@see self::OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION} must exist. Until that commit it was a pin that went red
     * the moment `UpdateSupplier` was built. It detects a removed or renamed carrier, not a weakened one. **Controls, same
     * test:** the positive control; a non-empty antecedent; and the antecedent must be BUILT (else the implication holds
     * over nothing). Mutation: rename a carrier → red naming it.
     */
    #[Test]
    public function noSupplierEditShipsWithoutDecidingItsTrail(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        self::assertNotSame([], self::OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION,
            'The supplier-trail implication has no antecedent, so it asserts nothing.');
        self::assertSame(array_keys(self::OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION),
            array_keys(array_intersect_key(self::OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION, $built)),
            'The supplier-trail antecedent is not in the spec, so the implication holds over nothing: was UpdateSupplier removed?');

        $missing = [];
        foreach (self::OPERATIONS_OWING_THE_SUPPLIER_TRAIL_DECISION as $operation => $carriers) {
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }

        self::assertSame([], $missing, \sprintf(
            "%s\n\nUpdateSupplier accepts the same five fields as UpdateCustomer, and the supplier trail is carried by these tests\n"
            ."(owner Q-S5, 2026-10-12): `supplier.created` `{}` per create and `supplier.updated` `{fields}` per CHANGING update,\n"
            ."names never values, diffed under `FOR NO KEY UPDATE`, no row on a no-op or a refusal; ONLY those two supplier events\n"
            ."are minted (`.deleted`/`.restored` with their writers, final RED M-A). Restore the test, or move its obligation to\n"
            ."another named test here, before removing it. Record: docs/session13/suppliers-s1-build-progress.md C2.",
            implode("\n", $missing),
        ));
    }

    /**
     * **The customer address trail** (suppliers slice 1 C2b) — an implication: while `CreateCustomerAddress` or
     * `UpdateCustomerAddress` is in the spec, every test named in {@see self::OPERATIONS_OWING_THE_ADDRESS_TRAIL} must exist.
     * It detects a removed or renamed carrier, not a weakened one. **Controls, same test:** the positive control; a
     * non-empty antecedent; and every antecedent must be BUILT (else the implication holds over nothing). Mutation: rename a
     * carrier → red naming it.
     */
    #[Test]
    public function noCustomerAddressWriteShipsWithoutItsTrail(): void
    {
        $built = $this->builtOperationIds();

        self::assertArrayHasKey(self::AN_OPERATION_ID_KNOWN_TO_BE_BUILT, $built,
            'Positive control: the generated spec no longer carries `operationId` the way this pin reads it.');
        self::assertNotSame([], self::OPERATIONS_OWING_THE_ADDRESS_TRAIL,
            'The address-trail implication has no antecedent, so it asserts nothing.');
        self::assertSame(array_keys(self::OPERATIONS_OWING_THE_ADDRESS_TRAIL),
            array_keys(array_intersect_key(self::OPERATIONS_OWING_THE_ADDRESS_TRAIL, $built)),
            'An address-trail antecedent is not in the spec, so the implication holds over nothing: was an address write removed?');

        $missing = [];
        foreach (self::OPERATIONS_OWING_THE_ADDRESS_TRAIL as $operation => $carriers) {
            foreach ($carriers as [$class, $method]) {
                if (!method_exists($class, $method)) {
                    $missing[] = $operation.' is built, and '.$class.'::'.$method.' no longer exists';
                }
            }
        }

        self::assertSame([], $missing, \sprintf(
            "%s\n\nThe owner ruled \"Record address changes\" (2026-10-12, F-12 / S4): `customer_address.created` `{}` per INSERT\n"
            ."(never on a replay) and `customer_address.updated` `{fields}` per CHANGING update, names never values, diffed under\n"
            ."`FOR NO KEY UPDATE`, no row on a no-op or a refusal. Restore the test, or move its obligation to another named test\n"
            ."here, before removing it. Record: docs/session13/suppliers-s1-build-progress.md C2b.",
            implode("\n", $missing),
        ));
    }

    /**
     * **`RESIDUAL_GAPS.md` G-18 (design §19 C4, R-C) — nothing stores `overdue`, because overdue is worked out when
     * shown** (owner ruling Q2, 2026-09-23). `Invoice::markOverdue()` and the stored value `overdue` are KEPT — the value
     * stays in `invoice_status_values` and in `invoice_tenant_due_idx`'s predicate — but nothing may reach them until the
     * owner rules G-18's closing option. A caller that stored `overdue` would split one fact in two: the wire derives
     * `overdue` from `due_at` on the database clock, and a stored copy written by a schedule would disagree with it.
     *
     * **The scan:** every `src/` file through `PhpSourceScan` (comments and docblocks are never literals, so prose
     * naming `markOverdue()` — this file's own, `InvoiceViews`' — is invisible): no method may CALL `markOverdue`, and no
     * string literal may write `overdue` into `invoice` (an `UPDATE`/`INSERT` naming `invoice` with `'overdue'`).
     * **Disclosed limit:** a write that binds `Invoice::STATUS_OVERDUE` as a parameter carries no literal and is not seen;
     * the call half catches the ORM route.
     * **Planted control, same test:** a scratch source with one call and one SQL literal must produce two violations.
     */
    #[Test]
    public function nothingStoresOverdueBecauseOverdueIsWorkedOutWhenShown(): void
    {
        $sources = [];
        foreach (PhpSourceScan::phpFilesUnder(\dirname(__DIR__, 2).'/src') as $file) {
            $sources[$file] = (string) file_get_contents($file);
        }
        self::assertGreaterThan(100, \count($sources), 'The scan found almost no source under src/, so it is blind.');

        self::assertSame([], self::overdueWriters($sources), \sprintf(
            "Something in src/ now stores `overdue` on an invoice:\n  %s\n\n"
            ."Owner ruling Q2 (2026-09-23): overdue is WORKED OUT WHEN SHOWN -- `status` reads `overdue` when an `issued`\n"
            ."invoice's `due_at` has passed on the database clock (InvoiceReader), and nothing stores it. There is no job\n"
            ."runner in this project. RESIDUAL_GAPS.md G-18 carries `markOverdue()` and the stored value; its triggers are\n"
            ."a job runner of any kind (cron + bin/console included) and the first reader of STORED `invoice.status` outside\n"
            ."the wire derivation. Closing options: (a) delete `markOverdue()` and drop `overdue` from the CHECK and the index\n"
            ."predicate, or (b) keep it and make the stored value agree with the derivation under a ruled schedule.\n"
            ."Rule G-18 first; then move this test deliberately.",
            implode("\n  ", self::overdueWriters($sources)),
        ));

        $plant = "<?php\nnamespace App\\Modules\\Nowhere;\nfinal class Nightly {\n"
            ."    public function run(object \$invoice, object \$c): void {\n"
            ."        \$invoice->markOverdue();\n"
            ."        \$c->executeStatement(\"UPDATE invoice SET status = 'overdue' WHERE due_at < now()\");\n"
            ."    }\n}\n";
        self::assertCount(2, self::overdueWriters(['plant.php' => $plant]),
            'A planted markOverdue() call and a planted SQL write of overdue did not both fail the scan, so it is not a check.');
    }

    /**
     * @param array<string, string> $sources path => contents
     *
     * @return list<string>
     */
    private static function overdueWriters(array $sources): array
    {
        $found = [];
        foreach ($sources as $path => $source) {
            foreach (PhpSourceScan::scan($source)['methods'] as $key => $method) {
                if (\in_array('markOverdue', $method['calls'], true)) {
                    $found[] = basename((string) $path).' '.$key.' calls markOverdue()';
                }
                foreach ($method['literals'] as $literal) {
                    $value = (string) $literal['value'];
                    if (1 === preg_match('/\b(UPDATE|INSERT\s+INTO)\s+invoice\b/i', $value) && str_contains($value, "'overdue'")) {
                        $found[] = basename((string) $path).' '.$key.' writes \'overdue\' in SQL';
                    }
                }
            }
        }

        return $found;
    }


    /**
     * **`RESIDUAL_GAPS.md` G-91 (BK-11): a change to the separation-of-duty table or a default role can make people who
     * already hold two roles combine two separated duties, with no database edit** (SoD-5 did that on 2026-10-01 to every
     * `finance` + `warehouse_operator` holder). The grant routes refuse a new combination for such people, but they exist
     * until someone looks: this pins a fingerprint of `SeparationOfDuty` + `DefaultRoles::all()`
     * (`DutyCatalogueFingerprint::current()`), and the failure message carries what must be done before the pin moves.
     * `admin` and `viewer` are derived from the catalogue, so a catalogue change moves the pin too — correctly.
     *
     * **Positive control, same test:** the fingerprint of an in-memory copy with one code removed differs from `current()`.
     */
    #[Test]
    public function theDutyTableAndDefaultRolesAreTheOnesTheHeldConflictReportWasLastRunFor(): void
    {
        self::assertSame(self::DUTY_CATALOGUE_FINGERPRINT, DutyCatalogueFingerprint::current(),
            "SeparationOfDuty::ROWS or a default role (or the catalogue, through admin/viewer) changed. Before moving this pin:\n"
            ."run app:roles:reconcile --tenant for every non-demo tenant and act on held_separation_of_duty; check whether any\n"
            ."custom role now spans a row alone without every code on it (arm H cannot see that case; G-91); update G-91 and\n"
            .'the ledger. Then set DUTY_CATALOGUE_FINGERPRINT to DutyCatalogueFingerprint::current().');

        $rows = [];
        foreach (SeparationOfDuty::rowIds() as $id) {
            $rows[$id] = SeparationOfDuty::row($id);
        }
        $roles = DefaultRoles::all();
        self::assertSame(DutyCatalogueFingerprint::current(), DutyCatalogueFingerprint::of($rows, $roles), 'Control: of() over today\'s table is not current().');
        $reordered = $rows;
        $reordered['SoD-3']['controlled'] = array_reverse($reordered['SoD-3']['controlled']);
        self::assertSame(DutyCatalogueFingerprint::current(), DutyCatalogueFingerprint::of(array_reverse($reordered, true), $roles),
            'Control: typing order moved the fingerprint.');
        $planted = $rows;
        $planted['SoD-1']['controlled'] = array_values(array_diff($planted['SoD-1']['controlled'], ['purchase_order.cancel']));
        self::assertNotSame(DutyCatalogueFingerprint::current(), DutyCatalogueFingerprint::of($planted, $roles),
            'Control: removing a code from a SoD row did not move the fingerprint, so the pin is not a check.');
        $roles[DefaultRoles::PURCHASING_MANAGER] = array_values(array_diff($roles[DefaultRoles::PURCHASING_MANAGER], ['purchase_order.cancel']));
        self::assertNotSame(DutyCatalogueFingerprint::current(), DutyCatalogueFingerprint::of($rows, $roles),
            'Control: removing a code from a default role did not move the fingerprint.');
    }

    /**
     * **G-89's frontend trigger** (Low; owner `PO` + `UX`; `docs/RESIDUAL_GAPS.md` G-89): a lost, expired, dropped or
     * killed invitation has no resend. The owner answered the resend question on 2026-12-15: no resend for now, accepted
     * at Low with (a)+(c) as mitigation and a package that ships as BK-63a (this check, `User.has_password`) and BK-63b
     * (the first-password mail and the workspace arm) — `docs/design/g89-resend-recommendation.md` Revision 1 FINAL and
     * its owner ruling; `docs/session13/g89-has-password-design.md` Revision 1 FINAL step 6;
     * `docs/session13/s90-bk63-order-recommendation.md` Revision 1 — FINAL for 63a. **G-89 is NOT closed.**
     *
     * **What it checks: the TRIGGER, not the resend.** {@see self::g89Triggers()} returns one line per (a) page at or
     * below `/admin/users/new` (the shared URL model, {@see self::frontendPageUrl()}), or an intercepting segment that
     * renders Add person under `/admin/users/`; (b) source outside `src/generated/` naming `CreateUser` (whole word, so
     * `CreateUserInput` and `CreateUserInvitation` do not count; comments count, fail-closed); (c) source outside
     * `src/generated/` naming the users collection path (`/api/v1/users` or `/bff/api/users`, not followed by `/`, `-`,
     * a word character or `{`); (d) `frontend/scripts/api-surface.client-ops.json` wiring `CreateUser` for the browser.
     * The pin {@see self::G89_PIN} holds exactly the five lines Add person produces (it was empty until Add person was merged
     * into main); any other line, or one of the five going away, is red.
     *
     * **The consequent ({@see self::g89PackageMissing()}, `s90-bk63a-texts-red.md` H-1 and M-1).** Once the pin is
     * non-empty, BK-63b's two artefacts must exist and be in use: a public `#[Test]` method
     * `noWorkspaceIsCreatedOutsideTheDemoSeed` on this class whose body names `demo-seed.php` and calls `self::assert…`
     * ({@see self::g89WorkspaceArmPresent()}), and `PasswordResetRequestedHandler::FIRST_PASSWORD_BODY`, a non-empty
     * string the handler uses as `self::FIRST_PASSWORD_BODY` ({@see self::g89FirstPasswordBodyPresent()}). Both are read
     * through one probe ({@see self::g89Probe()}), the constant by reflection, which ignores visibility. Each missing
     * artefact is one line starting `BK-63b missing: `, a prefix the message does not hold, so a red run shows which
     * assertion failed; the consequent is asserted BEFORE the pin. It is live since the pin moved: removing either artefact
     * turns this method red. **Honest limit:** a deliberate stub that asserts nothing real, or a body constant used for the
     * wrong person, still passes; BK-63b's literal body pins and its mutations are the real guard. This is the backstop that
     * kept Add person out of main until both existed, and keeps both there while Add person is.
     *
     * **How Add person reached main (`s90-bk63a-texts-red.md` M-2).** It was built on a draft branch while BK-63b was not in
     * main. Its twin pin moved in `f0d9e6d`, the commit that landed it on `track/frontend-shell` after BK-63b was merged
     * back; this pin moved in the merge of that branch into main.
     *
     * **Honest limits.** A call naming neither the operation nor the collection path (a computed string, a path built
     * from parts) is invisible. A stub page satisfies nothing, because the pin is exact. The pin holds at most one
     * line per file for each trigger: once a file is pinned for naming CreateUser, a further use of CreateUser inside it
     * moves no line. A dynamic or catch-all segment
     * under `/admin/users` (`[id]`, `[...x]`, `[[...x]]`) that renders Add person at `/admin/users/new` is invisible to
     * (a); (b) and (d) carry it. Shared with noFrontendShipsWithoutThePickRouteCarry: an intercepting segment ABOVE
     * `users` (for example `(app)/admin/@modal/(.)users/new/page.tsx`) is not seen by the route scan, (a) included; (b)
     * and (d) carry it. The "first non-demo tenant" half of G-89's trigger is not checked here: it is detected,
     * for PHP code in backend/src, backend/bin and backend/migrations only, by noWorkspaceIsCreatedOutsideTheDemoSeed
     * (BK-63b), which refuses PHP code it reads, other than the demo seed, that creates a workspace a person can sign in
     * to; SQL the owner runs stays outside it. The walk domain is {@see self::frontendTree()}'s (`src/app` pages, `src/`
     * sources); `frontend/test` is not scanned.
     *
     * **Where it runs.** Merge-time backstop. The real-time guard is its frontend twin, the G-89 block of
     * `frontend/test/architecture.test.ts` (`FE-LEAD`), in the frontend since `8501777`, before Add person's build began.
     * The two pins hold the same five lines in the same order, kept equal by hand. The message below is the twin's
     * `G89_MESSAGE` byte for byte; the twin reads it from this file, so it is written as double-quoted literals only, the
     * last `$message = ` in this method. Its sentence "This pin keeps those lines empty" describes the pin before it moved;
     * it stays because both twins carry the same text.
     */
    #[Test]
    public function noFrontendCallsCreateUserWhileG89IsOpen(): void
    {
        // 1. Planted controls on the trigger function (the twin's table carries the same names and verdicts).
        $page = static fn (string $page): array => self::g89Triggers([$page], [], []);
        $source = static fn (string $text, string $path = 'lib/people/wired.ts'): array => self::g89Triggers([], [$path => $text], []);
        self::assertSame([], self::g89Triggers([], [], []), 'Planted control: an empty tree must hold no trigger line.');
        self::assertSame(['src/lib/people/wired.ts names CreateUser outside src/generated/'],
            $source("export const add = (caller: any) => caller.call('CreateUser', {}, {});"),
            'Planted control: a call naming CreateUser outside src/generated/ must trip (b).');
        self::assertSame([], $source("  CreateUser: { template: '/api/v1/users' },", 'generated/api-surface.server.ts'),
            'Planted control: CreateUser and the users path named only in src/generated/ must not trip.');
        self::assertSame([], $source('type T = CreateUserInput;'), 'Planted control: CreateUserInput is not CreateUser.');
        self::assertSame([], $source("caller.call('CreateUserInvitation', {}, {});"),
            'Planted control: CreateUserInvitation is not CreateUser (if the owner later orders it, the commit that builds it adds its own check).');
        self::assertSame(['src/lib/people/wired.ts names CreateUser outside src/generated/'], $source('// CreateUser'),
            'Planted control: a comment naming CreateUser must trip (b) (fail-closed).');
        foreach (["fetch('/bff/api/users', {});", "const u = '/bff/api/users?q=a';", "const u = '/api/v1/users';"] as $text) {
            self::assertSame(['src/lib/people/wired.ts names the users collection path outside src/generated/'], $source($text),
                \sprintf('Planted control: %s must trip (c).', $text));
        }
        foreach (["const u = '/bff/api/users/{id}';", "const u = '/api/v1/users/x/offered-roles';", "const u = '/bff/api/users-export';"] as $text) {
            self::assertSame([], $source($text), \sprintf('Planted control: %s is not the users collection path.', $text));
        }
        self::assertSame(['scripts/api-surface.client-ops.json wires CreateUser for the browser'],
            self::g89Triggers([], [], ['ListUsers', 'CreateUser']), 'Planted control: CreateUser in the client wiring list must trip (d).');
        self::assertSame([], self::g89Triggers([], [], ['ListUsers']), 'Planted control: ListUsers alone must not trip (d).');
        foreach ([
            '(app)/admin/users/new/page.tsx',
            '(app)/admin/(people)/users/new/page.tsx',
            '(app)/admin/users/new/x/page.tsx',
            '(app)/admin/users/new/[step]/page.tsx',
            '(app)/admin/users/@modal/(.)new/page.tsx',
            '(app)/admin/users/[id]/(..)new/page.tsx',
        ] as $tripping) {
            self::assertSame([\sprintf('the frontend serves a page at or below /admin/users/new (src/app/%s)', $tripping)], $page($tripping),
                \sprintf('Planted control: %s must trip (a).', $tripping));
        }
        foreach ([
            '(app)/admin/users/[id]/page.tsx',
            '_wip/admin/users/new/page.tsx',
            '(app)/admin/users/new/route.ts',
            '(dev)/component-preview/admin/users/new/page.tsx',
            '(app)/admin/users/newer/page.tsx',
            '(app)/customers/@modal/(.)new/page.tsx',
        ] as $quiet) {
            self::assertSame([], $page($quiet), \sprintf('Planted control: %s must not trip (a).', $quiet));
        }
        self::assertSame([
            'the frontend serves a page at or below /admin/users/new (src/app/(app)/admin/users/new/a/page.tsx)',
            'the frontend serves a page at or below /admin/users/new (src/app/(app)/admin/users/new/b/page.tsx)',
            'src/a.ts names CreateUser outside src/generated/',
            'src/z.ts names CreateUser outside src/generated/',
            'src/a.ts names the users collection path outside src/generated/',
            'scripts/api-surface.client-ops.json wires CreateUser for the browser',
        ], self::g89Triggers(
            ['(app)/admin/users/new/b/page.tsx', '(app)/admin/users/new/a/page.tsx'],
            ['z.ts' => 'CreateUser', 'a.ts' => "CreateUser '/bff/api/users'"],
            ['CreateUser'],
        ), 'Planted control: lines are pages first, then (b), (c), (d), each group in byte order.');

        // 2. Planted controls on the consequent and its two predicates (s90-bk63a-texts-red.md H-1, M-1).
        $armLine = 'BK-63b missing: OwedAmendmentTripwireTest::noWorkspaceIsCreatedOutsideTheDemoSeed (a public #[Test] method naming demo-seed.php and asserting)';
        $bodyLine = 'BK-63b missing: PasswordResetRequestedHandler::FIRST_PASSWORD_BODY (a non-empty string the handler uses as self::FIRST_PASSWORD_BODY)';
        self::assertSame([], self::g89PackageMissing([], false, false), 'Planted control: an empty pin owes nothing.');
        self::assertSame([$armLine], self::g89PackageMissing(['x'], false, true), 'Planted control: a moved pin without the workspace arm.');
        self::assertSame([$bodyLine], self::g89PackageMissing(['x'], true, false), 'Planted control: a moved pin without the first-password body.');
        self::assertSame([], self::g89PackageMissing(['x'], true, true), 'Planted control: a moved pin with both artefacts owes nothing.');
        $aTest = new \ReflectionMethod(self::class, 'noFrontendCallsCreateUserWhileG89IsOpen');
        $notATest = new \ReflectionMethod(self::class, 'g89Triggers');
        $goodArm = "\$x = file_get_contents('backend/bin/demo-seed.php');\nself::assertSame([], \$x);";
        self::assertFalse(self::g89WorkspaceArmPresent(null, $goodArm), 'Planted control: no method is no arm.');
        self::assertFalse(self::g89WorkspaceArmPresent($aTest, ''), 'Planted control: an empty #[Test] body is no arm.');
        self::assertFalse(self::g89WorkspaceArmPresent($aTest, 'self::assertTrue(true);'), 'Planted control: a body not naming demo-seed.php is no arm.');
        self::assertFalse(self::g89WorkspaceArmPresent($aTest, "// backend/bin/demo-seed.php\n"), 'Planted control: a body that asserts nothing is no arm.');
        self::assertFalse(self::g89WorkspaceArmPresent($notATest, $goodArm), 'Planted control: a private method without #[Test] is no arm.');
        $publicNotATest = new \ReflectionMethod(new class {
            public function t(): void
            {
            }
        }, 't');
        $testNotPublic = new \ReflectionMethod(new class {
            #[Test]
            protected function t(): void
            {
            }
        }, 't');
        self::assertFalse(self::g89WorkspaceArmPresent($publicNotATest, $goodArm), 'Planted control: a public method without #[Test] is no arm.');
        self::assertFalse(self::g89WorkspaceArmPresent($testNotPublic, $goodArm), 'Planted control: a #[Test] method that is not public is no arm.');
        self::assertTrue(self::g89WorkspaceArmPresent($aTest, $goodArm), 'Planted control: a public #[Test] body naming demo-seed.php and asserting is the arm.');
        $used = "    public const FIRST_PASSWORD_BODY = 'x';\n    \$body = strtr(self::FIRST_PASSWORD_BODY, []);";
        self::assertFalse(self::g89FirstPasswordBodyPresent(null, $used), 'Planted control: no constant is no body.');
        self::assertFalse(self::g89FirstPasswordBodyPresent('', $used), 'Planted control: an empty constant is no body.');
        self::assertFalse(self::g89FirstPasswordBodyPresent('x', "    public const FIRST_PASSWORD_BODY = 'x';"), 'Planted control: a constant the handler never uses is no body.');
        self::assertFalse(self::g89FirstPasswordBodyPresent('x', "    /** {@see self::FIRST_PASSWORD_BODY} */\n    public const FIRST_PASSWORD_BODY = 'x';"),
            'Planted control: a docblock naming the constant is no use of it.');
        self::assertTrue(self::g89FirstPasswordBodyPresent('x', $used), 'Planted control: a non-empty constant the handler uses is the body.');

        // 3. Real-tree controls.
        ['pages' => $pages, 'sources' => $sources] = self::frontendTree();
        $generated = array_filter($sources, static fn (string $text, string $path): bool => str_starts_with($path, 'generated/')
            && 1 === preg_match(self::G89_OPERATION_TOKEN, $text), \ARRAY_FILTER_USE_BOTH);
        self::assertNotSame([], $generated,
            'Positive control: frontend/src/generated/ no longer names CreateUser, so excluding it proves nothing about where the '
            .'boundary is. Re-derive the token or the folder.');
        $generatedPath = array_filter($sources, static fn (string $text, string $path): bool => str_starts_with($path, 'generated/')
            && 1 === preg_match(self::G89_PATH_TOKEN, $text), \ARRAY_FILTER_USE_BOTH);
        self::assertNotSame([], $generatedPath,
            'Positive control: frontend/src/generated/ no longer holds the users collection path, so excluding it proves nothing. '
            .'Re-derive the token or the folder.');
        $people = array_filter($sources, static fn (string $text, string $path): bool => !str_starts_with($path, 'generated/')
            && 1 === preg_match('/\bRestoreUser\b/', $text), \ARRAY_FILTER_USE_BOTH);
        self::assertNotSame([], $people,
            'Positive control: no file outside frontend/src/generated/ names RestoreUser, so the walk is not reading the people '
            .'files (src/lib/people/wired.ts) that a CreateUser call would sit beside.');
        $opsFile = \dirname(__DIR__, 3).'/frontend/'.self::CLIENT_OPS_FILE;
        self::assertFileExists($opsFile, 'Positive control: the client wiring list moved, so trigger (d) reads nothing.');
        $clientOps = json_decode((string) file_get_contents($opsFile), true);
        self::assertIsArray($clientOps, 'Positive control: the client wiring list is not a JSON list, so trigger (d) reads nothing.');
        self::assertContains('ListUsers', $clientOps, 'Positive control: the client wiring list no longer holds ListUsers, so it is not the list trigger (d) means.');
        // The probe's plumbing, on names that exist today (texts-RED H-1 fix 3).
        $plumbing = self::g89Probe('noFrontendCallsCreateUserWhileG89IsOpen', 'LINK_LIFETIME_SECONDS');
        self::assertNotNull($plumbing['method'], 'Positive control: the probe does not find a method this class holds.');
        self::assertStringContainsString('self::G89_PIN', $plumbing['methodSource'],
            'Positive control: the probe does not read the source of a method this class holds.');
        // Upper bound (bk63a-commit-red.md L-4). Each needle is built from two pieces, because this method's own source
        // holds these lines and would otherwise always contain it.
        self::assertStringNotContainsString('const '.'G89_PIN', $plumbing['methodSource'], 'Positive control: the probe reads past the end of the method.');
        self::assertStringNotContainsString("G-89's frontend ".'trigger', $plumbing['methodSource'], 'Positive control: the probe reads the docblock above the method.');
        self::assertSame(1800, $plumbing['constant'], 'Positive control: the probe does not read a constant the handler holds.');
        self::assertStringContainsString('const LINK_LIFETIME_SECONDS', $plumbing['handlerSource'],
            'Positive control: the probe does not read the handler source.');

        // 4. Mitigation (c) present: User.has_password is served, required, a non-null boolean. Keyed on the schema name.
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));
        $user = (array) ($spec['components']['schemas']['User'] ?? []);
        self::assertSame(['type' => 'boolean'], $user['properties']['has_password'] ?? null,
            'G-89 (c): the generated spec no longer serves User.has_password as a non-null boolean.');
        self::assertContains('has_password', (array) ($user['required'] ?? []), 'G-89 (c): User.has_password is no longer required.');

        $message = "G-89 (Low; owner PO + UX; docs/RESIDUAL_GAPS.md G-89): a lost, expired, dropped or killed invitation has no resend.\n"
            ."Its first trigger (\"a front end for /admin/users\") was crossed on 2026-10-28 by d0806d2 and went unrecorded; it was\n"
            ."re-anchored under the owner's delegation to: the first frontend commit that names CreateUser outside src/generated/,\n"
            ."names the users collection path, wires CreateUser for the browser, or serves a page at or below /admin/users/new\n"
            ."(Add person).\n"
            ."\n"
            ."This pin keeps those lines empty. Moving it is the deliberate act that says all of these hold IN THAT COMMIT:\n"
            ."  0. The frontend twin of this check existed on track/frontend-shell before Add person's build began\n"
            ."     (docs/design/people-g89-final-red.md H-3).\n"
            ."  1. The resend question stays as the owner answered it on 2026-12-15: no resend for now, accepted at Low (G-89's\n"
            ."     ruling bullet). If the owner later orders (b) a CreateUserInvitation operation or (d) an operator re-send, G-89\n"
            ."     records the new answer and its date. Under (b) the moving commit also demands CreateUserInvitation in the spec\n"
            ."     (keyed on the operationId) and T-U8b goes red by design.\n"
            ."  2. User.has_password is served (G-89 (c), docs/session13/g89-has-password-design.md). Screens say a person \"hasn't\n"
            ."     got a password yet\" only where has_password is false;\n"
            ."     until a screen shows it, the switch-off / switch-on / delete / restore confirmations keep (a)'s words;\n"
            ."     never \"never signed in\", \"has never set a password\" or\n"
            ."     \"can sign in\" (SQL can clear or forge the seal, G-12; a seal under a retired key reads true, G-75).\n"
            ."  3. Add person says how long the invitation lasts (IssueInvitationHandler::LINK_LIFETIME_SECONDS). It also gives the\n"
            ."     admin four facts to pass on if the invitation is lost: the sign-in web address; the workspace name exactly as it\n"
            ."     is typed at sign-in; the email saved for the person; and that, once the account is switched on, they can use\n"
            ."     'Forgot your password?', where a link lasts 30 minutes and at most three are sent to that person in 24 hours\n"
            ."     (PasswordResetRequestedHandler::LINK_LIFETIME_SECONDS and LINKS_PER_DAY; G-78). It promises no more: no mail\n"
            ."     goes to a switched-off person.\n"
            ."  4. The /reset-password copy fix and the Delete/Restore \"old password\" copy fix have landed (owner notice N-2).\n"
            ."  5. The frontend twin in frontend/test/architecture.test.ts moves in the same commit; its G89_MESSAGE equals this\n"
            ."     text byte for byte.\n"
            ."  6. BK-63b has landed. When a person with no password asks for a reset link, the mail (subject and text) asks them\n"
            ."     to choose a password for that workspace and does not talk about a reset\n"
            ."     (PasswordResetRequestedHandler::FIRST_PASSWORD_BODY). And noWorkspaceIsCreatedOutsideTheDemoSeed lets no PHP\n"
            ."     code it reads, except backend/bin/demo-seed.php, create a workspace a person can sign in to (test classes and\n"
            ."     SQL run by the owner are outside it); its message asks for CreateUserInvitation before the first non-demo\n"
            ."     workspace. In main, this check's consequent (g89PackageMissing) goes red if the pin moves before both exist\n"
            ."     and are in use. It cannot judge the wording or the scan: read the mail and the check before moving the pin.\n"
            ."     Sources: docs/design/g89-resend-recommendation.md Revision 1 FINAL and its owner ruling of 2026-12-15 (G-89).\n"
            ."Do not hand-edit this pin to green.";

        // 5. The consequent, BEFORE the pin: once the pin moves, BK-63b's two artefacts must exist and be in use.
        $probe = self::g89Probe('noWorkspaceIsCreatedOutsideTheDemoSeed', 'FIRST_PASSWORD_BODY');
        self::assertSame([], self::g89PackageMissing(
            self::G89_PIN,
            self::g89WorkspaceArmPresent($probe['method'], $probe['methodSource']),
            self::g89FirstPasswordBodyPresent(\is_string($probe['constant']) ? $probe['constant'] : null, $probe['handlerSource']),
        ), $message);

        // 6. The pin.
        self::assertSame(self::G89_PIN, self::g89Triggers($pages, $sources, $clientOps), $message);
    }

    /** G-89: the trigger lines the real tree is allowed to produce. Moved only by the commit the message describes. */
    private const G89_PIN = [
        'the frontend serves a page at or below /admin/users/new (src/app/(app)/admin/users/new/page.tsx)',
        'src/app/(app)/admin/users/new/page.tsx names CreateUser outside src/generated/',
        'src/app/(app)/admin/users/page.tsx names CreateUser outside src/generated/',
        'src/lib/people/wired.ts names CreateUser outside src/generated/',
        'scripts/api-surface.client-ops.json wires CreateUser for the browser',
    ];

    /** G-89 trigger (b): the create operation's operationId, whole word (`CreateUserInput`, `CreateUserInvitation` do not count). */
    private const G89_OPERATION_TOKEN = '/\bCreateUser\b/';

    /** G-89 trigger (c): the users collection path, not a member, sub-resource or longer path. */
    private const G89_PATH_TOKEN = '~(?:/api/v1|/bff/api)/users(?![-/A-Za-z0-9_{])~';

    /** G-89 trigger (a), L-1: an intercepting segment that renders Add person. */
    private const G89_INTERCEPTED_NEW = '/^(?:\(\.{1,3}\))+new$/D';

    /**
     * G-89's trigger lines: pages, then (b), then (c), then (d), each group in byte order (`SORT_STRING`).
     *
     * @param list<string>          $pages     files relative to `frontend/src/app`
     * @param array<string, string> $sources   contents of files, keyed by path relative to `frontend/src`
     * @param array<mixed>          $clientOps the client wiring list
     *
     * @return list<string>
     */
    private static function g89Triggers(array $pages, array $sources, array $clientOps): array
    {
        $lines = [];
        $addPersonPages = array_values(array_filter($pages, static function (string $page): bool {
            $url = self::frontendPageUrl($page);
            if (null === $url) {
                return false;
            }
            if ('/admin/users/new' === $url || str_starts_with($url, '/admin/users/new/')) {
                return true;
            }
            if (!str_starts_with($url, '/admin/users/')) {
                return false;
            }
            foreach (\array_slice(explode('/', $url), 3) as $segment) {
                if (1 === preg_match(self::G89_INTERCEPTED_NEW, $segment)) {
                    return true;
                }
            }

            return false;
        }));
        sort($addPersonPages, \SORT_STRING);
        foreach ($addPersonPages as $page) {
            $lines[] = \sprintf('the frontend serves a page at or below /admin/users/new (src/app/%s)', $page);
        }
        ksort($sources, \SORT_STRING);
        $outside = array_filter($sources, static fn (string $path): bool => !str_starts_with($path, 'generated/'), \ARRAY_FILTER_USE_KEY);
        foreach ($outside as $path => $text) {
            if (1 === preg_match(self::G89_OPERATION_TOKEN, $text)) {
                $lines[] = 'src/'.$path.' names CreateUser outside src/generated/';
            }
        }
        foreach ($outside as $path => $text) {
            if (1 === preg_match(self::G89_PATH_TOKEN, $text)) {
                $lines[] = 'src/'.$path.' names the users collection path outside src/generated/';
            }
        }
        if (\in_array('CreateUser', $clientOps, true)) {
            $lines[] = self::CLIENT_OPS_FILE.' wires CreateUser for the browser';
        }

        return $lines;
    }

    /**
     * G-89's consequent (`s90-bk63a-texts-red.md` H-1): `[]` while the pin is empty; otherwise one `BK-63b missing: ` line
     * per BK-63b artefact absent or unused.
     *
     * @param list<string> $pin
     *
     * @return list<string>
     */
    private static function g89PackageMissing(array $pin, bool $workspaceArmExists, bool $firstPasswordBodyExists): array
    {
        if ([] === $pin) {
            return [];
        }
        $missing = [];
        if (!$workspaceArmExists) {
            $missing[] = 'BK-63b missing: OwedAmendmentTripwireTest::noWorkspaceIsCreatedOutsideTheDemoSeed (a public #[Test] method naming demo-seed.php and asserting)';
        }
        if (!$firstPasswordBodyExists) {
            $missing[] = 'BK-63b missing: PasswordResetRequestedHandler::FIRST_PASSWORD_BODY (a non-empty string the handler uses as self::FIRST_PASSWORD_BODY)';
        }

        return $missing;
    }

    /**
     * BK-63b's workspace arm is present (texts-RED M-1): a public `#[Test]` method whose source names `demo-seed.php`
     * and calls `self::assert…`. A deliberate stub that asserts nothing real still passes; 63b's own mutations guard it.
     */
    private static function g89WorkspaceArmPresent(?\ReflectionMethod $method, string $methodSource): bool
    {
        return null !== $method
            && $method->isPublic()
            && [] !== $method->getAttributes(Test::class)
            && str_contains($methodSource, 'demo-seed.php')
            && str_contains($methodSource, 'self::assert');
    }

    /**
     * BK-63b's first-password body is present (texts-RED M-1): a non-empty string, used in the handler's CODE as
     * `self::FIRST_PASSWORD_BODY` (the declaration reads `const FIRST_PASSWORD_BODY`, and comments are dropped before
     * matching, so a docblock naming it is no use; `bk63a-commit-red.md` L-1).
     */
    private static function g89FirstPasswordBodyPresent(?string $value, string $handlerSource): bool
    {
        $code = '';
        foreach (token_get_all(str_starts_with($handlerSource, '<?php') ? $handlerSource : "<?php\n".$handlerSource) as $token) {
            if (\is_array($token) && (\T_COMMENT === $token[0] || \T_DOC_COMMENT === $token[0])) {
                continue;
            }
            $code .= \is_array($token) ? $token[1] : $token;
        }

        return null !== $value && '' !== $value && 1 === preg_match('/\bself::FIRST_PASSWORD_BODY\b/', $code);
    }

    /**
     * The one probe behind the consequent's real call: a method of this class with its source (the lines from its start
     * to its end), and a constant of `PasswordResetRequestedHandler` read by reflection (visibility ignored) with the
     * handler's source.
     *
     * @return array{method: ?\ReflectionMethod, methodSource: string, constant: mixed, handlerSource: string}
     */
    private static function g89Probe(string $methodName, string $constantName): array
    {
        $method = method_exists(self::class, $methodName) ? new \ReflectionMethod(self::class, $methodName) : null;
        $methodSource = '';
        if (null !== $method) {
            $lines = file((string) $method->getFileName()) ?: [];
            $methodSource = implode('', \array_slice($lines, (int) $method->getStartLine() - 1, (int) $method->getEndLine() - (int) $method->getStartLine() + 1));
        }
        $handler = new \ReflectionClass(PasswordResetRequestedHandler::class);

        return [
            'method' => $method,
            'methodSource' => $methodSource,
            'constant' => $handler->hasConstant($constantName) ? $handler->getConstant($constantName) : null,
            'handlerSource' => (string) file_get_contents((string) $handler->getFileName()),
        ];
    }

    /**
     * **G-89 / BK-63b: in the PHP it reads, a workspace is created only by the demo seed (and the sentinel migration).**
     * This arm's domain is PHP SOURCE under backend/src, backend/bin and backend/migrations, not the generated spec this
     * class's header describes, and it reads no docs, so it runs wherever the code is. Owner ruling 2026-12-15 (no resend
     * for now, accepted at Low only while every workspace is a demo one): before the first non-demo workspace,
     * CreateUserInvitation is built.
     *
     * Four routes: a raw INSERT/MERGE/COPY into tenant (WriteOwnershipTest::statementsIn, so quoted, schema-qualified,
     * escaped, commented, heredoc and dollar-quoted forms); any such statement whose table the scan cannot read, which fails
     * closed; an insert('tenant', …) call (DBAL or query builder, also with a named table: argument); and a Tenant
     * constructed (new Tenant, or new self / new static inside a class named Tenant). The pin is exact, both ways, and its
     * route lists are de-duplicated, so a second statement of a known route in a pinned place does not move it.
     *
     * It does NOT see: SQL the owner runs outside the code (psql with the owner DSN, G-12); test classes (TenancyTestCase,
     * AuthTestCase, TenantSettingsStorageTest insert tenants, and this arm's own probe); non-PHP files (infra/ scripts,
     * .sql, YAML, the Makefile); PHP files without a .php extension (bin/console, bin/phpunit, or any new extension-less
     * script under bin/) and PHP outside the three directories (config/, public/, tools/);
     * a table name passed to insert() in a variable or any class constant, or by a named table: argument that is not the
     * first argument; pg_insert, pg_copy_from and the PDO pgsql copy methods (none is used today); a lower-case merge/copy
     * into an unknown name such as TENANT (read as prose by the shared parser); a Tenant made through a use-as alias, a
     * variable or expression class name (`new $c`, `new (…)`), a subclass of Tenant, reflection or clone; SQL assembled from
     * keyword-less pieces, and database functions or triggers; an UPDATE that turns a demo workspace into a customer's.
     * The demo seed itself creates any slug on any database whose comment is erp-local-demo. It detects the trigger, not
     * whether CreateUserInvitation was built. 63a's source predicate (g89WorkspaceArmPresent) is also satisfied by this
     * method's message text; the anti-vacuity assertions are shown to fail by mutations MT-11, MT-11b and MT-11c, not by
     * 63a.
     */
    #[Test]
    public function noWorkspaceIsCreatedOutsideTheDemoSeed(): void
    {
        $firstThree = static fn (array $f): array => \array_slice($f, 0, 3);
        self::assertSame(self::WORKSPACE_CREATION_PROBE_EXPECTED, array_map($firstThree, self::workspaceCreationsIn(self::WORKSPACE_CREATION_PROBE, 'probe')),
            'The workspace-creation scan misreads its probe: every planted form must be found and no negative. If this is red, '
            .'the pin below holds over the wrong set.');

        $root = \dirname(__DIR__, 2);
        $byFile = [];
        $lines = [];
        $read = [];
        foreach (['src', 'bin', 'migrations'] as $dir) {
            foreach (PhpSourceScan::phpFilesUnder($root.'/'.$dir) as $path) {
                $at = substr($path, \strlen($root) + 1);
                $read[$dir][] = $at;
                foreach (self::workspaceCreationsIn((string) file_get_contents($path), $at) as [$class, $route, $where, $detail]) {
                    $byFile[$at][$class][] = $route;
                    $lines[] = '  '.$where.' '.$class.' '.$route.('' === $detail ? '' : ' — '.$detail);
                }
            }
        }
        foreach ($byFile as $file => $classes) {
            foreach ($classes as $class => $routes) {
                $byFile[$file][$class] = array_values(array_unique($routes));
            }
        }

        self::assertArrayHasKey('bin/demo-seed.php', $byFile, 'The scan no longer sees backend/bin/demo-seed.php creating a '
            .'workspace: it has gone blind.');
        self::assertArrayHasKey('migrations/Version20260906000100.php', $byFile, 'The scan no longer sees the sentinel tenant '
            .'in backend/migrations/Version20260906000100.php: it has gone blind there.');
        // Nothing under backend/src creates a workspace today, so no pin below would miss that directory.
        self::assertContains('src/Platform/Tenancy/Entity/Tenant.php', $read['src'] ?? [], 'The scan no longer reads backend/src: it has gone blind there.');

        $message = "A place in backend/src, backend/bin or backend/migrations now creates a workspace (a row in tenant), or writes a table\n"
            ."this scan cannot read (it fails closed), and it is not the demo seed (backend/bin/demo-seed.php) or the sentinel\n"
            ."migration; or a pinned place changed how it does so, or no longer does.\n"
            ."For a write the scan cannot read, write the table name as a lower-case literal SchemaManifest name (the problem text\n"
            ."below says why it could not be read); if that table is not tenant, nothing else is owed here. A migration cannot be\n"
            ."edited: pin it in WORKSPACE_CREATORS as unresolved, with a comment naming the table.\n"
            ."G-89 (RESIDUAL_GAPS.md): on 2026-12-15 the owner ruled no resend of a lost or expired invitation for now, accepted at Low\n"
            ."only while every workspace is a demo one. Before the first non-demo workspace is created, build (b) CreateUserInvitation\n"
            ."(a 'Resend invitation' operation, about 1-2 working days; docs/design/g89-resend-recommendation.md Revision 1 FINAL).\n"
            ."Then move WORKSPACE_CREATORS in the same commit that adds the new place.\n"
            ."Other gaps carry the same trigger, the first non-demo tenant or workspace. List the lines with\n"
            ."grep -n 'first non-demo' docs/RESIDUAL_GAPS.md and read each entry before that workspace is created.\n"
            ."This check reads PHP source only: SQL the owner runs outside the code, and test classes, are outside it. Found:\n"
            .implode("\n", $lines);
        self::assertSame(self::WORKSPACE_CREATORS, $byFile, $message);
    }

    /**
     * G-89 / BK-63b: the places allowed to create a workspace, file => class => routes. Moved only by the commit that adds
     * a place, after the steps in noWorkspaceIsCreatedOutsideTheDemoSeed's message. Entries in scan order: backend/src,
     * then bin, then migrations, each by path; assertSame compares order too.
     */
    private const WORKSPACE_CREATORS = [
        'bin/demo-seed.php' => ['ErpDemoSeed\\Seeder' => ['statement']],
        // The sentinel tenant (no person can sign in to it), seeded by the first schema migration.
        'migrations/Version20260906000100.php' => ['DoctrineMigrations\\Version20260906000100' => ['statement']],
    ];

    /** BK-63b: every planted form the workspace-creation scan must find, and negatives it must not (the docblock, `tenant_settings`, a read, an UPDATE, a COPY TO, an option name, a static call, `new self` outside a class named Tenant). */
    private const WORKSPACE_CREATION_PROBE = <<<'PHP'
        <?php
        namespace App\Probe\Workspace;

        /** A docblock is not code: INSERT INTO tenant (id) VALUES (?) */
        final class WorkspaceProbe
        {
            private const SQL = 'INSERT INTO tenant (id) VALUES (?)';
            private const NOWDOC = <<<'SQL'
                INSERT INTO tenant (id) VALUES (?)
                SQL;
            public function p1(): void { $this->c->executeStatement('INSERT INTO tenant (id) VALUES (?)'); }
            public function p2(): void { $this->c->executeStatement(self::SQL); $this->c->executeStatement(self::NOWDOC); }
            public function p3(): void { $this->c->executeStatement("INSERT\tINTO\ntenant (id) VALUES (?)"); }
            public function p4(): void { $this->c->executeStatement('INSERT INTO "tenant" (id) VALUES (?)'); }
            public function p5(): void { $this->c->executeStatement('INSERT INTO public.tenant (id) VALUES (?)'); $this->c->executeStatement('INSERT INTO "public"."tenant" (id) VALUES (?)'); }
            public function p6(): void
            {
                $this->c->executeStatement(<<<SQL
                    INSERT INTO tenant (id) VALUES ({$x})
                    SQL);
            }
            public function p7(): void { $this->c->executeStatement('INSERT /* x */ INTO tenant (id) VALUES (?)'); }
            public function p8(): void { $this->c->executeStatement('MERGE INTO tenant t USING (SELECT 1 AS id) s ON t.id = s.id WHEN NOT MATCHED THEN INSERT (id) VALUES (s.id)'); $this->c->executeStatement('COPY tenant (id) FROM STDIN'); }
            public function p9(): void { $this->c->executeStatement('INSERT INTO TENANT (id) VALUES (?)'); }
            public function p10(): void { $this->c->executeStatement("INSERT INTO {$t} (id) VALUES (?)"); }
            public function p11(): void { $c->insert('tenant', ['id' => 'x']); $qb->insert('"public"."tenant"'); $c->insert(table: 'tenant', data: []); }
            public function p12(): void { $a = new Tenant('x'); $b = new \App\Platform\Tenancy\Entity\Tenant('x'); $d = new tenant('x'); }
            public function p13(): void { $this->c->executeStatement('DO $$BEGIN EXECUTE $q$INSERT INTO tenant (id) VALUES (1)$q$; END$$'); }
            public function negatives(): void
            {
                $this->c->executeStatement('INSERT INTO tenant_settings (id) VALUES (?)');
                $this->c->fetchOne('SELECT id FROM tenant');
                $this->c->executeStatement('UPDATE tenant SET status = ?');
                $this->c->executeStatement('COPY tenant TO STDOUT');
                $this->addOption('tenant', null);
                Tenant::statusPermitsLogin('active');
                $s = new self();
            }
        }

        final class Tenant
        {
            public static function make(): self { return new self(); }
            public static function late(): static { return new static(); }
        }

        final class tenant
        {
            public static function make(): self { return new self(); }
        }
        PHP;

    /**
     * BK-63b: read off the first run (2026-12-17) and pinned as `[class, route, at]`, each line checked against the probe's
     * planted forms (P1…P13, all found; no negative found). P12's lower-case row was added on 2026-12-18, the
     * lower-case class's row on 2026-12-22. Routes 1+2 first, then 3, then 4.
     */
    private const WORKSPACE_CREATION_PROBE_EXPECTED = [
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:7'], // P2, the private const
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:9'], // P2, the nowdoc const
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:11'], // P1
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:13'], // P3, escaped whitespace
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:14'], // P4, quoted
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:15'], // P5, schema-qualified
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:15'], // P5, both parts quoted
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:19'], // P6, heredoc
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:22'], // P7, a comment inside
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:23'], // P8, MERGE
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:23'], // P8, COPY FROM
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'unresolved', 'probe:24'], // P9, upper-case name
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'unresolved', 'probe:25'], // P10, interpolated
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'statement', 'probe:28'], // P13, dollar-quoted
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'insert-call', 'probe:26'], // P11, DBAL
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'insert-call', 'probe:26'], // P11, query builder, quoted and qualified
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'insert-call', 'probe:26'], // P11, named table:
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'new-tenant', 'probe:27'], // P12, short name
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'new-tenant', 'probe:27'], // P12, fully qualified
        ['App\\Probe\\Workspace\\WorkspaceProbe', 'new-tenant', 'probe:27'], // P12, lower-case
        ['App\\Probe\\Workspace\\Tenant', 'new-tenant', 'probe:43'], // new self in a class named Tenant
        ['App\\Probe\\Workspace\\Tenant', 'new-tenant', 'probe:44'], // new static in a class named Tenant
        ['App\\Probe\\Workspace\\tenant', 'new-tenant', 'probe:49'], // new self in a class named tenant, any letter case
    ];

    /**
     * BK-63b: the places in `$source` that create a workspace, as `[class, route, at, detail]`. Routes 1 and 2 come from
     * WriteOwnershipTest::statementsIn (an INSERT, MERGE or COPY into tenant: statement; one whose table the scan cannot
     * read: unresolved, failing closed); route 3 is an insert('tenant', …) call (insert-call); route 4 is a constructed
     * Tenant (new-tenant). Routes 3 and 4 name the innermost enclosing named class, as namespace\Class, tracked by brace
     * depth; (file) outside any class. Order: routes 1+2, then 3, then 4. Detail is the statement text plus its problem
     * (routes 1 and 2), otherwise empty.
     *
     * @return list<array{0: string, 1: string, 2: string, 3: string}>
     */
    private static function workspaceCreationsIn(string $source, string $at): array
    {
        $out = [];
        foreach (WriteOwnershipTest::statementsIn($source, $at) as $s) {
            if (1 !== preg_match('/^(?:INSERT|MERGE|COPY)\b/i', $s['statement'])) {
                continue;
            }
            if ('tenant' === $s['table']) {
                $out[] = [$s['class'], 'statement', $s['at'], $s['statement']];
            } elseif (null === $s['table']) {
                $out[] = [$s['class'], 'unresolved', $s['at'], $s['statement'].(null === $s['problem'] ? '' : ' ('.$s['problem'].')')];
            }
        }

        $namespace = PhpSourceScan::scan($source)['namespace'];
        $tokens = array_values(array_filter(token_get_all($source), static fn ($t): bool => !\is_array($t)
            || !\in_array($t[0], [\T_WHITESPACE, \T_COMMENT, \T_DOC_COMMENT], true)));
        $classAt = [];
        $depth = 0;
        $stack = [];
        $pending = null;
        foreach ($tokens as $i => $token) {
            $text = \is_array($token) ? $token[1] : $token;
            if (\is_array($token) && \in_array($token[0], [\T_CLASS, \T_INTERFACE, \T_TRAIT, \T_ENUM], true)
                && isset($tokens[$i + 1]) && \is_array($tokens[$i + 1]) && \T_STRING === $tokens[$i + 1][0]
                && !(isset($tokens[$i - 1]) && \is_array($tokens[$i - 1]) && \T_DOUBLE_COLON === $tokens[$i - 1][0])) {
                $pending = $tokens[$i + 1][1];
            }
            if ('{' === $text || (\is_array($token) && \in_array($token[0], [\T_CURLY_OPEN, \T_DOLLAR_OPEN_CURLY_BRACES], true))) {
                ++$depth;
                if (null !== $pending) {
                    $stack[] = [$pending, $depth];
                    $pending = null;
                }
            } elseif ('}' === $text) {
                if ([] !== $stack && end($stack)[1] === $depth) {
                    array_pop($stack);
                }
                --$depth;
            }
            $classAt[$i] = [] === $stack ? null : end($stack)[0];
        }
        $name = static fn (?string $class): string => ltrim($namespace.'\\'.($class ?? '(file)'), '\\');
        $line = static fn (int $i): string => $at.':'.(\is_array($tokens[$i]) ? $tokens[$i][2] : '?');

        $inserts = [];
        $news = [];
        foreach ($tokens as $i => $token) {
            if (!\is_array($token)) {
                continue;
            }
            // Route 3: ->insert( / ?->insert( / ::insert(, then optionally table:, then a literal naming tenant.
            if (\in_array($token[0], [\T_OBJECT_OPERATOR, \T_NULLSAFE_OBJECT_OPERATOR, \T_DOUBLE_COLON], true)
                && isset($tokens[$i + 1], $tokens[$i + 2]) && \is_array($tokens[$i + 1]) && \T_STRING === $tokens[$i + 1][0]
                && 0 === strcasecmp('insert', $tokens[$i + 1][1]) && '(' === $tokens[$i + 2]) {
                $j = $i + 3;
                if (isset($tokens[$j], $tokens[$j + 1]) && \is_array($tokens[$j]) && \T_STRING === $tokens[$j][0]
                    && 'table' === $tokens[$j][1] && ':' === $tokens[$j + 1]) {
                    $j += 2;
                }
                if (isset($tokens[$j]) && \is_array($tokens[$j]) && \T_CONSTANT_ENCAPSED_STRING === $tokens[$j][0]) {
                    $literal = $tokens[$j][1];
                    $value = PhpSourceScan::decode(substr($literal, 1, -1), "'" === $literal[0] ? 'single' : 'double');
                    if (1 === preg_match('/\A\s*(?:"?public"?\.)?"?tenant"?\s*\z/i', $value)) {
                        $inserts[] = [$name($classAt[$i]), 'insert-call', $line($j), ''];
                    }
                }
            }
            // Route 4: new Tenant / new …\Tenant, or new self / new static inside a class named Tenant. PHP class names are
            // case-insensitive, so both comparisons are too.
            if (\T_NEW === $token[0] && isset($tokens[$i + 1])) {
                $next = $tokens[$i + 1];
                if (\is_array($next) && \in_array($next[0], [\T_STRING, \T_NAME_QUALIFIED, \T_NAME_FULLY_QUALIFIED, \T_NAME_RELATIVE], true)
                    && 1 === preg_match('/(?:^|\\\\)Tenant$/Di', $next[1])) {
                    $news[] = [$name($classAt[$i]), 'new-tenant', $line($i), ''];
                } elseif (\is_array($next) && ((\T_STRING === $next[0] && 0 === strcasecmp('self', $next[1])) || \T_STATIC === $next[0])
                    && 0 === strcasecmp('Tenant', (string) $classAt[$i])) {
                    $news[] = [$name($classAt[$i]), 'new-tenant', $line($i), ''];
                }
            }
        }

        return [...$out, ...$inserts, ...$news];
    }

    /**
     * **The reorder list may not gain pages while Overview reads it as one whole answer** (`RESIDUAL_GAPS.md` G-60).
     *
     * Red when both hold: `ListReorderSuggestions` declares a query parameter in the generated spec, and a file under
     * `frontend/src` outside `generated/` names that operation (whole word; comments count, as in
     * noFrontendCallsCreateUserWhileG89IsOpen). Any query parameter counts, a filter as much as a cursor.
     *
     * Overview's list (O-2) is what names it. Until that is merged, only `generated/` does, and this check is quiet either way.
     *
     * **What it cannot see:** a caller that never writes the operation's name (a computed string, or the path alone);
     * whether Overview has learned to read pages, so the commit that teaches it removes this check, and
     * `frontend/test/contract/reorderUnpaged.test.ts` with it;
     * paging that arrives without a declared query parameter; anything under `frontend/` outside `src/`.
     */
    #[Test]
    public function theReorderListGainsNoPagesWhileOverviewReadsItWhole(): void
    {
        // Planted controls: each condition alone is quiet, both together are not.
        $spec = static fn (array $own, array $shared = [], string $id = self::REORDER_LIST): array => [
            'paths' => ['/r' => ['parameters' => $shared, 'get' => ['operationId' => $id, 'parameters' => $own]]],
            'components' => ['parameters' => ['Page' => ['name' => 'cursor', 'in' => 'query']]],
        ];
        $query = ['name' => 'cursor', 'in' => 'query'];
        $header = ['name' => 'X-Thing', 'in' => 'header'];
        $call = "const a = await read('ListReorderSuggestions', { signal });";
        $named = ['lib/overview/load.ts' => $call];
        $line = ['src/lib/overview/load.ts names ListReorderSuggestions, which declares the query parameter(s) cursor'];
        foreach ([
            'neither' => [$spec([]), [], []],
            'paged only' => [$spec([$query]), [], []],
            'named only' => [$spec([]), $named, []],
            'paged and named' => [$spec([$query]), $named, $line],
            'paged at path level and named' => [$spec([], [$query]), $named, $line],
            'paged through a $ref and named' => [$spec([['$ref' => '#/components/parameters/Page']]), $named, $line],
            'paged through a $ref that does not resolve, and named' => [$spec([['$ref' => '#/components/parameters/Gone']]), $named,
                ['src/lib/overview/load.ts names ListReorderSuggestions, which declares the query parameter(s) #/components/parameters/Gone']],
            'a header parameter only, and named' => [$spec([$header]), $named, []],
            'another operation is paged' => [$spec([$query], [], 'ListItems'), $named, []],
            'paged, named in a comment' => [$spec([$query]), ['lib/overview/load.ts' => '// ListReorderSuggestions'], $line],
            'paged, named only in generated/' => [$spec([$query]), ['generated/api-surface.server.ts' => $call], []],
            'paged, a longer name' => [$spec([$query]), ['lib/overview/load.ts' => 'type T = ListReorderSuggestionsInput;'], []],
        ] as $case => [$document, $sources, $expected]) {
            self::assertSame($expected, self::reorderListDefects($document, $sources), 'Planted control: '.$case.'.');
        }

        // Real tree.
        $generated = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));
        self::assertNotNull(self::queryParametersOf($generated, self::REORDER_LIST),
            'Positive control: the generated spec has no ListReorderSuggestions, so this check reads the parameters of nothing. '
            .'If it was renamed, rename it here too.');
        self::assertContains('limit', self::queryParametersOf($generated, 'ListItems') ?? [],
            'Positive control: the query parameter limit of ListItems, a paged list, was not found, so one on the reorder list would not be either.');
        ['sources' => $sources] = self::frontendTree();
        self::assertNotSame([], self::handWrittenFilesNaming('GetReorderSummary', $sources),
            'Positive control: the scan does not find GetReorderSummary, which Overview reads, so it would not find '
            .'ListReorderSuggestions either.');
        self::assertNotSame([], array_filter($sources, static fn (string $text, string $path): bool => str_starts_with($path, 'generated/')
            && 1 === preg_match('/\b'.self::REORDER_LIST.'\b/', $text), \ARRAY_FILTER_USE_BOTH),
            'Positive control: frontend/src/generated/ no longer names ListReorderSuggestions, so excluding it proves nothing.');

        self::assertSame([], self::reorderListDefects($generated, $sources),
            'The reorder list now has pages, and Overview still reads it as one whole answer: people would see an error instead of the list. Change Overview first (G-60).');
    }

    /** The operation Overview reads as one whole answer. */
    private const REORDER_LIST = 'ListReorderSuggestions';

    /**
     * One line per hand-written file naming the reorder list, once that list declares a query parameter; otherwise `[]`.
     *
     * @param array<string, mixed>  $spec
     * @param array<string, string> $sources contents of files, keyed by path relative to `frontend/src`
     *
     * @return list<string>
     */
    private static function reorderListDefects(array $spec, array $sources): array
    {
        $parameters = self::queryParametersOf($spec, self::REORDER_LIST) ?? [];
        if ([] === $parameters) {
            return [];
        }

        return array_map(static fn (string $path): string => \sprintf('src/%s names %s, which declares the query parameter(s) %s',
            $path, self::REORDER_LIST, implode(', ', $parameters)), self::handWrittenFilesNaming(self::REORDER_LIST, $sources));
    }

    /**
     * The files outside `generated/` holding the operation's name as a whole word, in byte order.
     *
     * @param array<string, string> $sources contents of files, keyed by path relative to `frontend/src`
     *
     * @return list<string>
     */
    private static function handWrittenFilesNaming(string $operationId, array $sources): array
    {
        $files = array_keys(array_filter($sources, static fn (string $text, string $path): bool => !str_starts_with($path, 'generated/')
            && 1 === preg_match('/\b'.preg_quote($operationId, '/').'\b/', $text), \ARRAY_FILTER_USE_BOTH));
        sort($files, \SORT_STRING);

        return $files;
    }

    /**
     * The names of an operation's query parameters, its path's shared ones included; `null` when the spec has no such
     * operation. A `$ref` that does not resolve counts, under its own text, so an unreadable parameter is never missed.
     *
     * @param array<string, mixed> $spec
     *
     * @return list<string>|null
     */
    private static function queryParametersOf(array $spec, string $operationId): ?array
    {
        foreach (GeneratedSpec::operations($spec) as $data) {
            if ($operationId !== ($data['operation']['operationId'] ?? null)) {
                continue;
            }
            $names = [];
            foreach ([...($spec['paths'][$data['path']]['parameters'] ?? []), ...($data['operation']['parameters'] ?? [])] as $parameter) {
                $ref = $parameter['$ref'] ?? null;
                if (\is_string($ref)) {
                    $parameter = $spec['components']['parameters'][substr($ref, (int) strrpos($ref, '/') + 1)] ?? ['name' => $ref, 'in' => 'query'];
                }
                if ('query' === ($parameter['in'] ?? null)) {
                    $names[] = (string) ($parameter['name'] ?? '');
                }
            }

            return $names;
        }

        return null;
    }

    /**
     * The `operationId`s the generated spec carries, as a set. Every pin in this
     * class is keyed by `operationId` (§12.3: it is the §4.2 row name), never by a
     * path a builder chooses.
     *
     * @return array<string, true>
     */
    private function builtOperationIds(): array
    {
        $spec = GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));

        $built = [];
        foreach (GeneratedSpec::operations($spec) as $data) {
            $operationId = $data['operation']['operationId'] ?? null;
            if (\is_string($operationId) && '' !== $operationId) {
                $built[$operationId] = true;
            }
        }

        return $built;
    }

    /**
     * The pointer goes in the failure message, not in a list somebody has to
     * remember to read. Owner ruling 2026-09-18: the project's working notes' read-before list
     * is load-bearing *because* it is short, so a new obligation earns its place
     * at the point of use instead.
     *
     * @param array<string, string> $arrived
     */
    private function pointer(array $arrived): string
    {
        // Replaced WHOLE on 2026-09-29 by sales step 6 C7 with `SEC`'s text (`output9-sales-7-sec.md` §6.3(e), owner-
        // approved with A2.7 on 2026-09-23), written for the world after A2.1a: it is shared by every entry left in the
        // map (`IssueCreditNote`, `CreateSalesReturn`). A commit cannot contain its own hash, so C7 is cited by its dated
        // subject. The text it replaced asked for A2.1 whole and said "do not split it unasked" — the owner split it.
        return \sprintf(
            "%s has been built. ADR-008 A2.1 was applied in HALF by the commit 'Let an invoice issued in error be voided,\n"
            ."and take voiding off admin' of 2026-09-29 (A2.1a: invoice.void joined SoD-3's controlled half, `admin` 54 -> 53,\n"
            ."SEC-O-18 closed). The rest is owed by the operation(s) named above, IN THIS COMMIT (ADR-008 A2.7, owner ruling\n"
            ."2026-09-23):\n\n"
            ."  1. APPLIED 2026-10-01 by IssueCreditNote's commit (A2.1b): `credit_note.issue` entered SECURITY_MODEL.md §3,\n"
            ."     PermissionCatalogue, a `permission`-row migration, ADR-008 §2's SoD-3 row and SeparationOfDuty::ROWS together.\n"
            ."  2. APPLIED 2026-10-01 by CreateSalesReturn's commit (`sales_return.create`) and IssueCreditNote's (SoD-5 entered\n"
            ."     §2 and SeparationOfDuty::ROWS with its second code).\n"
            ."  3. Re-derive, never type: SeparationOfDutyTest's pins; `python3 docs/adr/sod_check.py` (it DERIVES `admin` and\n"
            ."     checks the SoD rows by EQUALITY since 'Let an invoice issued in error be voided, and take voiding off admin';\n"
            ."     paste its output). Expected after A2.1b and SoD-5: cover 5.\n"
            ."  4. Holders: only if `credit_note.issue`'s `permission` row pre-existed its SoD-3 entry, list every LIVE role,\n"
            ."     system or not, conferring it (excluding roles conferring tenant_settings.edit), per tenant, with a planted\n"
            ."     control; system roles -> data migration, composed roles -> the owner rules revoke or stand.\n"
            ."  5. V2-R-17 and V2-C-10 are owed by IssueCreditNote too -- see OPERATIONS_OWING_THE_INVOICE_CREDIT_FIELDS.\n\n"
            ."Full entry: DELIVERY_LEDGER.md R-39. Do not hand-edit this pin to green.",
            implode(', ', array_keys($arrived)),
        );
    }
}
