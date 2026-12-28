<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\Ask;
use App\Modules\Ai\Application\AskAnswerer;
use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\AskDeadline;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\Ai\Application\AskTools;
use App\Modules\Ai\Application\AskWording;
use App\Modules\Ai\Application\ModelFailed;
use App\Modules\AuditLog\Application\Contract\AiQuestionLog;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Security\Identity;
use App\Tests\Api\TransactionBoundaryTest;
use App\Tests\Support\FakeModelClient;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\Exception as DriverError;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\Test;
use Psr\Clock\ClockInterface;
use Psr\Log\AbstractLogger;
use Symfony\Component\Clock\Clock;
use Symfony\Component\Clock\MockClock;
use Symfony\Component\Clock\NativeClock;
use Symfony\Component\Uid\Uuid;

/**
 * **`AskAssistant` and `GetAssistantTopics` over HTTP**, with a fake model. The sentences are `AskWordingTest`'s, the provider is
 * `CloudflareModelClientTest`'s, and the limits' own rules are `AiQuestionLogTest`'s: here is what a caller gets and what is left behind.
 */
final class AskAssistantTest extends AskToolTestCase
{
    /** @var array<string, array{method: string, path: string}> */
    public const PINNED_ASK_OPERATIONS = [
        'AskAssistant' => ['method' => 'POST', 'path' => '/ai/ask'],
        'GetAssistantTopics' => ['method' => 'GET', 'path' => '/ai/topics'],
    ];

    private const REORDER_CODES = ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'];

    protected function setUp(): void
    {
        parent::setUp();
        // Not a workspace's table, so the shared truncate doesn't reach it.
        $this->owner()->executeStatement('TRUNCATE ai_budget_day');
    }

    protected function tearDown(): void
    {
        Clock::set(new NativeClock());
        // Workspaces outlive a test, and two tests here take this one out of the list.
        $this->owner()->executeStatement("UPDATE tenant SET slug = 'tenant-a' WHERE id = ?::uuid", [self::TENANT_A]);
        parent::tearDown();
    }

    #[Test]
    public function theAiPathDeclaresExactlyThePinnedOperations(): void
    {
        $declared = [];
        foreach (TransactionBoundaryTest::contractOperations() as $name => $operation) {
            if (1 === preg_match('#^/ai(/|$)#', (string) $operation->getUriTemplate())) {
                $declared[$name] = ['method' => (string) $operation->getMethod(), 'path' => (string) $operation->getUriTemplate()];
            }
        }
        ksort($declared);
        self::assertSame(self::PINNED_ASK_OPERATIONS, $declared);
    }

    /** *Mutations:* reverse the parts; swap two figures of a row → red. */
    #[Test]
    public function twoTopicsGiveTwoPartsInTheOrderAsked(): void
    {
        $this->asksWith([...self::REORDER_CODES]);
        $supplier = $this->seedSupplier(self::TENANT_A, 'Northwind');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->managedItem('BRK-10', '10', '50', $supplier, name: 'Bracket');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01'), '4');
        $this->onTheWay('PO-700001', $supplier, $warehouse, $item, -2, '3.500000', '1.000000');

        $parts = $this->asked('What is late from northwind, and what should I reorder?', self::call('purchases_on_the_way', ['due' => 'late', 'supplier' => 'northwind']), self::call('items_to_reorder', []));

        self::assertSame([
            [
                'outcome' => 'answered', 'topic' => 'purchases_on_the_way', 'answer' => '1 purchase order line is late, for all items.',
                'read_as' => 'I read this as: purchases on the way, late, supplier "northwind", any item.', 'note' => null, 'total' => 1, 'cut_off' => false, 'link' => 'purchase_orders',
                'items_to_reorder' => null,
                'item_stock' => null,
                'purchases_on_the_way' => [[
                    'order_number' => 'PO-700001', 'status' => 'ordered', 'supplier' => 'Northwind', 'warehouse' => 'Main', 'ordered_day' => '2026-01-01', 'expected_day' => $this->day(-2), 'days_late' => 2,
                    'sku' => 'BRK-10', 'item_name' => 'Bracket', 'quantity_outstanding' => '2.500000', 'unit_of_measure_code' => 'EA',
                ]],
                'sales_to_ship' => null,
            ],
            [
                'outcome' => 'answered', 'topic' => 'items_to_reorder', 'answer' => '1 item needs reordering.',
                'read_as' => 'I read this as: items to reorder, any supplier.', 'note' => null, 'total' => 1, 'cut_off' => false, 'link' => 'overview',
                'items_to_reorder' => [[
                    'sku' => 'BRK-10', 'item_name' => 'Bracket', 'unit_of_measure_code' => 'EA', 'qty_on_hand_total' => '4.000000', 'qty_on_order' => '2.500000', 'reorder_point' => '10.000000',
                    'reorder_quantity' => '50.000000', 'suggested_quantity' => '50.000000', 'preferred_supplier' => 'Northwind', 'lead_time_days' => null,
                ]],
                'item_stock' => null,
                'purchases_on_the_way' => null,
                'sales_to_ship' => null,
            ],
        ], $parts);
        self::assertSame(['What is late from northwind, and what should I reorder?'], $this->model()->asked);
        self::assertSame([['status' => 'finished', 'cost_microusd' => FakeModelClient::COST]], $this->stored());
        self::assertCount(1, $this->auditRowsOf('ai.question.asked'));
        self::assertSame([], $this->auditRowsOf('authz.permission.denied'));
    }

