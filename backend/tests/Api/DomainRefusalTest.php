<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\Sales\Infrastructure\Entity\Invoice;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Modules\UserManagement\Infrastructure\Entity\AppUser;
use App\Platform\Domain\IllegalTransition;
use App\Platform\Http\Problem\ApiProblem;
use App\Tests\Support\StatusMachines;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * API-15's second half: *"the API operation surfaces that refusal as
 * `business-rule-violated`"*.
 *
 * ---------------------------------------------------------------------------
 * Why this test exists before any operation can raise the exception
 * ---------------------------------------------------------------------------
 * No §4.2 operation calls a transition method yet — `ApprovePurchaseOrder`,
 * `ConfirmSalesOrder` and `PayInvoice` are all owed. So the translation cannot be
 * exercised end-to-end, and the choice was between not building it and building
 * it with a test that drives the boundary directly.
 *
 * It is built, because the alternative is a landmine: the day the first operation
 * calls `place()` is Output 9's, its author has no reason to read §8.2, and an
 * entirely correct guard would answer a legal request with a 500 — E-2's
 * business-rule branch replaced by an unhandled `\DomainException`. Tying the
 * behaviour to the artifact now is the same move §14.2 item 14 makes for D-b.
 *
 * ---------------------------------------------------------------------------
 * Dispatched, not called
 * ---------------------------------------------------------------------------
 * The first version of this test invoked `FrameworkProblemTranslator` directly.
 * `RED`: that proves the `match` arm and the base-path scope and **not** that the
 * arm wins — a listener registered above priority 0 that turns any
 * `\DomainException` into a 500, or a change in API Platform's own error-listener
 * ordering, leaves a direct call green and production answering 500. The event is
 * therefore put through the container's real dispatcher at
 * `KernelEvents::EXCEPTION`, so what is asserted is the outcome of every
 * registered listener at its real priority.
 */
final class DomainRefusalTest extends KernelTestCase
{
    /**
     * The `<table>.<rule>` code each status machine produces. The **keys** are
     * derived — a fifth status machine makes this red rather than going
     * uncovered — and the values are literal, because a table name derived from
     * the same `#[ORM\Table]` attribute the production code reads would be the
     * check comparing itself.
     *
     * @var array<class-string, string>
     */
    private const PINNED_RULE_CODES = [
        \App\Modules\Sales\Infrastructure\Entity\Invoice::class => 'invoice.status_transition_is_legal',
        \App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder::class => 'purchase_order.status_transition_is_legal',
        \App\Modules\Sales\Infrastructure\Entity\SalesOrder::class => 'sales_order.status_transition_is_legal',
        \App\Platform\Tenancy\Entity\Tenant::class => 'tenant.status_transition_is_legal',
        // Roles slice 3 C1: the proposal's four transitions (§8.3), from `pending` only (M-16).
        \App\Modules\UserManagement\Infrastructure\Entity\RoleGrantProposal::class => 'role_grant_proposal.status_transition_is_legal',
    ];

    /**
     * **Mutation:** delete the `IllegalTransition` arm from
     * `FrameworkProblemTranslator::translate()`; the throwable is left unchanged
     * and the first assertion is red.
     */
    #[Test]
    public function anIllegalTransitionIsSurfacedAsBusinessRuleViolated(): void
    {
        $thrown = IllegalTransition::of(PurchaseOrder::class, 'place', PurchaseOrder::STATUS_RECEIVED, [PurchaseOrder::STATUS_DRAFT]);

        $problem = $this->dispatch($thrown, '/api/v1/purchase-orders/x/approval');

        self::assertInstanceOf(ApiProblem::class, $problem);
        self::assertSame('urn:erp:problem:business-rule-violated', $problem->getType());
        self::assertSame(409, $problem->getStatusCode());
        self::assertSame('purchase_order.'.IllegalTransition::RULE, $problem->getRule());
    }

