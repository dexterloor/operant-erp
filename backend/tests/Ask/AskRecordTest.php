<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskAnswerer;
use App\Modules\Ai\Application\AskBlock;
use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Platform\Security\Identity;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;

/** What is kept about a question once Ask has read it: the parts come from the list of lookups, never from the model's words. */
final class AskRecordTest extends AiQuestionLogTestCase
{
    /** @return iterable<string, array{AskCall}> */
    public static function inventions(): iterable
    {
        yield 'a lookup' => [new AskCall('northwind', [])];
        yield 'a listed value' => [new AskCall('purchases_on_the_way', ['due' => 'northwind'])];
        yield 'an argument' => [new AskCall('purchases_on_the_way', ['due' => 'any', 'northwind' => 'any'])];
        yield 'a typed name' => [new AskCall('purchases_on_the_way', ['due' => 'any', 'supplier' => 'northwind'])];
        yield 'a customer' => [new AskCall('sales_to_ship', ['customer' => 'northwind'])];
        yield 'a reason' => [new AskCall('cannot_answer', ['reason' => 'northwind'])];
    }

    /**
     * The model answers with a word of its own, or of the question, where a code belongs. It is one lower-case word, which looks like
     * a code. It is nowhere in the audit trail, nor in the question's record once the text is cleared.
     *
     * *Mutation:* build the part from the model's names and values → red.
     */
    #[Test]
    #[DataProvider('inventions')]
    public function aWordFromTheModelIsNeverKept(AskCall $call): void
    {
        $asker = $this->asker(['customer.view', 'purchase_order.view', 'sales_order.view', 'supplier.view']);
        $id = $this->record($asker, 'What is late from Northwind?', $call);
        self::assertStringContainsStringIgnoringCase('northwind', $this->kept(), 'Control: the question holds the word.');

        $this->executeAsOwnerForTenant(self::TENANT_A, "UPDATE ai_question SET asked_at = asked_at - interval '31 days', reserved_on = reserved_on - 31, finished_at = finished_at - interval '31 days' WHERE id = ?::uuid", [$id]);
        self::assertSame(1, $this->questions()->clearOldText(self::TENANT_A));

        self::assertStringNotContainsStringIgnoringCase('northwind', $this->kept());
        self::assertStringNotContainsStringIgnoringCase('northwind', $this->trail());
        self::assertStringContainsString('ai.question.asked', $this->trail(), 'Control: the audit row is there.');
    }

    /** A refused topic: one row in the trail, with the first missing code, no subject and none of the words. */
    #[Test]
    public function aRefusalIsRecordedWithoutASubjectOrTheTypedName(): void
    {
        $cases = [
            [[], new AskCall('purchases_on_the_way', ['due' => 'late']), 'purchase_order.view'],
            [['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view'], new AskCall('items_to_reorder', []), 'supplier_product.view'],
            [['purchase_order.view'], new AskCall('purchases_on_the_way', ['due' => 'late', 'supplier' => 'Northwind']), 'supplier.view'],
            [['sales_order.view'], new AskCall('sales_to_ship', ['customer' => 'Northwind']), 'customer.view'],
        ];
        foreach ($cases as [$codes, $call, $code]) {
            $asker = $this->asker($codes);
            $this->record($asker, 'What is late from Northwind?', $call);
            $rows = array_values(array_filter($this->auditRowsOf('authz.permission.denied'), static fn (array $row): bool => $row['actor_user_id'] === $asker->userId));

            self::assertCount(1, $rows);
            self::assertSame([$code, null, null], [$rows[0]['permission_code'], $rows[0]['subject_type'], $rows[0]['subject_id']]);
        }
        self::assertStringNotContainsStringIgnoringCase('northwind', $this->trail());
    }

    /**
     * The halves of one question are kept as the one part they were answered as, and the typed name stays out of the audit trail.
     *
     * *Mutations:* record two parts; put the name among the listed filters → red.
     */
    #[Test]
    public function aJoinedQuestionIsRecordedAsOnePart(): void
    {
        $asker = $this->asker(['purchase_order.view', 'supplier.view']);
        $this->record($asker, 'Anything overdue from northwind?', new AskCall('purchases_on_the_way', ['due' => 'late']), new AskCall('purchases_on_the_way', ['supplier' => 'northwind']));

        $parts = json_decode((string) $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT parts FROM ai_question')[0]['parts'], true, flags: \JSON_THROW_ON_ERROR);
        self::assertCount(1, $parts);
        self::assertSame(['purchases_on_the_way', ['due' => 'late'], ['supplier' => 'northwind']], [$parts[0]['tool'], $parts[0]['listed'], $parts[0]['typed']]);
        self::assertStringContainsString('ai.question.asked', $this->trail(), 'Control: the audit row is there.');
        self::assertStringNotContainsStringIgnoringCase('northwind', $this->trail());
    }

    /** @param list<string> $codes */
    private function asker(array $codes): Identity
    {
        $asker = new Identity(self::TENANT_A, $this->seedPrincipal(self::TENANT_A, $codes), 'Fixture Actor', $codes);
        $this->identities()->set($asker);

        return $asker;
    }

    private function record(Identity $asker, string $question, AskCall ...$calls): string
    {
        $interpreter = self::getContainer()->get('test.ask.interpreter');
        \assert($interpreter instanceof AskInterpreter);
        $answerer = self::getContainer()->get('test.ask.answerer');
        \assert($answerer instanceof AskAnswerer);

        $id = $this->questions()->reserve($asker, $question, self::WORST);
        $parts = array_map(static fn (AskBlock $block): AiQuestionPart => $block->part, $answerer->answer($interpreter->understand($question, array_values($calls))));
        $this->questions()->finish($asker, $id, AiQuestionResult::finished('a-model', 1, 1, 1, ...$parts), null);

        return $id;
    }

    private function kept(): string
    {
        return json_encode($this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT * FROM ai_question'), \JSON_THROW_ON_ERROR);
    }

    private function trail(): string
    {
        return json_encode($this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT * FROM audit_log'), \JSON_THROW_ON_ERROR);
    }
}
