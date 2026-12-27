<?php

declare(strict_types=1);

namespace App\Modules\Ai\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Modules\Ai\ApiResource\AskAssistantInput;
use App\Modules\Ai\ApiResource\AssistantResource;
use App\Modules\Ai\Application\Ask;
use App\Platform\Http\Problem\ApiProblem;
use Symfony\Component\HttpFoundation\Request;

/**
 * `AskAssistant`. It checks the text of the question and passes it on; every other decision is {@see Ask}'s. A bad question is
 * refused before anything else is looked at, so it answers the same whether Ask is on or off.
 *
 * @implements ProcessorInterface<AskAssistantInput, AssistantResource>
 */
final readonly class AskAssistantProcessor implements ProcessorInterface
{
    public const BLANK = 'Type a question.';

    public const TOO_LONG = 'A question can have at most 300 characters.';

    public const UNUSABLE = 'The question has a character that can\'t be used. Type it again.';

    public function __construct(private Ask $ask)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): AssistantResource
    {
        if (!$data instanceof AskAssistantInput) {
            throw new \LogicException('This operation was given another body.');
        }
        // Before trimming, which would quietly take a null character off either end.
        if (str_contains($data->question, "\0")) {
            throw $this->refusal('invalid_format', self::UNUSABLE);
        }
        // Every kind of space, or a question of nothing but wide ones would be sent and paid for.
        $question = (string) preg_replace('/\A[\s\p{Z}]+|[\s\p{Z}]+\z/u', '', $data->question);
        if ('' === $question) {
            throw $this->refusal('blank', self::BLANK);
        }
        if (mb_strlen($question) > AskAssistantInput::MAX_LENGTH) {
            throw $this->refusal('too_long', self::TOO_LONG);
        }

        $request = $context['request'] ?? null;

        return AssistantResource::fromParts(...$this->ask->answer($question, $request instanceof Request ? $request->getClientIp() : null));
    }

    private function refusal(string $code, string $message): ApiProblem
    {
        return ApiProblem::validationFailed([['pointer' => '/question', 'code' => $code, 'message' => $message]]);
    }
}