    /**
     * §5.2's `detail`/`message` carries **nothing internal** — not the table, not
     * a stored status, not the PHP class, not an ADR section. A bare `of()` has no
     * sentence of its own, so this is the fallback reaching the wire (BK-50; until
     * then the body named the table and the statuses).
     *
     * Only `_`, `"` and `::` are banned, never method names: "cancel", "void" and
     * "confirm" are ordinary words in the entities' sentences.
     *
     * **Mutation:** pass `$e->getMessage()` in the translator arm instead of
     * `clientMessage()`; red — the body names `PurchaseOrder::place()`. **Second
     * mutation:** build the old table-and-status sentence in `of()`; red.
     */
    #[Test]
    public function theRefusalBodyNamesNoInternalIdentifier(): void
    {
        $thrown = IllegalTransition::of(PurchaseOrder::class, 'place', PurchaseOrder::STATUS_RECEIVED, [PurchaseOrder::STATUS_DRAFT]);

        $problem = $this->dispatch($thrown, '/api/v1/purchase-orders/x/approval');
        self::assertInstanceOf(ApiProblem::class, $problem);

        $detail = (string) $problem->getDetail();

        self::assertSame('This can\'t be done because of this record\'s current status.', $detail);
        foreach (['_', '"', '::'] as $internal) {
            self::assertStringNotContainsString($internal, $detail);
        }
        self::assertStringContainsString('PurchaseOrder::place()', $thrown->getMessage(), 'The developer-facing message lost the method.');

        // `because()`'s reasons cite internal documents; none of that reaches the wire.
        $sentinel = IllegalTransition::because(\App\Platform\Tenancy\Entity\Tenant::class, 'changeStatus', 'active', 'ADR-006 §2.1 step 2\'s sentinel is fixed.');
        self::assertStringNotContainsString('ADR-006', $sentinel->clientMessage());
        self::assertStringContainsString('ADR-006', $sentinel->getMessage(), 'The developer-facing message lost the reason.');
    }

