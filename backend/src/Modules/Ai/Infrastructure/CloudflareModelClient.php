<?php

declare(strict_types=1);

namespace App\Modules\Ai\Infrastructure;

use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\AskInstructions;
use App\Modules\Ai\Application\AskTools;
use App\Modules\Ai\Application\ModelClient;
use App\Modules\Ai\Application\ModelFailed;
use App\Modules\Ai\Application\ModelReply;
use Psr\Log\LoggerInterface;
use Symfony\Contracts\HttpClient\Exception\TransportExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * **The API's only call to an outside service**: one model at Cloudflare Workers AI, asked once for each question. The body it
 * sends is, byte for byte, what the trial measured (`bin/ai-eval.php`), so the trial's score describes this.
 *
 * **What is never logged, thrown or shown:** the token, the account, the address (it holds the account), the question, the reply, and
 * any text of an HTTP client's exception. The client it is given has no logger of its own.
 */
final readonly class CloudflareModelClient implements ModelClient
{
    public const MODEL = '@cf/google/gemma-4-26b-a4b-it';

    public const SECONDS = 10;

    /** A real reply is a few thousand bytes. Running out of memory would leave the question unfinished and its reservation spent. */
    public const MOST_BYTES = 1_000_000;

    /** More than the fixed text and 300 characters of four bytes can come to. */
    public const MOST_TOKENS_IN = 2_500;

    public const MOST_TOKENS_OUT = 1_500;

    /** Read 26 December 2026: what a million tokens cost in the provider's unit, and that unit in millionths of a dollar. */
    private const NEURONS_IN = 9_091;

    private const NEURONS_OUT = 27_273;

    private const MICROUSD_PER_NEURON = 11;

    /** A count above this isn't one of ours, and the columns are integers. */
    private const MOST_TOKENS_BELIEVED = 100_000;

    private const ADDRESS = 'https://api.cloudflare.com/client/v4/accounts/%s/ai/v1/chat/completions';

    private const ALLOWANCE_USED_UP = 3036;

    public function __construct(
        private HttpClientInterface $http,
        private LoggerInterface $logger,
        private string $provider,
        #[\SensitiveParameter] private string $account,
        #[\SensitiveParameter] private string $token,
    ) {
    }

    /** @return array{ready: bool} */
    public function __debugInfo(): array
    {
        return ['ready' => $this->isReady()];
    }

    /** @return array<string, mixed> */
    public function __serialize(): array
    {
        throw new \LogicException('This object holds a key and is never written down.');
    }

    public function isReady(): bool
    {
        return 'cloudflare' === $this->provider && null === $this->badSetting();
    }

    public function logWhyNotReady(): void
    {
        $setting = $this->badSetting();
        if (null !== $setting) {
            $this->logger->error('Ask is switched off: '.$setting.' is missing or has the wrong shape.');
        }
    }

    public function worstCaseMicrousd(): int
    {
        return $this->cost(self::MOST_TOKENS_IN, self::MOST_TOKENS_OUT);
    }

    public function ask(string $question): ModelReply
    {
        $response = null;
        try {
            $response = $this->http->request('POST', \sprintf(self::ADDRESS, $this->account), [
                'headers' => ['Authorization: Bearer '.$this->token, 'Content-Type: application/json', 'Accept: application/json',
                    // Not compressed, so that the bytes counted below are the bytes kept.
                    'Accept-Encoding: identity'],
                'body' => $this->body($question),
                // The first limit is for silence only; the second is for the whole call.
                'timeout' => self::SECONDS,
                'max_duration' => self::SECONDS,
                'max_redirects' => 0,
                'verify_peer' => true,
                'verify_host' => true,
                // The trial used no proxy, and the client would obey one named in the environment.
                'no_proxy' => '*',
                // Whatever is thrown here ends the call, and reaches the `catch` below as the client's own exception.
                'on_progress' => static function (int $received): void {
                    if ($received > self::MOST_BYTES) {
                        throw new \LogicException('The reply is too long.');
                    }
                },
            ]);
            $status = $response->getStatusCode();
            $text = $response->getContent(false);
        } catch (TransportExceptionInterface $failed) {
            // Nothing was sent if no byte of the request was: a refused connection, or a handshake that failed. Otherwise it may have run,
            // and is paid for. (`pretransfer_time` is above 0 even for a refused connection.) A client that doesn't say counts as sent.
            $wasSent = null !== $response && 0 !== $response->getInfo('request_size');
            $this->log($wasSent ? 'no_answer' : 'not_sent', $this->milliseconds($response?->getInfo('total_time')), exception: $failed::class);

            throw new ModelFailed($wasSent ? $this->worstCaseMicrousd() : 0, self::MODEL);
        }

        $milliseconds = $this->milliseconds($response->getInfo('total_time'));
        if (200 !== $status) {
            $code = $this->code($text);
            $this->log('status', $milliseconds, $status, $code);

            throw new ModelFailed(0, self::MODEL, 429 === $status && self::ALLOWANCE_USED_UP === $code);
        }

        return $this->reply($text, $milliseconds);
    }

    private function body(string $question): string
    {
        return json_encode([
            'model' => self::MODEL,
            'messages' => [['role' => 'system', 'content' => AskInstructions::TEXT], ['role' => 'user', 'content' => $question]],
            'tools' => AskTools::schemas(),
            'temperature' => 0,
            'max_completion_tokens' => self::MOST_TOKENS_OUT,
            'tool_choice' => 'required',
            'parallel_tool_calls' => true,
            'chat_template_kwargs' => ['enable_thinking' => false],
        ], \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_SLASHES | \JSON_UNESCAPED_UNICODE);
    }

    private function reply(string $text, int $milliseconds): ModelReply
    {
        $data = json_decode($text, true);
        $data = \is_array($data) && \is_array($data['result'] ?? null) ? $data['result'] : $data;
        $choice = \is_array($data) ? $data['choices'][0] ?? null : null;
        if (!\is_array($choice) || !\is_array($choice['message'] ?? null)) {
            // It ran, and what it used can't be told.
            $this->log('unreadable', $milliseconds, 200);

            throw new ModelFailed($this->worstCaseMicrousd(), self::MODEL);
        }

        $in = $data['usage']['prompt_tokens'] ?? null;
        $out = $data['usage']['completion_tokens'] ?? null;
        $isKnown = \is_int($in) && \is_int($out) && $in > 0 && $out >= 0 && max($in, $out) <= self::MOST_TOKENS_BELIEVED;
        [$in, $out, $cost] = $isKnown ? [$in, $out, $this->cost($in, $out)] : [0, 0, $this->worstCaseMicrousd()];

        if ('content_filter' === ($choice['finish_reason'] ?? null)) {
            $this->log('filtered', $milliseconds, 200);

            throw new ModelFailed($cost, self::MODEL, tokensIn: $in, tokensOut: $out);
        }
        $calls = $choice['message']['tool_calls'] ?? [];

        return new ModelReply(array_map($this->asked(...), array_values(\is_array($calls) ? $calls : [])), self::MODEL, $in, $out, $cost);
    }

    /** Whatever is missing or strange becomes a call that {@see \App\Modules\Ai\Application\AskInterpreter} refuses. */
    private function asked(mixed $call): AskCall
    {
        $function = \is_array($call) ? $call['function'] ?? $call : [];
        $name = \is_array($function) ? $function['name'] ?? '' : '';
        $arguments = \is_array($function) ? $function['arguments'] ?? null : null;
        if (\is_string($arguments)) {
            $arguments = \in_array(trim($arguments), ['', 'null'], true) ? null : json_decode($arguments, true) ?? false;
        }

        return new AskCall(\is_string($name) ? $name : '', null === $arguments || \is_array($arguments) ? $arguments : false);
    }

    /** The provider's own error number, and nothing else of the body. */
    private function code(string $text): ?int
    {
        $data = json_decode($text, true);
        $code = \is_array($data) ? $data['errors'][0]['code'] ?? $data['error']['code'] ?? null : null;

        return \is_int($code) || (\is_string($code) && 1 === preg_match('/\A\d{1,9}\z/', $code)) ? (int) $code : null;
    }

    /** In millionths of a dollar, rounded up. */
    private function cost(int $tokensIn, int $tokensOut): int
    {
        return (int) ceil(($tokensIn * self::NEURONS_IN + $tokensOut * self::NEURONS_OUT) * self::MICROUSD_PER_NEURON / 1_000_000);
    }

    /** The first setting that is wrong; null when all are right, or when Ask is switched off on purpose. */
    private function badSetting(): ?string
    {
        return match (true) {
            'none' === $this->provider => null,
            'cloudflare' !== $this->provider => 'AI_PROVIDER',
            // Both go into an address or a header, so nothing but the expected characters may pass.
            1 !== preg_match('/\A[0-9a-f]{32}\z/i', $this->account) => 'AI_PROVIDER_ACCOUNT',
            1 !== preg_match('/\A[A-Za-z0-9._-]{20,200}\z/', $this->token) => 'AI_PROVIDER_TOKEN',
            default => null,
        };
    }

    private function milliseconds(int|float|null $seconds): int
    {
        return (int) ceil(($seconds ?? 0) * 1_000);
    }

    private function log(string $kind, int $milliseconds, ?int $status = null, ?int $code = null, ?string $exception = null): void
    {
        // In the text because the server's log shows only that, and at this level because it drops the ones below.
        $this->logger->error('Ask: the model call failed ({kind}, status {status}, code {code}, exception {exception}, {milliseconds} ms)', [
            'kind' => $kind,
            'status' => $status,
            'code' => $code,
            'exception' => $exception,
            'milliseconds' => $milliseconds,
        ]);
    }
}
