<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\CannotAnswer;
use App\Modules\Ai\Application\Tool\ItemStock;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Modules\Ai\Application\Tool\SalesToShip;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Platform\Security\RequestIdentity;

/**
 * **Answers the topics of a question, each on its own**: one can be refused while the other is answered. Permission to use Ask is
 * not permission to read anything: each lookup needs the codes the screen with the same data needs (`SECURITY_MODEL.md` PC-8).
 *
 * The order matters: the lookup's codes, then the arguments, then the code of each filter, and only then the first read. A refused
 * topic sends no statement, so nothing about it can hint whether a record exists.
 */
final readonly class AskAnswerer
{
    public function __construct(
        private RequestIdentity $identity,
        private ItemsToReorder $itemsToReorder,
        private ItemStock $itemStock,
        private PurchasesOnTheWay $purchasesOnTheWay,
        private SalesToShip $salesToShip,
    ) {
    }

    /**
     * @param non-empty-list<AskTopic> $topics from {@see AskInterpreter}
     *
     * @return non-empty-list<AskBlock> one for each topic, in order
     */
    public function answer(array $topics): array
    {
        return array_map(fn (AskTopic $topic): AskBlock => $this->block($topic), $topics);
    }

    /**
     * What this person can ask about: the lookups whose own codes they hold. A filter's code doesn't matter here, because the lookup
     * can be used without the filter. **A hint for the screen, never a permission**: {@see self::answer()} decides again.
     *
     * @return list<string> names, in the order the model is told of them
     */
    public function open(): array
    {
        $open = [];
        foreach (AskTools::definitions() as $name => $tool) {
            if ([] !== $tool->statements && null === $this->firstMissing($tool->permissions)) {
                $open[] = $name;
            }
        }

        return $open;
    }

    private function block(AskTopic $topic): AskBlock
    {
        $tool = $topic->tool;
        $missing = null === $tool ? null : $this->firstMissing($tool->permissions);
        if (null !== $missing) {
            return $this->refused($topic, $missing);
        }
        if (null === $tool || null !== $topic->problem) {
            $problem = $topic->problem ?? AskNotice::NotUnderstood;

            return new AskBlock($this->part($topic, AskNotice::OneOrTwoAtATime === $problem ? AiPartOutcome::NotCovered : AiPartOutcome::Unclear), $problem, about: $topic->about);
        }
        if (CannotAnswer::NAME === $tool->name) {
            return new AskBlock($this->part($topic, AiPartOutcome::NotCovered), AskNotice::NotCovered);
        }

        // A filter without its code is refused, never dropped: the answer to a wider question would look like the answer to this one.
        $used = array_intersect_key($tool->parametersByName(), $topic->listed + $topic->typed);
        $missing = $this->firstMissing(array_filter(array_column($used, 'permission')));
        if (null !== $missing) {
            return $this->refused($topic, $missing);
        }

        $found = $this->look($tool, [...$topic->listed, ...$topic->typed]);

        return new AskBlock(
            $this->part($topic, 0 === $found->total ? AiPartOutcome::NothingFound : AiPartOutcome::Answered, $found->total, $found->total > \count($found->rows)),
            $found->notice,
            $found->rows,
            hidden: $found->hidden,
            stock: $found->stock,
        );
    }

    /** @param array<string> $codes */
    private function firstMissing(array $codes): ?string
    {
        $asker = $this->identity->authenticated();
        foreach ($codes as $code) {
            if (!$asker->holds($code)) {
                return $code;
            }
        }

        return null;
    }

    /** The same block whatever was typed, so a real name and an invented one can't be told apart. */
    private function refused(AskTopic $topic, string $missing): AskBlock
    {
        return new AskBlock($this->part(new AskTopic($topic->tool, $topic->listed), AiPartOutcome::NotAllowed, deniedPermission: $missing), AskNotice::NotAllowed);
    }

    /** @param array<string, \BackedEnum|string> $arguments by the lookup's own parameter names */
    private function look(AskToolDefinition $tool, array $arguments): AskRows
    {
        return match ($tool->name) {
            ItemsToReorder::NAME => $this->itemsToReorder->rows(...$arguments),
            ItemStock::NAME => $this->itemStock->rows(...$arguments),
            PurchasesOnTheWay::NAME => $this->purchasesOnTheWay->rows(...$arguments),
            SalesToShip::NAME => $this->salesToShip->rows(...$arguments),
            default => throw new \LogicException('A lookup in the list has nothing to run.'),
        };
    }

    private function part(AskTopic $topic, AiPartOutcome $outcome, ?int $rowCount = null, bool $cutOff = false, ?string $deniedPermission = null): AiQuestionPart
    {
        return new AiQuestionPart(
            $outcome,
            $topic->tool?->name,
            array_map(static fn (\BackedEnum $value): string => (string) $value->value, $topic->listed),
            $topic->typed,
            $rowCount,
            $cutOff,
            $deniedPermission,
        );
    }
}