    /**
     * **Every refusal a wrong status can cause on an order or an invoice, word for word (BK-50).** Driven through the
     * entity's own method, so a sentence filed under the wrong method or status is red. `Invoice::assertPayable()`
     * changes no status, so `TransitionGuardTest`'s derived cells never reach it; it is driven here.
     *
     * **Mutation:** swap two sentences in one of the entities' maps; red. **Second mutation:** drop `$sentences` from
     * `GuardsStatusTransitions`; red — every cell answers the fallback.
     */
    #[Test]
    public function everyStatusRefusalSaysWhatThePersonNeeds(): void
    {
        $at = new \DateTimeImmutable();
        $payer = (new \ReflectionClass(AppUser::class))->newInstanceWithoutConstructor();
        $confirm = static fn (SalesOrder $o) => $o->confirm($at, 1, true, true);
        $cancelSale = static fn (SalesOrder $o) => $o->cancel();
        $ship = static fn (SalesOrder $o) => $o->recordFulfilment(true);
        $approve = static fn (PurchaseOrder $o) => $o->place($at, 1, true, true, true);
        $cancelPurchase = static fn (PurchaseOrder $o) => $o->cancel();
        $receive = static fn (PurchaseOrder $o) => $o->recordReceipt(true);
        $payable = static fn (Invoice $i) => $i->assertPayable();
        $pay = static fn (Invoice $i) => $i->markPaid($at, $payer);
        $reverse = static fn (Invoice $i) => $i->reversePayment();
        $void = static fn (Invoice $i) => $i->void();

        $expected = [
            [SalesOrder::class, $confirm, SalesOrder::STATUS_CONFIRMED, 'This sales order has already been confirmed.'],
            [SalesOrder::class, $confirm, SalesOrder::STATUS_PARTIALLY_FULFILLED, 'This sales order has already been confirmed.'],
            [SalesOrder::class, $confirm, SalesOrder::STATUS_FULFILLED, 'This sales order has already been confirmed.'],
            [SalesOrder::class, $confirm, SalesOrder::STATUS_CANCELLED, 'This sales order has been cancelled, so it can\'t be confirmed.'],
            [SalesOrder::class, $cancelSale, SalesOrder::STATUS_FULFILLED, 'This sales order has been shipped in full, so it can\'t be cancelled.'],
            [SalesOrder::class, $cancelSale, SalesOrder::STATUS_CANCELLED, 'This sales order is already cancelled.'],
            [SalesOrder::class, $ship, SalesOrder::STATUS_DRAFT, 'This sales order hasn\'t been confirmed, so nothing can be shipped against it yet.'],
            [SalesOrder::class, $ship, SalesOrder::STATUS_FULFILLED, 'Everything on this sales order has already been shipped.'],
            [SalesOrder::class, $ship, SalesOrder::STATUS_CANCELLED, 'This sales order has been cancelled, so nothing can be shipped against it.'],
            [PurchaseOrder::class, $approve, PurchaseOrder::STATUS_ORDERED, 'This purchase order has already been approved.'],
            [PurchaseOrder::class, $approve, PurchaseOrder::STATUS_PARTIALLY_RECEIVED, 'This purchase order has already been approved.'],
            [PurchaseOrder::class, $approve, PurchaseOrder::STATUS_RECEIVED, 'This purchase order has already been approved.'],
            [PurchaseOrder::class, $approve, PurchaseOrder::STATUS_CANCELLED, 'This purchase order has been cancelled, so it can\'t be approved.'],
            [PurchaseOrder::class, $cancelPurchase, PurchaseOrder::STATUS_RECEIVED, 'This purchase order has been received in full, so it can\'t be cancelled.'],
            [PurchaseOrder::class, $cancelPurchase, PurchaseOrder::STATUS_CANCELLED, 'This purchase order is already cancelled.'],
            [PurchaseOrder::class, $receive, PurchaseOrder::STATUS_DRAFT, 'This purchase order hasn\'t been approved, so nothing can be received against it yet.'],
            [PurchaseOrder::class, $receive, PurchaseOrder::STATUS_RECEIVED, 'Everything on this purchase order has been received.'],
            [PurchaseOrder::class, $receive, PurchaseOrder::STATUS_CANCELLED, 'This purchase order has been cancelled, so nothing can be received against it.'],
            [Invoice::class, $payable, Invoice::STATUS_PAID, 'This invoice has already been marked paid.'],
            [Invoice::class, $payable, Invoice::STATUS_VOID, 'This invoice has been voided, so it can\'t be marked paid.'],
            [Invoice::class, $pay, Invoice::STATUS_PAID, 'This invoice has already been marked paid.'],
            [Invoice::class, $pay, Invoice::STATUS_VOID, 'This invoice has been voided, so it can\'t be marked paid.'],
            [Invoice::class, $reverse, Invoice::STATUS_ISSUED, 'This invoice isn\'t marked paid, so there is no payment to reverse.'],
            [Invoice::class, $reverse, Invoice::STATUS_OVERDUE, 'This invoice isn\'t marked paid, so there is no payment to reverse.'],
            [Invoice::class, $reverse, Invoice::STATUS_VOID, 'This invoice has been voided, so there is no payment to reverse.'],
            [Invoice::class, $void, Invoice::STATUS_PAID, 'This invoice is marked paid, so it can\'t be voided.'],
            [Invoice::class, $void, Invoice::STATUS_VOID, 'This invoice has already been voided.'],
        ];

        foreach ($expected as $n => [$entity, $act, $status, $sentence]) {
            $subject = (new \ReflectionClass($entity))->newInstanceWithoutConstructor();
            (new \ReflectionProperty($entity, 'status'))->setValue($subject, $status);

            $refusal = null;
            try {
                $act($subject);
            } catch (IllegalTransition $e) {
                $refusal = $e;
            }

            self::assertInstanceOf(IllegalTransition::class, $refusal, \sprintf('Case %d (%s from "%s") was not refused.', $n, $entity, $status));
            self::assertSame($sentence, $refusal->clientMessage(), \sprintf('Case %d: %s from "%s".', $n, $refusal->method(), $status));
        }
    }

    /**
     * The rule code is derived from the entity's `#[ORM\Table]`, so every status
     * machine gets the `<table>.<rule>` form §5.2's two existing rules already use
     * rather than a name somebody typed.
     *
     * **Mutation:** hard-code the table half in `IllegalTransition::tableOf()` as
     * `'purchase_order'`; red on `invoice`. **Second mutation:** give another
     * entity a status machine; red on the derived-key assertion.
     */
    #[Test]
    public function theRuleCodeNamesTheEntitysOwnTable(): void
    {
        $pinned = array_keys(self::PINNED_RULE_CODES);
        sort($pinned);

        self::assertSame(StatusMachines::all(), $pinned, 'A status machine has no pinned rule code.');

        foreach (self::PINNED_RULE_CODES as $entity => $expected) {
            self::assertSame($expected, IllegalTransition::because($entity, 'x', 'y', 'z')->rule());
        }
    }