    /**
     * The model asks for the late orders and for the supplier's orders in two calls. The person asked one question and gets one answer,
     * for that supplier only, and is told so when there is nothing too.
     *
     * *Mutations:* don't join; lose either filter; leave the reading out when nothing is found → red.
     */
    #[Test]
    public function aQuestionTheModelSplitGetsOneAnswer(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->seedItem(self::TENANT_A, 'BRK-10');
        $northwind = $this->seedSupplier(self::TENANT_A, 'Northwind');
        $this->onTheWay('PO-700001', $northwind, $warehouse, $item, -2);
        $this->onTheWay('PO-700002', $northwind, $warehouse, $item, 5);
        $this->onTheWay('PO-700003', $this->seedSupplier(self::TENANT_A, 'Rhine'), $warehouse, $item, -3);
        $this->onTheWay('PO-700004', $this->seedSupplier(self::TENANT_A, 'Alpine'), $warehouse, $item, 5);

        $answers = [];
        foreach (['northwind', 'alpine'] as $supplier) {
            $this->asksWith(['purchase_order.view', 'supplier.view', 'inventory_item.view']);
            $parts = $this->asked('anything overdue from '.$supplier.'?', self::call('purchases_on_the_way', ['due' => 'late']), self::call('purchases_on_the_way', ['due' => 'any', 'supplier' => $supplier]));
            self::assertCount(1, $parts);
            $answers[] = [$parts[0]['outcome'], $parts[0]['answer'], $parts[0]['read_as'], array_column($parts[0]['purchases_on_the_way'], 'order_number')];
        }

        self::assertSame([
            ['answered', '1 purchase order line is late, for all items.', 'I read this as: purchases on the way, late, supplier "northwind", any item.', ['PO-700001']],
            ['nothing_found', 'Nothing matches.', 'I read this as: purchases on the way, late, supplier "alpine", any item.', []],
        ], $answers);
    }