    /**
     * `GuardsStatusTransitions` passes `self::class`, not `static::class`, and the
     * difference is load-bearing: PHP does not inherit class attributes, and a
     * Doctrine proxy is a **subclass** of the entity. Under `static::class`,
     * `IllegalTransition::tableOf()` would find no `#[ORM\Table]` on the proxy and
     * throw `\LogicException`, turning every guarded refusal on a lazily-loaded
     * entity into a 500.
     *
     * `RED` found that nothing pinned it — the reflection rig never builds a
     * subclass — so a later *"modernise `self` to `static`"* edit would be green
     * here and broken in production. A plain subclass reproduces the attribute
     * lookup exactly, with no ORM involved.
     *
     * **Mutation:** change `self::class` to `static::class` in the trait; red with
     * `LogicException` instead of `IllegalTransition`.
     */
    #[Test]
    public function theGuardResolvesItsRuleCodeThroughASubclass(): void
    {
        $reflection = new \ReflectionClass(ProxyLikePurchaseOrder::class);
        $subject = $reflection->newInstanceWithoutConstructor();

        // Declared private on the parent, so it is reached through the declaring
        // class — which is also why a proxy cannot carry a copy of it.
        (new \ReflectionProperty(PurchaseOrder::class, 'status'))->setValue($subject, PurchaseOrder::STATUS_RECEIVED);

        self::assertSame([], $reflection->getAttributes(\Doctrine\ORM\Mapping\Table::class), 'The subclass inherited the attribute, so this test proves nothing.');

        try {
            $subject->place(new \DateTimeImmutable(), 1, true, true, true);
            self::fail('The guard did not refuse from "received".');
        } catch (IllegalTransition $e) {
            self::assertSame('purchase_order.'.IllegalTransition::RULE, $e->rule());
        }
    }

    /**
     * **Step 6a: the line guard is `place()`'s, not only the approval service's**
     * — on API-15's reasoning for the status guard, any caller of `place()` must
     * state a count and the entity refuses one below 1. Today the approval
     * service is the only caller, and the entity cannot check that the count it
     * is handed is true; that is the caller's job.
     *
     * It is its own rule code rather than `status_transition_is_legal`, because
     * the order is in the right status and the caller's remedy is different: add
     * a line, not wait for a status. Dispatched through the real listener so the
     * code that reaches the wire is asserted, not just the one the exception holds.
     */
    #[Test]
    public function placingAnOrderWithNoLiveLinesIsRefusedWithItsOwnRule(): void
    {
        $subject = self::purchaseOrderIn(PurchaseOrder::STATUS_DRAFT);

        $refusal = null;
        try {
            $subject->place(orderedAt: new \DateTimeImmutable(), liveLineCount: 0, warehouseIsLive: true, supplierIsLive: true, unchangedSinceRead: true);
        } catch (IllegalTransition $e) {
            $refusal = $e;
        }

        self::assertInstanceOf(IllegalTransition::class, $refusal, 'place() accepted an order with no live lines.');
        self::assertSame(PurchaseOrder::STATUS_DRAFT, $subject->getStatus(), 'The refusal ran after the status was written.');
        self::assertNull((new \ReflectionProperty(PurchaseOrder::class, 'orderedAt'))->getValue($subject),
            'The refusal ran after ordered_at was written.');

        $problem = $this->dispatch($refusal, '/api/v1/purchase-orders/x/approval');

        self::assertInstanceOf(ApiProblem::class, $problem);
        self::assertSame(409, $problem->getStatusCode());
        self::assertSame('urn:erp:problem:business-rule-violated', $problem->getType());
        self::assertSame('purchase_order.has_a_live_line', $problem->getRule());
        self::assertSame('This purchase order has no lines, so it can\'t be approved. It can be approved once it has at least one line.', $problem->getDetail());
        self::assertStringNotContainsString('PurchaseOrder', (string) $problem->getDetail());
        self::assertStringNotContainsString('place', (string) $problem->getDetail());
    }

    /**
     * The order inside `place()` is fixed: the status guard first, unchanged, so
     * a replayed approval of an order that is no longer `draft` is still told
     * *that* — the answer §6.1's `guard:` mechanism depends on — whatever its
     * lines are.
     *
     * **Mutation:** move the line guard above `refuseUnlessStatusIsOneOf()`;
     * red — the rule is `has_a_live_line`.
     */
    #[Test]
    public function theStatusGuardRunsBeforeTheLineGuard(): void
    {
        $subject = self::purchaseOrderIn(PurchaseOrder::STATUS_ORDERED);

        try {
            $subject->place(orderedAt: new \DateTimeImmutable(), liveLineCount: 0, warehouseIsLive: true, supplierIsLive: true, unchangedSinceRead: true);
            self::fail('place() accepted an order that is not a draft.');
        } catch (IllegalTransition $e) {
            self::assertSame('purchase_order.'.IllegalTransition::RULE, $e->rule());
        }
    }

    /**
     * **BK-40 (`API.md` §8.1 step 4a): an order that changed since it was read is not placed**, with its own rule code and
     * sentence, dispatched through the real listener. Every later precondition fails here too, so this also holds the
     * version guard ahead of the line, warehouse and supplier guards.
     */
    #[Test]
    public function placingAnOrderThatChangedSinceItWasReadIsRefusedBeforeEveryOtherPrecondition(): void
    {
        $subject = self::purchaseOrderIn(PurchaseOrder::STATUS_DRAFT);

        $refusal = null;
        try {
            $subject->place(orderedAt: new \DateTimeImmutable(), liveLineCount: 0, warehouseIsLive: false, supplierIsLive: false, unchangedSinceRead: false);
        } catch (IllegalTransition $e) {
            $refusal = $e;
        }

        self::assertInstanceOf(IllegalTransition::class, $refusal, 'place() accepted an order that changed since it was read.');
        self::assertSame(PurchaseOrder::STATUS_DRAFT, $subject->getStatus(), 'The refusal ran after the status was written.');

        $problem = $this->dispatch($refusal, '/api/v1/purchase-orders/x/approval');

        self::assertInstanceOf(ApiProblem::class, $problem);
        self::assertSame(409, $problem->getStatusCode());
        self::assertSame('urn:erp:problem:business-rule-violated', $problem->getType());
        self::assertSame('purchase_order.changed_since_read', $problem->getRule());
    }

    /**
     * **Five-calls follow-up (2026-09-13): the warehouse guard runs after the
     * line guard.** An empty draft against an archived warehouse is told to add a
     * line, as it was before the warehouse guard existed — so no response step
     * 6a shipped changes, and §8.1's list grows at its end rather than being
     * renumbered. `TransitionGuardTest::theStatusGuardRefusesBeforeAnyPreconditionDoes`
     * derives the status-first half for this parameter; it refuses one
     * precondition at a time, so the order between the two preconditions is
     * this test's alone.
     *
     * **Mutation:** move the warehouse guard above the line guard in `place()`;
     * red — the rule is `warehouse_is_live`.
     */
    #[Test]
    public function theLineGuardRunsBeforeTheWarehouseGuard(): void
    {
        $subject = self::purchaseOrderIn(PurchaseOrder::STATUS_DRAFT);

        try {
            $subject->place(orderedAt: new \DateTimeImmutable(), liveLineCount: 0, warehouseIsLive: false, supplierIsLive: true, unchangedSinceRead: true);
            self::fail('place() accepted an empty draft against an archived warehouse.');
        } catch (IllegalTransition $e) {
            self::assertSame('purchase_order.has_a_live_line', $e->rule());
        }
    }

    /**
     * **C5 C1 (owner Q-S2; `API.md` §8.1 step 6b): an order is not placed with an archived supplier**, with its own
     * rule code, dispatched through the real listener so the code that reaches the wire is asserted.
     *
     * **Mutation:** make `place()` ignore `$supplierIsLive`; red here and in
     * `PurchaseOrderApprovalTest::anOrderWhoseSupplierWasArchivedAfterItWasRaisedCannotBeApproved`.
     */
    #[Test]
    public function placingAnOrderWithAnArchivedSupplierIsRefusedWithItsOwnRule(): void
    {
        $subject = self::purchaseOrderIn(PurchaseOrder::STATUS_DRAFT);

        $refusal = null;
        try {
            $subject->place(orderedAt: new \DateTimeImmutable(), liveLineCount: 1, warehouseIsLive: true, supplierIsLive: false, unchangedSinceRead: true);
        } catch (IllegalTransition $e) {
            $refusal = $e;
        }

        self::assertInstanceOf(IllegalTransition::class, $refusal, 'place() accepted an order whose supplier is archived.');
        self::assertSame(PurchaseOrder::STATUS_DRAFT, $subject->getStatus(), 'The refusal ran after the status was written.');
        self::assertNull((new \ReflectionProperty(PurchaseOrder::class, 'orderedAt'))->getValue($subject),
            'The refusal ran after ordered_at was written.');

        $problem = $this->dispatch($refusal, '/api/v1/purchase-orders/x/approval');

        self::assertInstanceOf(ApiProblem::class, $problem);
        self::assertSame(409, $problem->getStatusCode());
        self::assertSame('urn:erp:problem:business-rule-violated', $problem->getType());
        self::assertSame('purchase_order.supplier_is_live', $problem->getRule());
        self::assertStringNotContainsString('PurchaseOrder', (string) $problem->getDetail());
    }