    /**
     * The other two topics, asked by a sales rep: one answer has at most two, so `WireScaleTest`'s recipe fills the first two lists and
     * the figures here are written with their six decimals.
     *
     * *Mutations:* swap the customer's code and name; leave the caution out; say how much of it can be picked → red.
     */
    #[Test]
    public function stockAndWhatIsStillToShip(): void
    {
        $main = $this->seedWarehouse(self::TENANT_A, 'Main');
        $gadget = $this->managedItem('WID-002', name: 'Gadget');
        $this->stock($gadget, $this->seedStorageLocation(self::TENANT_A, $main, 'A-02'), '15');
        $this->stock($gadget, $this->seedStorageLocation(self::TENANT_A, $this->seedWarehouse(self::TENANT_A, 'Overflow'), 'QUA-1', 'quarantine'), '5');
        $order = $this->seedSalesOrder(self::TENANT_A, 'SO-700001', $this->seedCustomer(self::TENANT_A, 'Alder Hardware', code: 'CUS-001'), $main, 'partially_fulfilled', '2026-01-02T10:00:00Z');
        $this->seedSalesOrderLine(self::TENANT_A, $order, $gadget, quantity: '8.000000', quantityFulfilled: '1.500000');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::SALES_REP));

        $parts = $this->asked('How many Gadgets do we have, and what is left for Alder?', self::call('item_stock', ['item' => 'Gadgets']), self::call('sales_to_ship', ['customer' => 'Alder']));

        self::assertSame([
            [
                'outcome' => 'answered', 'topic' => 'item_stock', 'answer' => '20 EA on hand, in 2 warehouses.', 'read_as' => 'I read this as: stock on hand, item "Gadgets".',
                'note' => AskWordingTest::STOCK_LINE, 'total' => 2, 'cut_off' => false, 'link' => 'items', 'items_to_reorder' => null,
                'item_stock' => [
                    ['sku' => 'WID-002', 'item_name' => 'Gadget', 'unit_of_measure_code' => 'EA', 'warehouse' => 'Main', 'qty_on_hand' => '15.000000'],
                    ['sku' => 'WID-002', 'item_name' => 'Gadget', 'unit_of_measure_code' => 'EA', 'warehouse' => 'Overflow', 'qty_on_hand' => '5.000000'],
                ],
                'purchases_on_the_way' => null, 'sales_to_ship' => null,
            ],
            [
                'outcome' => 'answered', 'topic' => 'sales_to_ship', 'answer' => '1 sales order line is still to ship, for any item.', 'read_as' => 'I read this as: sales still to ship, customer "Alder", any item.',
                'note' => null, 'total' => 1, 'cut_off' => false, 'link' => 'sales_orders', 'items_to_reorder' => null, 'item_stock' => null, 'purchases_on_the_way' => null,
                'sales_to_ship' => [[
                    'order_number' => 'SO-700001', 'status' => 'partially_fulfilled', 'customer_code' => 'CUS-001', 'customer' => 'Alder Hardware', 'warehouse' => 'Main',
                    'sku' => 'WID-002', 'item_name' => 'Gadget', 'quantity_outstanding' => '6.500000', 'unit_of_measure_code' => 'EA',
                ]],
            ],
        ], $parts);
    }

    /**
     * Where a stock answer leads, whether it carries the caution, and what a refusal about sales points to, for each built-in role. The
     * caution is the same for people who can open the stock screen and for those who can't.
     *
     * *Mutation:* leave the caution out for somebody → red.
     */
    #[Test]
    public function everyRoleGetsTheCautionAndALinkThatWorks(): void
    {
        $this->stock($this->managedItem('WID-002', name: 'Gadget'), $this->seedStorageLocation(self::TENANT_A, $this->seedWarehouse(self::TENANT_A, 'Main'), 'A-02'), '15');
        $links = [];
        foreach (DefaultRoles::names() as $role) {
            $codes = DefaultRoles::codesFor($role);
            $this->actAs(self::TENANT_A, $codes);
            [$stock, $sales] = $this->asked('Any Gadget, and what must be shipped?', self::call('item_stock', ['item' => 'Gadget']), self::call('sales_to_ship', []));
            $links[$role] = [$stock['link'], $sales['link'], $sales['note']];
            self::assertSame(DefaultRoles::FINANCE === $role ? null : AskWordingTest::STOCK_LINE, $stock['note'], $role);
        }
        ksort($links);

        self::assertSame([
            'admin' => ['stock', 'sales_orders', null],
            'buyer' => ['items', null, null],
            'finance' => [null, null, null],
            'owner' => ['stock', 'sales_orders', null],
            'purchasing_manager' => ['items', null, null],
            'sales_rep' => ['items', 'sales_orders', null],
            'viewer' => ['stock', 'sales_orders', null],
            'warehouse_operator' => ['stock', 'pick_queue', 'To see what to ship, open Orders to pick.'],
        ], $links);
    }

    /** With stock and reorder in one answer, no words give the difference between their figures. *Mutation:* say it → red. */
    #[Test]
    public function noTextComparesTheTwoStockFigures(): void
    {
        $main = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->managedItem('WID-002', '30', '0', name: 'Gadget');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $main, 'A-02'), '11');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $main, 'QUA-1', 'quarantine'), '6');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::BUYER));

        [$stock, $reorder] = $this->asked('How many Gadgets, and what do I reorder?', self::call('item_stock', ['item' => 'Gadgets']), self::call('items_to_reorder', []));

        self::assertSame(['17.000000', '11.000000'], [$stock['item_stock'][0]['qty_on_hand'], $reorder['items_to_reorder'][0]['qty_on_hand_total']], 'Control: the figures differ.');
        self::assertSame(['17 EA on hand, in 1 warehouse.', AskWordingTest::STOCK_LINE, '1 item needs reordering.', null], [$stock['answer'], $stock['note'], $reorder['answer'], $reorder['note']]);
    }

    /** *Mutation:* refuse the whole request → red. */
    #[Test]
    public function aTopicThePersonMayNotSeeLeavesTheOtherAnswered(): void
    {
        $this->asksWith(['purchase_order.view']);

        $parts = $this->asked('What must I reorder, and what is late?', self::call('items_to_reorder', []), self::call('purchases_on_the_way', ['due' => 'late']));

        self::assertSame([['not_allowed', 'items_to_reorder', 'You can\'t see reorder suggestions, so I can\'t answer that part.', null], ['nothing_found', 'purchases_on_the_way', 'No purchases are late.', 0]],
            array_map(static fn (array $part): array => [$part['outcome'], $part['topic'], $part['answer'], $part['total']], $parts));
        self::assertSame(['forecast.view'], array_column($this->auditRowsOf('authz.permission.denied'), 'permission_code'));
    }

    /**
     * Without `supplier.view` a real supplier and an invented one give the same bytes; without `inventory_item.view` so do a real item
     * with nothing on the way and an invented one, but for the word the person typed.
     *
     * *Mutations:* fill `read_as` on a refused part; say "No item matches" → red.
     */
    #[Test]
    public function anAnswerDoesNotSayWhetherAHiddenRecordExists(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Northwind');
        $this->seedItem(self::TENANT_A, 'BRK-10');
        $bodies = [];
        foreach (['Northwind', 'Nowhere', 'BRK-10', 'BRK-99'] as $typed) {
            $this->asksWith(['purchase_order.view']);
            $filter = str_starts_with($typed, 'BRK') ? 'item' : 'supplier';
            $this->asked('Is anything late for '.$typed.'?', self::call('purchases_on_the_way', ['due' => 'late', $filter => $typed]));
            $bodies[$typed] = $this->responseContent();
        }

        self::assertSame($bodies['Northwind'], $bodies['Nowhere']);
        self::assertStringContainsString('not_allowed', $bodies['Northwind']);
        self::assertStringNotContainsStringIgnoringCase('northwind', $bodies['Northwind']);
        self::assertSame($bodies['BRK-10'], str_replace('BRK-99', 'BRK-10', $bodies['BRK-99']));
        self::assertStringContainsString('Nothing matches.', $bodies['BRK-10']);
    }

    /** *Mutation:* take the first two of three → red. */
    #[Test]
    public function noTopicOrMoreThanTwoIsSaidInWords(): void
    {
        $this->asksWith(['purchase_order.view']);
        $late = self::call('purchases_on_the_way', ['due' => 'late']);
        foreach ([[], [$late, self::call('purchases_on_the_way', []), self::call('purchases_on_the_way', ['due' => 'no_date'])]] as $calls) {
            $parts = $this->asked('Tell me everything', ...$calls);
            self::assertCount(1, $parts);
            self::assertSame(['not_covered', null, 'I can answer one or two questions at a time. I can tell you what is on the way from suppliers.'], [$parts[0]['outcome'], $parts[0]['topic'], $parts[0]['answer']]);
        }
    }

    /** *Mutation:* the number of rows as the total → red. */
    #[Test]
    public function twentyFiveRowsAreSentAndAllAreCounted(): void
    {
        $this->asksWith(['purchase_order.view', 'supplier.view']);
        $order = $this->seedOrder(self::TENANT_A, 'PO-700002', $this->seedSupplier(self::TENANT_A, 'Northwind'), $this->seedWarehouse(self::TENANT_A, 'Main'), status: 'ordered');
        $item = $this->seedItem(self::TENANT_A, 'BRK-10');
        for ($line = 1; $line <= 26; ++$line) {
            $this->seedLine(self::TENANT_A, $order, $item, $line);
        }

        $part = $this->asked('What is on the way?', self::call('purchases_on_the_way', []))[0];

        self::assertSame([25, 26, true, '26 purchase order lines are on the way, from all suppliers and for all items. Showing 25 of 26.'], [\count($part['purchases_on_the_way']), $part['total'], $part['cut_off'], $part['answer']]);
    }

    /** What the model makes up is never an error of ours. *Mutation:* drop the interpreter's check of text → 500 → red. */
    #[Test]
    public function argumentsTheModelGarbledAreNotUnderstood(): void
    {
        foreach (["North\0wind", "\xC3\x28", str_repeat('a', 101)] as $garbled) {
            $this->asksWith(['purchase_order.view', 'supplier.view']);
            $part = $this->asked('What is late?', self::call('purchases_on_the_way', ['supplier' => $garbled]))[0];
            self::assertSame(['unclear', 'I didn\'t understand that. Try asking it another way.', null], [$part['outcome'], $part['answer'], $part['read_as']]);
        }
    }

    /** *Mutations:* `strlen` for `mb_strlen` → the 300 four-byte characters are refused; trim ASCII spaces only → red. */
    #[Test]
    public function aQuestionIsOneToThreeHundredCharacters(): void
    {
        $this->asksWith([]);
        $cases = [
            [['question' => 7], 'not_a_string'], [['question' => " \n "], 'blank'], [['question' => "\u{00A0}\u{3000} "], 'blank'],
            [['question' => str_repeat('a', 301)], 'too_long'], [['question' => "What\0is late?"], 'invalid_format'], [['question' => "What is late?\0"], 'invalid_format'],
        ];
        foreach ([false, true] as $isOn) {
            $this->model()->ready = $isOn;
            foreach ($cases as [$body, $code]) {
                $this->send('POST', '/ai/ask', $body);
                self::assertSame(422, $this->httpStatus(), $code);
                self::assertSame([['/question', $code]], array_map(static fn (array $error): array => [$error['pointer'], $error['code']], $this->json()['errors']));
            }
        }
        $this->send('POST', '/ai/ask', ['question' => 'What is late?', 'scope_resource' => 'purchase_order']);
        self::assertSame(422, $this->httpStatus());
        $this->sendRawBody('POST', '/ai/ask', '{}');
        self::assertSame([422, 'required'], [$this->httpStatus(), $this->json()['errors'][0]['code']]);
        self::assertSame([], $this->stored());

        $this->asked(" \u{3000}".str_repeat("\u{1F4E6}", 300)."\u{00A0}\n", self::call('cannot_answer', ['reason' => 'other']));
        self::assertSame([str_repeat("\u{1F4E6}", 300)], $this->model()->asked, 'The question was not trimmed.');
    }

    /** *Mutation:* reserve before asking whether the model is ready → red. */
    #[Test]
    public function switchedOffItStoresAndSendsNothing(): void
    {
        $this->asksWith(['purchase_order.view']);
        $this->assertProblem(503, 'ai-unavailable', fn () => $this->put('What is late?'));

        self::assertSame(['Ask isn\'t available right now.', false, false], [$this->json()['detail'], isset($this->json()['resets_at']), isset($this->json()['rule'])]);
        self::assertSame([[], [], 1], [$this->stored(), $this->model()->asked, $this->model()->explained]);
    }

    /** *Mutation:* leave the check of the workspace out → red. */
    #[Test]
    public function anotherWorkspaceIsRefusedBeforeAnythingIsStored(): void
    {
        $this->asksWith(['purchase_order.view']);
        $this->owner()->executeStatement("UPDATE tenant SET slug = 'somewhere-else' WHERE id = ?::uuid", [self::TENANT_A]);
        $this->model()->willCall();

        self::assertSame([], $this->topics());
        $this->assertProblem(409, 'business-rule-violated', fn () => $this->put('What is late?'), 'ask.workspace_not_included');
        self::assertSame('Ask isn\'t switched on for this workspace.', $this->json()['message']);
        self::assertSame([[], []], [$this->stored(), $this->model()->asked]);
    }

    /** *Mutation:* swap two rules, or the days' times for the minute's → red. */
    #[Test]
    public function eachLimitSaysWhichItIsAndWhenItEnds(): void
    {
        $midnight = (string) $this->owner()->fetchOne("SELECT to_char((now() AT TIME ZONE 'UTC')::date + 1, 'YYYY-MM-DD\"T\"00:00:00+00:00')");
        $limits = [
            // The 30th is answered and the 31st isn't.
            'ask.person_day' => [29, 'finished', '2 hours', true, 'You\'ve asked 30 questions today, which is the most for one person. You can ask again at 00:00 UTC.', $midnight],
            'ask.workspace_day' => [60, 'finished', '2 hours', false, 'This workspace has asked 60 questions today, which is the most for one day. You can ask again at 00:00 UTC.', $midnight],
            'ask.one_at_a_time' => [1, 'started', '1 second', true, 'Your last question hasn\'t finished. Wait a minute, then ask again.', null],
            'ask.person_minute' => [3, 'finished', '10 seconds', true, 'You\'ve asked 3 questions in the last minute. Wait a minute, then ask again.', null],
        ];
        foreach ($limits as $rule => [$count, $status, $age, $byThePerson, $message, $resets]) {
            $this->executeAsOwnerForTenant(self::TENANT_A, 'DELETE FROM ai_question');
            $this->asksWith(['purchase_order.view']);
            $this->seedQuestions($count, $status, $age, $byThePerson ? (string) $this->actorId : $this->seedPrincipal(self::TENANT_A, []));
            if ('ask.person_day' === $rule) {
                $this->asked('What is late?');
            }
            $this->model()->willCall();
            $this->assertProblem(429, 'too-many-attempts', fn () => $this->put('What is late?'), $rule);
            $body = $this->json();
            self::assertSame($message, $body['message']);
            self::assertMatchesRegularExpression('/\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00\z/', $body['resets_at']);
            if (null !== $resets) {
                self::assertSame($resets, $body['resets_at']);
            } else {
                $in = (new \DateTimeImmutable($body['resets_at']))->getTimestamp() - (int) $this->owner()->fetchOne('SELECT extract(epoch FROM now())::bigint');
                self::assertGreaterThan(0, $in, $rule);
                self::assertLessThanOrEqual(61, $in, $rule);
            }
            self::assertNull($this->client()->getResponse()->headers->get('Retry-After'));
        }

        $this->asksWith(['purchase_order.view']);
        $this->executeAsOwnerForTenant(self::TENANT_A, 'DELETE FROM ai_question');
        $this->owner()->executeStatement("INSERT INTO ai_budget_day (day, spent_microusd) VALUES ((now() AT TIME ZONE 'UTC')::date, 99000) ON CONFLICT (day) DO UPDATE SET spent_microusd = 99000");
        $this->assertProblem(503, 'ai-capacity-exhausted', fn () => $this->put('What is late?'));
        self::assertSame([$midnight, 'Ask has used up its allowance for today. It works again at 00:00 UTC.', false], [$this->json()['resets_at'], $this->json()['detail'], isset($this->json()['rule'])]);
    }

    /** The model's failures. The person isn't charged a question; the installation pays what it cost. */
    #[Test]
    public function aModelThatFailsIsStoredAtWhatItCost(): void
    {
        $this->asksWith(['purchase_order.view']);
        $midnight = (string) $this->owner()->fetchOne("SELECT to_char((now() AT TIME ZONE 'UTC')::date + 1, 'YYYY-MM-DD\"T\"00:00:00+00:00')");
        $this->model()->willFail(new ModelFailed(70, 'a-model'));
        $this->assertProblem(503, 'ai-unavailable', fn () => $this->put('What is late?'));
        $this->model()->willFail(new ModelFailed(0, 'a-model', allowanceUsedUp: true));
        $this->assertProblem(503, 'ai-capacity-exhausted', fn () => $this->put('What is late?'));
        self::assertSame($midnight, $this->json()['resets_at']);

        self::assertEqualsCanonicalizing([['status' => 'failed', 'cost_microusd' => 70], ['status' => 'failed', 'cost_microusd' => 0]], $this->stored());
        self::assertSame(70, (int) $this->owner()->fetchOne('SELECT spent_microusd FROM ai_budget_day'));
    }

    /** An answer nobody recorded isn't given. *Mutation:* word the answer before it is recorded, and send it anyway → red. */
    #[Test]
    public function anAnswerThatCouldNotBeRecordedIsNotShown(): void
    {
        $this->asksWith(['purchase_order.view']);
        $this->model()->willCall(self::call('purchases_on_the_way', []));
        $other = $this->freshOwnerClient();
        $this->model()->meanwhile = static function () use ($other): void {
            $other->beginTransaction();
            $other->executeStatement("SELECT set_config('app.tenant_id', ?, true)", [self::TENANT_A]);
            $other->executeStatement('DELETE FROM ai_question');
            $other->commit();
            $other->close();
        };
        $this->put('What is on the way?');

        self::assertSame(500, $this->httpStatus());
        self::assertStringNotContainsString('on the way', $this->responseContent());
    }

    /**
     * Recording waits for a lock that never comes: no answer, and not the platform's "nothing was saved". The question stays started,
     * so the person's next one is refused for a minute. About 3 seconds.
     *
     * *Mutation:* let the platform answer the lost lock → 409 → red.
     */
    #[Test]
    public function aLockThatNeverComesIsNotAConflict(): void
    {
        $this->asksWith(['purchase_order.view']);
        $blocker = $this->freshOwnerClient();
        $this->model()->willCall(self::call('purchases_on_the_way', []));
        $this->model()->meanwhile = static function () use ($blocker): void {
            $blocker->beginTransaction();
            // Lets go by itself, so that this test fails, and doesn't hang, if the time limit is ever lost.
            $blocker->executeStatement("SET LOCAL idle_in_transaction_session_timeout = '8s'");
            $blocker->fetchOne('SELECT spent_microusd FROM ai_budget_day FOR UPDATE');
        };
        try {
            $this->assertProblem(503, 'ai-unavailable', fn () => $this->put('What is on the way?'));
        } finally {
            $blocker->close();
        }
        self::assertSame([['status' => 'started', 'cost_microusd' => null]], $this->stored());

        $this->model()->meanwhile = null;
        $this->assertProblem(429, 'too-many-attempts', fn () => $this->put('What is on the way?'), 'ask.one_at_a_time');
    }

    /** *Mutation:* leave out `start()` → the second is answered → red. */
    #[Test]
    public function nothingIsLookedUpAfterNineteenSeconds(): void
    {
        $clock = new MockClock();
        Clock::set($clock);
        $this->asksWith(['purchase_order.view']);
        foreach ([18 => 200, 20 => 503] as $seconds => $status) {
            $this->model()->willCall(self::call('purchases_on_the_way', []));
            $this->model()->meanwhile = static fn () => $clock->sleep($seconds);
            $sent = $this->sentWhile(fn () => $this->put('What is on the way?'));
            self::assertSame($status, $this->httpStatus(), $seconds.' s');
            self::assertSame(200 === $status, [] !== $sent, $seconds.' s');
        }
        self::assertEqualsCanonicalizing([['status' => 'finished', 'cost_microusd' => FakeModelClient::COST], ['status' => 'failed', 'cost_microusd' => FakeModelClient::COST]], $this->stored());
    }

    /**
     * The first of two reads is cancelled: the second isn't tried, nothing is shown, and the log has the state and no value. About 3 s.
     *
     * *Mutations:* catch inside the loop over topics; log the message → red.
     */
    #[Test]
    public function aLookupThatFailsEndsTheQuestion(): void
    {
        $this->actAs(self::TENANT_A, self::REORDER_CODES);
        $answerer = $this->answerer();
        $blocker = $this->freshOwnerClient();
        $this->model()->willCall(self::call('purchases_on_the_way', ['supplier' => 'ZQXname']), self::call('items_to_reorder', []));
        $this->model()->meanwhile = static function () use ($blocker): void {
            $blocker->beginTransaction();
            $blocker->executeStatement("SET LOCAL idle_in_transaction_session_timeout = '8s'");
            $blocker->executeStatement('LOCK TABLE purchase_order IN ACCESS EXCLUSIVE MODE');
        };
        $log = [];
        try {
            $sent = $this->sentWhile(function () use ($answerer, &$log): void {
                $this->assertUnavailable($answerer, 'What is coming from ZQXname, and what must I reorder?', $log);
            });
        } finally {
            $blocker->close();
        }

        self::assertCount(1, array_filter($sent, static fn (string $sql): bool => str_contains($sql, 'FROM')), 'A second lookup was sent.');
        self::assertSame([['status' => 'failed', 'cost_microusd' => FakeModelClient::COST]], $this->stored());
        self::assertCount(1, $log);
        self::assertSame(['error', 'database', '57014'], [$log[0]['level'], $log[0]['context']['kind'], $log[0]['context']['sqlstate']]);
        self::assertStringNotContainsString('ZQX', json_encode($log, \JSON_THROW_ON_ERROR));
    }

    /**
     * The day it was asked in, and not the day the reply came. *Mutation:* count from the time of the reply → a day late → red.
     */
    #[Test]
    public function anAllowanceUsedUpJustBeforeMidnightComesBackAtThatMidnight(): void
    {
        $clock = new MockClock('2026-03-01 23:59:59 UTC');
        Clock::set($clock);
        $this->asksWith(['purchase_order.view']);
        $this->model()->willFail(new ModelFailed(0, 'a-model', allowanceUsedUp: true));
        $this->model()->meanwhile = static fn () => $clock->sleep(2);

        $this->assertProblem(503, 'ai-capacity-exhausted', fn () => $this->put('What is late?'));
        self::assertSame('2026-03-02T00:00:00+00:00', $this->json()['resets_at']);
    }

    /** Waiting to store the question used up the time: asking the model would buy an answer nobody gets. *Mutation:* ask it anyway → red. */
    #[Test]
    public function theModelIsNotAskedWhenTheTimeIsAlreadyUp(): void
    {
        $this->actAs(self::TENANT_A, self::REORDER_CODES);
        $clock = new MockClock();
        $slow = $this->questionLog(static fn () => $clock->sleep(20));
        $this->model()->willCall(self::call('items_to_reorder', []));
        $log = [];
        $this->assertUnavailable($this->answerer(), 'What must I reorder?', $log, $slow, $clock);

        self::assertSame([], $this->model()->asked);
        self::assertSame([['status' => 'failed', 'cost_microusd' => 0]], $this->stored());
        self::assertCount(1, $log);
    }

    /**
     * PostgreSQL quotes the row it refuses, and the server logs whatever isn't caught. *Mutation:* let either one through → red.
     */
    #[Test]
    public function aRefusedWriteLeavesNoneOfTheQuestionInAnError(): void
    {
        $this->actAs(self::TENANT_A, self::REORDER_CODES);
        $refused = static fn () => throw new DriverException(new class('Failing row contains (ZQXname).') extends \Exception implements DriverError {
            public function getSQLState(): string
            {
                return '23514';
            }
        }, null);
        foreach ([[$refused, null], [null, $refused]] as [$beforeStoring, $beforeFinishing]) {
            $this->executeAsOwnerForTenant(self::TENANT_A, 'DELETE FROM ai_question');
            $this->model()->willCall(self::call('items_to_reorder', []));
            $log = [];
            try {
                $this->askingWith($this->answerer(), $log, $this->questionLog($beforeStoring, $beforeFinishing))->answer('What is late from ZQXname?', null);
                self::fail('The question was answered.');
            } catch (\LogicException $failed) {
                self::assertStringNotContainsString('ZQX', $failed->getMessage());
                self::assertNull($failed->getPrevious());
            }
            self::assertSame([['error', '23514']], array_map(static fn (array $line): array => [$line['level'], $line['context']['sqlstate']], $log));
            self::assertStringNotContainsString('ZQX', json_encode($log, \JSON_THROW_ON_ERROR));
        }
    }

    /** *Mutation:* ask the model inside the reservation's transaction → red. */
    #[Test]
    public function noTransactionIsOpenWhileTheModelIsAsked(): void
    {
        $this->asksWith(['purchase_order.view']);
        $registry = self::getContainer()->get('doctrine');
        \assert($registry instanceof ManagerRegistry);
        $open = null;
        $this->model()->willCall(self::call('purchases_on_the_way', []));
        $this->model()->meanwhile = static function () use ($registry, &$open): void {
            $open = array_map(static fn (object $connection): bool => $connection instanceof Connection && $connection->isTransactionActive(), $registry->getConnections());
        };
        $this->put('What is on the way?');

        self::assertSame(200, $this->httpStatus());
        self::assertIsArray($open);
        self::assertArrayHasKey('app', $open);
        self::assertSame([], array_filter($open));
    }

    /**
     * For each built-in role: a topic is listed exactly when asking about it isn't refused for want of the lookup's own codes.
     *
     * *Mutations:* look at a lookup's first code only; give the list and the answer their own rules → red.
     */
    #[Test]
    public function aTopicIsOfferedExactlyToWhoeverCanAskAboutIt(): void
    {
        $offered = [];
        foreach (DefaultRoles::names() as $role) {
            $codes = DefaultRoles::codesFor($role);
            if (!\in_array('ai_assistant.use', $codes, true)) {
                continue;
            }
            $this->actAs(self::TENANT_A, $codes);
            $this->model()->ready = true;
            $offered[$role] = $this->topics();
            $parts = [
                ...$this->asked('What must I reorder, and how many Gadgets are there?', self::call('items_to_reorder', []), self::call('item_stock', ['item' => 'Gadgets'])),
                ...$this->asked('What is on the way, and what is still to ship?', self::call('purchases_on_the_way', []), self::call('sales_to_ship', [])),
            ];
            self::assertSame($offered[$role], array_values(array_column(array_filter($parts, static fn (array $part): bool => 'not_allowed' !== $part['outcome']), 'topic')), $role);
        }
        self::assertSame(['items_to_reorder', 'item_stock', 'purchases_on_the_way'], $offered[DefaultRoles::BUYER] ?? null);
        self::assertSame(['item_stock', 'purchases_on_the_way'], $offered[DefaultRoles::WAREHOUSE_OPERATOR] ?? null);
        self::assertSame(['item_stock', 'sales_to_ship'], $offered[DefaultRoles::SALES_REP] ?? null);
        self::assertSame([], $offered[DefaultRoles::FINANCE] ?? null);
        self::assertSame(array_values(array_diff(array_keys(AskTools::definitions()), ['cannot_answer'])), ['items_to_reorder', 'item_stock', 'purchases_on_the_way', 'sales_to_ship'], 'Every lookup is asked about here.');
    }

    /**
     * One empty list for every reason, and reading it leaves nothing: no question, no log line, no call to the model.
     *
     * *Mutations:* log why Ask is off; leave out the workspace's check → red.
     */
    #[Test]
    public function anEmptyListDoesNotSayWhy(): void
    {
        $bodies = [];
        $this->asksWith(self::REORDER_CODES);
        $this->model()->ready = false;
        $this->topics();
        $bodies[] = $this->responseContent();

        $this->model()->ready = true;
        self::assertSame(['items_to_reorder', 'item_stock', 'purchases_on_the_way'], $this->topics(), 'Control: it is the setting that empties the list.');
        $this->asksWith(array_values(array_diff(self::REORDER_CODES, ['purchase_order.view', 'stock_level.view'])));
        $this->topics();
        $bodies[] = $this->responseContent();

        $this->asksWith(self::REORDER_CODES);
        $this->owner()->executeStatement("UPDATE tenant SET slug = 'somewhere-else' WHERE id = ?::uuid", [self::TENANT_A]);
        $this->topics();
        $bodies[] = $this->responseContent();

        self::assertSame(['{"topics":[]}'], array_values(array_unique($bodies)));
        self::assertSame([[], [], 0], [$this->stored(), $this->model()->asked, $this->model()->explained]);
        self::assertSame([], $this->auditRowsOf('ai.question.asked'));
    }

    /** @param list<string> $codes besides the one that opens Ask */
    private function asksWith(array $codes): void
    {
        $this->actAs(self::TENANT_A, ['ai_assistant.use', ...$codes]);
    }

    /** @return non-empty-list<array<string, mixed>> the parts */
    private function asked(string $question, AskCall ...$calls): array
    {
        $this->model()->willCall(...$calls);
        $this->put($question);
        self::assertSame(200, $this->httpStatus(), $this->responseContent());

        return $this->json()['parts'];
    }

    private function put(string $question): void
    {
        $this->send('POST', '/ai/ask', ['question' => $question]);
    }

    /** @return list<string> */
    private function topics(): array
    {
        $this->send('GET', '/ai/topics');
        self::assertSame(200, $this->httpStatus());
        self::assertSame(['topics'], array_keys($this->json()));

        return $this->json()['topics'];
    }

    private function model(): FakeModelClient
    {
        $model = self::getContainer()->get(FakeModelClient::class);
        \assert($model instanceof FakeModelClient);

        return $model;
    }

    private function assertProblem(int $status, string $type, callable $send, ?string $rule = null): void
    {
        $send();
        self::assertSame([$status, 'urn:erp:problem:'.$type, $rule], [$this->httpStatus(), $this->json()['type'] ?? null, $this->json()['rule'] ?? null]);
    }

    /**
     * Asks without HTTP, with a log that can be read.
     *
     * @param list<array<string, mixed>> $log
     */
    private function assertUnavailable(AskAnswerer $answerer, string $question, array &$log, ?AiQuestionLog $questions = null, ClockInterface $clock = new NativeClock()): void
    {
        try {
            $this->askingWith($answerer, $log, $questions ?? $this->questionLog(), $clock)->answer($question, null);
            self::fail('The question was answered.');
        } catch (ApiProblem $problem) {
            self::assertSame('urn:erp:problem:ai-unavailable', $problem->getType());
        }
    }

    /** @param list<array<string, mixed>> $log */
    private function askingWith(AskAnswerer $answerer, array &$log, AiQuestionLog $questions, ClockInterface $clock = new NativeClock()): Ask
    {
        $logger = new class($log) extends AbstractLogger {
            /** @param list<array<string, mixed>> $lines */
            public function __construct(private array &$lines)
            {
            }

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->lines[] = ['level' => $level, 'message' => (string) $message, 'context' => $context];
            }
        };

        return new Ask($this->model(), $questions, new AskDeadline($clock), new AskInterpreter(), $answerer, new AskWording(), $this->identities(), $logger);
    }

    private function answerer(): AskAnswerer
    {
        $answerer = self::getContainer()->get('test.ask.answerer');
        \assert($answerer instanceof AskAnswerer);

        return $answerer;
    }

    /** The real one, with something happening first. */
    private function questionLog(?\Closure $beforeStoring = null, ?\Closure $beforeFinishing = null): AiQuestionLog
    {
        $real = self::getContainer()->get('test.ask.question_log');
        \assert($real instanceof AiQuestionLog);

        return new class($real, $beforeStoring, $beforeFinishing) implements AiQuestionLog {
            public function __construct(private readonly AiQuestionLog $real, private readonly ?\Closure $beforeStoring, private readonly ?\Closure $beforeFinishing)
            {
            }

            public function isIncluded(Identity $asker): bool
            {
                return $this->real->isIncluded($asker);
            }

            public function reserve(Identity $asker, string $question, int $worstCaseMicrousd, ?string $previousQuestionId = null): string
            {
                null === $this->beforeStoring || ($this->beforeStoring)();

                return $this->real->reserve($asker, $question, $worstCaseMicrousd, $previousQuestionId);
            }

            public function finish(Identity $asker, string $questionId, AiQuestionResult $result, ?string $ipAddress): void
            {
                null === $this->beforeFinishing || ($this->beforeFinishing)();
                $this->real->finish($asker, $questionId, $result, $ipAddress);
            }
        };
    }

    /** @return list<array{status: string, cost_microusd: int|null}> */
    private function stored(): array
    {
        /** @var list<array{status: string, cost_microusd: int|null}> */
        return $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT status, cost_microusd FROM ai_question ORDER BY asked_at');
    }

    private function seedQuestions(int $count, string $status, string $age, string $person): void
    {
        for ($i = 0; $i < $count; ++$i) {
            $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
                INSERT INTO ai_question (id, tenant_id, user_id, asked_at, status, reserved_on, reserved_microusd, question, parts, cost_microusd, finished_at)
                VALUES (?::uuid, ?::uuid, ?::uuid, now() - ?::interval, ?, (now() AT TIME ZONE 'UTC')::date, 1, 'What is late?',
                        CASE WHEN ? = 'started' THEN NULL ELSE '[{"tool": null, "outcome": "unclear", "listed": {}, "typed": {}, "row_count": null, "cut_off": false}]'::jsonb END,
                        CASE WHEN ? = 'started' THEN NULL ELSE 1 END, CASE WHEN ? = 'started' THEN NULL ELSE now() END)
                SQL, [Uuid::v4()->toRfc4122(), self::TENANT_A, $person, $age, $status, $status, $status, $status]);
        }
    }
}