    /**
     * **Step 6b runs after step 6** (C5 C1; design rev 0 §2.3 item 2, "warehouse wins when both are archived"): a draft
     * whose warehouse and supplier are both archived is told about the warehouse, as it was before the supplier guard
     * existed, so no response step 6 shipped changes and §8.1's list grows at its end.
     *
     * **Mutation:** move the supplier guard above the warehouse guard; red — the rule is `supplier_is_live`.
     */
    #[Test]
    public function theWarehouseGuardRunsBeforeTheSupplierGuard(): void
    {
        $subject = self::purchaseOrderIn(PurchaseOrder::STATUS_DRAFT);

        try {
            $subject->place(orderedAt: new \DateTimeImmutable(), liveLineCount: 1, warehouseIsLive: false, supplierIsLive: false, unchangedSinceRead: true);
            self::fail('place() accepted a draft whose warehouse and supplier are both archived.');
        } catch (IllegalTransition $e) {
            self::assertSame('purchase_order.warehouse_is_live', $e->rule());
        }
    }

    /**
     * **C5 C3 (owner Q-2; `SalesOrderConfirmation` step 5b): an order is not confirmed to an archived customer**, with
     * its own rule code, dispatched through the real listener so the code that reaches the wire is asserted. The sales
     * twin of `placingAnOrderWithAnArchivedSupplierIsRefusedWithItsOwnRule`.
     *
     * **Mutation:** make `confirm()` ignore `$customerIsLive`; red here and in
     * `SalesOrderConfirmTest::anOrderWhoseCustomerWasArchivedAfterItWasRaisedCannotBeConfirmed`.
     */
    #[Test]
    public function confirmingAnOrderWithAnArchivedCustomerIsRefusedWithItsOwnRule(): void
    {
        $subject = self::salesOrderIn(SalesOrder::STATUS_DRAFT);

        $refusal = null;
        try {
            $subject->confirm(orderedAt: new \DateTimeImmutable(), liveLineCount: 1, customerIsLive: false, unchangedSinceRead: true);
        } catch (IllegalTransition $e) {
            $refusal = $e;
        }

        self::assertInstanceOf(IllegalTransition::class, $refusal, 'confirm() accepted an order whose customer is archived.');
        self::assertSame(SalesOrder::STATUS_DRAFT, $subject->getStatus(), 'The refusal ran after the status was written.');
        self::assertNull((new \ReflectionProperty(SalesOrder::class, 'orderedAt'))->getValue($subject),
            'The refusal ran after ordered_at was written.');

        $problem = $this->dispatch($refusal, '/api/v1/sales-orders/x/confirmation');

        self::assertInstanceOf(ApiProblem::class, $problem);
        self::assertSame(409, $problem->getStatusCode());
        self::assertSame('urn:erp:problem:business-rule-violated', $problem->getType());
        self::assertSame('sales_order.customer_is_live', $problem->getRule());
        self::assertStringNotContainsString('SalesOrder', (string) $problem->getDetail());
    }

    /**
     * **Step 5b runs after step 5** (C5 C3): an empty draft whose customer is archived is still told to add a line, as
     * it was before the customer guard existed, so no response the line guard shipped changes.
     *
     * **Mutation:** move the customer guard above the line guard; red — the rule is `customer_is_live`.
     */
    #[Test]
    public function theLineGuardRunsBeforeTheCustomerGuard(): void
    {
        $subject = self::salesOrderIn(SalesOrder::STATUS_DRAFT);

        try {
            $subject->confirm(orderedAt: new \DateTimeImmutable(), liveLineCount: 0, customerIsLive: false, unchangedSinceRead: true);
            self::fail('confirm() accepted an empty draft whose customer is archived.');
        } catch (IllegalTransition $e) {
            self::assertSame('sales_order.has_a_live_line', $e->rule());
        }
    }

    /**
     * **BK-66 (`SalesOrderConfirmation` step 4a): an order that changed since it was read is not confirmed**, with its own
     * rule code, dispatched through the real listener. Every later precondition fails here too, so this also holds the
     * version guard ahead of the line and customer guards.
     */
    #[Test]
    public function confirmingAnOrderThatChangedSinceItWasReadIsRefusedBeforeEveryOtherPrecondition(): void
    {
        $subject = self::salesOrderIn(SalesOrder::STATUS_DRAFT);

        $refusal = null;
        try {
            $subject->confirm(orderedAt: new \DateTimeImmutable(), liveLineCount: 0, customerIsLive: false, unchangedSinceRead: false);
        } catch (IllegalTransition $e) {
            $refusal = $e;
        }

        self::assertInstanceOf(IllegalTransition::class, $refusal, 'confirm() accepted an order that changed since it was read.');
        self::assertSame(SalesOrder::STATUS_DRAFT, $subject->getStatus(), 'The refusal ran after the status was written.');

        $problem = $this->dispatch($refusal, '/api/v1/sales-orders/x/confirmation');

        self::assertInstanceOf(ApiProblem::class, $problem);
        self::assertSame(409, $problem->getStatusCode());
        self::assertSame('urn:erp:problem:business-rule-violated', $problem->getType());
        self::assertSame('sales_order.changed_since_read', $problem->getRule());
    }

    private static function salesOrderIn(string $status): SalesOrder
    {
        $subject = (new \ReflectionClass(SalesOrder::class))->newInstanceWithoutConstructor();
        (new \ReflectionProperty(SalesOrder::class, 'status'))->setValue($subject, $status);

        return $subject;
    }

    private static function purchaseOrderIn(string $status): PurchaseOrder
    {
        $subject = (new \ReflectionClass(PurchaseOrder::class))->newInstanceWithoutConstructor();
        (new \ReflectionProperty(PurchaseOrder::class, 'status'))->setValue($subject, $status);

        return $subject;
    }

    /**
     * The listener stays scoped to the API base path. A domain exception raised by
     * a console command or a future non-API controller is not turned into a
     * problem+json document.
     *
     * **Mutation:** delete the `str_starts_with($request->getPathInfo(), …)` early
     * return; red.
     */
    #[Test]
    public function aDomainRefusalOutsideTheApiPathIsLeftAlone(): void
    {
        $thrown = IllegalTransition::of(PurchaseOrder::class, 'place', PurchaseOrder::STATUS_RECEIVED, [PurchaseOrder::STATUS_DRAFT]);

        self::assertSame($thrown, $this->dispatch($thrown, '/_profiler/latest'));
    }

    private function dispatch(\Throwable $thrown, string $path): \Throwable
    {
        self::bootKernel();

        $dispatcher = self::getContainer()->get('event_dispatcher');
        \assert($dispatcher instanceof EventDispatcherInterface);

        $kernel = self::getContainer()->get('http_kernel');
        \assert($kernel instanceof HttpKernelInterface);

        $request = Request::create($path, 'POST');
        // Set for the same reason API Platform sets it: without it the listener
        // renders the response itself, which is the routing-failure path and not
        // the one an operation's refusal takes.
        $request->attributes->set('_api_resource_class', PurchaseOrder::class);

        $event = new ExceptionEvent($kernel, $request, HttpKernelInterface::MAIN_REQUEST, $thrown);
        $dispatcher->dispatch($event, KernelEvents::EXCEPTION);

        return $event->getThrowable();
    }
}

/**
 * Stands in for a Doctrine proxy: a subclass of a mapped entity, which is the
 * shape that makes `static::class` wrong. Declared here rather than generated,
 * because what is being pinned is PHP's attribute-inheritance rule and not
 * anything about the ORM.
 */
final class ProxyLikePurchaseOrder extends PurchaseOrder
{
}
