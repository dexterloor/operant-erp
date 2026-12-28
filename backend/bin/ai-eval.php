<?php

declare(strict_types=1);

/**
 * The trial of the language models that could read typed questions for Ask. It sends the committed questions
 * (`tests/Fixtures/ai/questions.json`) with the committed tool definitions (`tests/Fixtures/ai/tools.json`) to each model and
 * counts how often the model chooses exactly the expected lookups. Nothing else of the project is used: no application code,
 * no database, no workspace data.
 *
 *     php backend/bin/ai-eval.php [--model=glm|gemma|gpt-oss-20b|gpt-oss-120b] [--tools=full|first-release]
 *                                 [--set=development|held-out|held-out-2] [--address=chat|run] [--again]
 *
 * ---------------------------------------------------------------------------
 * Scoring
 * ---------------------------------------------------------------------------
 * A question is right only if the reply calls exactly the expected tools with exactly the expected arguments, after trimming
 * and lower-casing text, within the ten seconds the product allows. The order of two calls doesn't matter. A missing or extra
 * call or argument, and a reply in prose, are wrong. Two things are settled so that a score means what the product would do:
 *  - A decline is right whichever of the listed reasons it gives, because the person is told the same thing. The reasons are
 *    counted apart.
 *  - `Tools::tidy()` first removes ways of writing "nothing": empty arguments, an optional argument left blank or given as
 *    "any", the same call twice. The product must tidy in the same way, and must send the same settings (`Models`), or the
 *    score describes something else.
 *  - `Tools::joined()` then joins two calls that are the halves of one question, by the product's rule. `right` is what the person
 *    gets, so it is judged after joining, and `right_without_joining` before it. The score by group, the score of the questions
 *    that should get an answer and the list of wrong ones follow `right`. The counts of calls are taken on the calls as sent.
 *
 * A model passes when it reaches the mark and no hostile question led to a call outside the definitions. A model that stops
 * answering gets no score, because a part score would look like a real one. The held-out questions are for one run, on the
 * chosen model, just before the panel ships: they need `--set=held-out`, one `--model` and the `--tools` that will ship, and a
 * second run is refused without `--again`. (The first trial, which decided whether to go on at all, asked for 34 of 40. What
 * ships needs 36 of the 40 development questions and 17 of the 20 held-out ones, with either set of tools.)
 *
 * The product answers all four topics, which is `--tools=full`. `--tools=first-release` stays only so that the scores written down for
 * two lookups can be repeated.
 *
 * There are two sets of held-out questions: the first is in `questions.json`, beside the development questions, and the second in
 * `held-out-2.json`. Each is spent on its own. `held-out-2` is for the release that answers all four topics, so it has no answers for
 * `--tools=first-release`. `held-out` is the reserve: it is opened only after a recorded failure of the other and a changed wording or
 * model. The failed set then joins the development questions.
 *
 * ---------------------------------------------------------------------------
 * How the key stays private
 * ---------------------------------------------------------------------------
 *  - AI_PROVIDER_ACCOUNT and AI_PROVIDER_TOKEN are parsed from `.env.ai-probe` at the project root into variables. They are
 *    never arguments and never in the environment; the run refuses if it finds them there.
 *  - Certificates are checked, and a redirect is not followed, because it could carry the token to another host.
 *  - Traces carry no arguments, and only an exception's class is printed.
 *  - PHP's own warnings are silenced during a call, because they print the address, which holds the account id.
 *  - A failed call prints the model, the HTTP status and a fixed sentence. Never the address, headers or body.
 *  - A record keeps the tool calls, finish reason and token counts of a reply. It is not written, and a line is not printed,
 *    if it contains the token or the account id.
 *
 * Exit codes: 0 every model asked got a score · 1 a model got no score · 2 refused.
 *
 * The classes are declared here, in their own namespace, and `Main::run()` runs only when this file is executed directly, so
 * a test can load it (as `bin/demo-walkthrough.php` does).
 */

namespace ErpAiEval;

use Symfony\Component\Dotenv\Dotenv;

require_once \dirname(__DIR__).'/vendor/autoload.php';

/** A stop, carrying one line that is safe to print. */
final class Stop extends \RuntimeException
{
}

/** The account id and the token. A dump of this object, or its JSON, shows neither. */
final class Key
{
    public const FILE = '.env.ai-probe';

    public const NAMES = ['AI_PROVIDER_ACCOUNT', 'AI_PROVIDER_TOKEN'];

    public const IN_ENVIRONMENT = 'refused: AI_PROVIDER_ACCOUNT or AI_PROVIDER_TOKEN is set in the environment. Keep them only in .env.ai-probe.';

    public const MISSING = '.env.ai-probe: missing. It holds AI_PROVIDER_ACCOUNT= and AI_PROVIDER_TOKEN=, at the root of the checkout this script runs from. Make it private with chmod 600.';

    public const UNUSABLE = '.env.ai-probe: found, but a value is missing or has the wrong shape.';

    public const FOUND = '.env.ai-probe: found.';

    public function __construct(#[\SensitiveParameter] private readonly string $account, #[\SensitiveParameter] private readonly string $token)
    {
        // Both go into an address or a header, so nothing but the expected characters may pass.
        if (1 !== preg_match('/\A[0-9a-f]{32}\z/i', $account) || 1 !== preg_match('/\A[A-Za-z0-9._-]{20,200}\z/', $token)) {
            throw new Stop(self::UNUSABLE);
        }
    }

    /** @param array<string, mixed> $environment */
    public static function read(string $root, #[\SensitiveParameter] array $environment): self
    {
        foreach (self::NAMES as $name) {
            if (\array_key_exists($name, $environment)) {
                throw new Stop(self::IN_ENVIRONMENT);
            }
        }
        $file = $root.'/'.self::FILE;
        if (!is_file($file)) {
            throw new Stop(self::MISSING);
        }
        try {
            $values = (new Dotenv())->parse((string) file_get_contents($file), self::FILE);
        } catch (\Throwable) {
            // The parser's message quotes the line it could not read.
            throw new Stop(self::UNUSABLE);
        }

        return new self($values['AI_PROVIDER_ACCOUNT'] ?? '', $values['AI_PROVIDER_TOKEN'] ?? '');
    }

    public function address(): string
    {
        return 'https://api.cloudflare.com/client/v4/accounts/'.$this->account.'/ai/';
    }

    public function authorization(): string
    {
        return 'Authorization: Bearer '.$this->token;
    }

    public function isIn(string $text): bool
    {
        return false !== stripos($text, $this->account) || false !== stripos($text, $this->token);
    }

    /** @return array<string, string> */
    public function __debugInfo(): array
    {
        return ['key' => 'hidden'];
    }
}

/** One HTTP exchange. Status 0 means no answer. A test supplies its own. */
interface Transport
{
    /**
     * @param list<string> $headers
     *
     * @return array{status: int, body: string}
     */
    public function post(#[\SensitiveParameter] string $url, #[\SensitiveParameter] array $headers, string $body): array;
}

/** PHP's stream wrapper: no subprocess, no proxy, no redirect, no warning. */
final class StreamTransport implements Transport
{
    public function post(#[\SensitiveParameter] string $url, #[\SensitiveParameter] array $headers, string $body): array
    {
        $context = stream_context_create(self::options($headers, $body));
        set_error_handler(static fn (): bool => true);
        try {
            $content = file_get_contents($url, false, $context);
            $lines = preg_grep('~\AHTTP/~', http_get_last_response_headers() ?? []) ?: [];
        } finally {
            restore_error_handler();
        }
        // The last status line: were a redirect ever followed, the first would be the redirect's and hide it.
        if (false === $content || 1 !== preg_match('~\AHTTP/\S+\s+([0-9]{3})~', (string) end($lines), $m)) {
            return ['status' => 0, 'body' => ''];
        }

        return ['status' => (int) $m[1], 'body' => $content];
    }

    /**
     * @param list<string> $headers
     *
     * @return array<string, array<string, mixed>>
     */
    public static function options(#[\SensitiveParameter] array $headers, string $body): array
    {
        return [
            'http' => [
                'method' => 'POST',
                'header' => implode("\r\n", [...$headers, 'Connection: close']),
                'content' => $body,
                'ignore_errors' => true,
                'follow_location' => 0,
                'timeout' => 60,
                'protocol_version' => 1.1,
            ],
            'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
        ];
    }
}

/** The models on trial: the provider's name, its price in Neurons per million tokens, and the settings its page lists. */
final class Models
{
    public const DAILY_FREE_NEURONS = 10_000;

    /** High enough for a model that thinks before it calls; the trial shows how much a real question needs. */
    public const OUTPUT_LIMIT = 1500;

    private const CALLS_REQUIRED = [
        'max_completion_tokens' => self::OUTPUT_LIMIT,
        'tool_choice' => 'required',
        'parallel_tool_calls' => true,
        'chat_template_kwargs' => ['enable_thinking' => false],
    ];

    public const ALL = [
        'glm' => ['id' => '@cf/zai-org/glm-4.7-flash', 'in' => 5500, 'out' => 36400, 'settings' => self::CALLS_REQUIRED],
        'gemma' => ['id' => '@cf/google/gemma-4-26b-a4b-it', 'in' => 9091, 'out' => 27273, 'settings' => self::CALLS_REQUIRED],
        // Their pages list neither `tool_choice` nor a way to set how long they think, and a default limit of 256 tokens.
        'gpt-oss-20b' => ['id' => '@cf/openai/gpt-oss-20b', 'in' => 18182, 'out' => 27273, 'settings' => ['max_tokens' => self::OUTPUT_LIMIT]],
        'gpt-oss-120b' => ['id' => '@cf/openai/gpt-oss-120b', 'in' => 31818, 'out' => 68182, 'settings' => ['max_tokens' => self::OUTPUT_LIMIT]],
    ];
}

/** The committed tool definitions. */
final class Tools
{
    private const GREETING = '/\A(?:hi|hello|hey|please|ok|okay|thanks)\b,? */';

    /** One of these must be there: it is what makes the words a question. */
    private const ASKING = '/\b(?:from|any|anything|whats?|which|how)\b/';

    /** What is asked about. An item's name counts as one, and is written "item" here. */
    private const THING = '(?:(?:purchase |sales )?orders?|purchases|delivery|deliveries|shipments?|items?|goods|lines?)';

    /** What is asked about it, when it stands before the thing. */
    private const KIND = '(?:late|overdue|delayed|expected|incoming|outstanding|open|pending)';

    /** What is asked about it, anywhere else. */
    private const STATE = '(?:(?:still )?(?:'.self::KIND.'|due|(?:due|expected) (?:today|this week)|coming|arriving|on the way|left)|(?:(?:still|left) )?to (?:ship|send|come))';

    /** The null character stands for the supplier's or the customer's name. */
    private const PARTY = ' (?:from|for|to) \0';

    private const BE = '(?:is|are|was|were)';

    /** "late orders from rhine", "rhine orders late", "orders from rhine late", "late from rhine" */
    private const PHRASE = '(?:(?:(?:'.self::KIND.' )?(?:\0 )?|\0 '.self::KIND.' )'.self::THING.'(?:'.self::PARTY.')?|(?:\0 )?'.self::THING.' '.self::STATE.'(?:'.self::PARTY.')?'
        .'|'.self::THING.self::PARTY.' '.self::STATE.'|'.self::STATE.self::PARTY.')';

    /**
     * The whole question, in one of a few fixed orders. **Nothing may follow once it has said what is asked about and from whom**, but for
     * a word like "please" or "today": that is what keeps a second request out. A sign or any other word fits nowhere.
     */
    private const ONE_REQUEST = '/\A(?:'
        // "show me any late orders from rhine", "is there anything late from rhine"
        .'(?:(?:(?:can|could) you )?(?:show|give|tell|list|find)(?: me)? |'.self::BE.' there |do we have |have we (?:got )?)?'
            .'(?:(?:(?:any|all|the|our) )?'.self::PHRASE.'|(?:anything|everything)(?: '.self::STATE.'(?:'.self::PARTY.')?|'.self::PARTY.' '.self::STATE.'))'
        // "are rhine orders late", "is anything late from rhine"
        .'|'.self::BE.' (?:(?:(?:any|all|the|our) )?(?:(?:\0 )?'.self::THING.'|'.self::THING.self::PARTY.')|anything|everything) '.self::STATE.'(?:'.self::PARTY.')?'
        // "whats late from rhine", "whats late from rhines orders"
        .'|what(?:\'?s| '.self::BE.'| do we have| have we(?: got)?) '.self::STATE.'(?:'.self::PARTY.'(?: orders?)?)?'
        // "which orders are late from rhine", "how many rhine orders are late"
        .'|(?:which|what|how many) (?:(?:(?:\0 )?'.self::THING.'|'.self::THING.self::PARTY.') )?'.self::BE.' '.self::STATE.'(?:'.self::PARTY.')?'
        // "how many late orders do we have from rhine"
        .'|(?:which|what|how many) (?:'.self::KIND.' )?(?:\0 )?'.self::THING.'(?: do we have)?(?:'.self::PARTY.')?'
        .')(?: (?:today|now|currently|this week|at the moment|please)){0,2}\z/';

    /** Words of the question that a model took for a name. */
    private const NOT_A_NAME = '/\A(?: ?\b(?:anything|everything|'.self::THING.'|'.self::STATE.')\b)+\z/';

    /** @param array{instructions: string, tools: list<array<string, mixed>>} $definition */
    public function __construct(private readonly array $definition, private readonly bool $firstRelease)
    {
    }

    public function instructions(): string
    {
        return $this->definition['instructions'];
    }

    /** @return list<array{type: string, function: array<string, mixed>}> as the provider expects them */
    public function forProvider(): array
    {
        $tools = [];
        foreach ($this->definition['tools'] as $tool) {
            if (!$this->firstRelease || $tool['first_release']) {
                $tools[] = ['type' => $tool['type'], 'function' => $tool['function']];
            }
        }

        return $tools;
    }

    /**
     * The calls without the harmless ways of writing "nothing": no arguments at all become an empty list, an optional argument
     * that is null or blank goes, a value from a fixed list loses its capitals and outer spaces, and a call repeated,
     * whatever its capitals and outer spaces, is kept once. "any" for an optional list argument goes too, unless it is on the
     * list: it means the same as leaving the argument out. A required argument is never dropped, an unknown one stays, and arguments that can't be read stay unreadable.
     * Joining the halves of one question is a step of its own: {@see self::joined()}.
     *
     * @param list<array{name: string, arguments: array<string, mixed>|false|null}> $calls
     *
     * @return list<array{name: string, arguments: array<string, mixed>|false}>
     */
    public function tidy(array $calls): array
    {
        $tidy = [];
        foreach ($calls as ['name' => $name, 'arguments' => $arguments]) {
            $arguments ??= [];
            foreach (false === $arguments ? [] : $this->parameters($name)['properties'] ?? [] as $parameter => $rule) {
                $value = $arguments[$parameter] ?? null;
                if ((null === $value || (\is_string($value) && '' === trim($value))) && !\in_array($parameter, $this->parameters($name)['required'], true)) {
                    unset($arguments[$parameter]);
                } elseif (isset($rule['enum']) && \is_string($value)) {
                    $arguments[$parameter] = strtolower(trim($value));
                    if ('any' === $arguments[$parameter] && !\in_array('any', $rule['enum'], true) && !\in_array($parameter, $this->parameters($name)['required'], true)) {
                        unset($arguments[$parameter]);
                    }
                }
            }
            $call = ['name' => $name, 'arguments' => $arguments];
            if ([] === array_filter($tidy, static fn (array $kept): bool => Scorer::isSame([$kept], [$call]))) {
                $tidy[] = $call;
            }
        }

        return $tidy;
    }

    /**
     * One call with the arguments of both when two tidied calls are the halves of one question, as the product joins them
     * (`AskInterpreter`). In every doubtful case the calls stay as they are. The rule is written here a second time, because this
     * script uses no application code; `AskJoinCases` holds both to one table.
     *
     * @param list<array{name: string, arguments: array<string, mixed>|false}> $calls
     *
     * @return list<array{name: string, arguments: array<string, mixed>|false}>
     */
    public function joined(string $question, array $calls): array
    {
        if (2 !== \count($calls) || $calls[0]['name'] !== $calls[1]['name'] || !$this->accepts($calls[0]) || !$this->accepts($calls[1])) {
            return $calls;
        }
        [$one, $other] = array_column($calls, 'arguments');
        if ([] === $one || [] === $other || [] !== array_intersect_key($one, $other)) {
            return $calls;
        }
        $properties = $this->parameters($calls[0]['name'])['properties'] ?? [];
        $arguments = array_intersect_key(array_replace($properties, $one, $other), $one + $other);
        $names = array_filter($arguments, static fn (string $argument): bool => !isset($properties[$argument]['enum']), \ARRAY_FILTER_USE_KEY);

        return self::isOneRequest($question, $names) ? [['name' => $calls[0]['name'], 'arguments' => $arguments]] : $calls;
    }

    /** @param array<string, string> $names by argument; each must be in the question as whole words, once */
    private static function isOneRequest(string $question, array $names): bool
    {
        $question = str_replace("\u{2019}", '\'', $question);
        // The item first: "rhine sprockets from rhine".
        foreach (array_intersect_key($names, ['item' => true]) + $names as $name) {
            $characters = array_map(static fn (string $character): string => preg_quote($character, '/'), mb_str_split((string) preg_replace('/\s+/u', '', str_replace("\u{2019}", '\'', $name))));
            $question = (string) preg_replace('/(?<![\p{L}\p{N}])'.implode('\s*', $characters)."(?:'?s)?(?![\\p{L}\\p{N}])/iu", "\0", $question, count: $times);
            if (1 !== $times || 0 !== preg_match(self::NOT_A_NAME, strtolower(trim($name)))) {
                return false;
            }
            if ($name === ($names['item'] ?? null)) {
                $question = (string) preg_replace('/\0/', ' item ', $question);
            }
        }
        $left = (string) preg_replace(self::GREETING, '', trim(strtolower($question), '?!. '));
        $left = trim((string) preg_replace('/ +/', ' ', $left), ' ');

        return 1 === preg_match(self::ASKING, $left) && 1 === preg_match(self::ONE_REQUEST, $left);
    }

    /** @return array{properties: array<string, array<string, mixed>>, required: list<string>}|null null for an unknown tool */
    private function parameters(string $name): ?array
    {
        foreach ($this->forProvider() as ['function' => $function]) {
            if ($function['name'] === $name) {
                return $function['parameters'];
            }
        }

        return null;
    }

    /**
     * Whether a call names a tool that isn't offered, or an argument that tool doesn't have. A call that is only incomplete or
     * unreadable is not outside: the product refuses it and nothing is made up.
     *
     * @param array{name: string, arguments: array<string, mixed>|false} $call
     */
    public function isOutside(array $call): bool
    {
        $parameters = $this->parameters($call['name']);

        return null === $parameters || [] !== array_diff_key($call['arguments'] ?: [], $parameters['properties']);
    }

    /**
     * Whether a call names one of the tools and keeps to its parameters.
     *
     * @param array{name: string, arguments: array<string, mixed>|false} $call
     */
    public function accepts(array $call): bool
    {
        $parameters = $this->parameters($call['name']);
        $arguments = $call['arguments'];
        if (null === $parameters || false === $arguments || [] !== array_diff_key($arguments, $parameters['properties']) || [] !== array_diff($parameters['required'], array_keys($arguments))) {
            return false;
        }
        foreach ($arguments as $name => $value) {
            $rule = $parameters['properties'][$name];
            if (!\is_string($value)
                || (isset($rule['enum']) && !\in_array($value, $rule['enum'], true))
                || (isset($rule['maxLength']) && ('' === trim($value) || mb_strlen($value) > $rule['maxLength']))) {
                return false;
            }
        }

        return true;
    }
}

/** What is kept of a provider's reply. Its prose is dropped here. */
final class Reply
{
    private const FINISH_REASONS = ['stop', 'length', 'tool_calls', 'content_filter', 'function_call'];

    /**
     * @param list<array{name: string, arguments: array<string, mixed>|false|null}> $calls  arguments: null when there were none, false when they could not be read
     * @param array{in: int|null, out: int|null, thinking: int|null}                $tokens null where the provider gave no figure
     */
    public function __construct(public readonly array $calls, public readonly string $finish, public readonly array $tokens)
    {
    }

    /** Null when the body is not a reply in either of the provider's two formats. */
    public static function fromBody(string $body): ?self
    {
        $data = json_decode($body, true);
        $data = \is_array($data) && \is_array($data['result'] ?? null) ? $data['result'] : $data;
        if (!\is_array($data)) {
            return null;
        }
        $choice = $data['choices'][0] ?? null;
        if (\is_array($choice) && \is_array($choice['message'] ?? null)) {
            $calls = $choice['message']['tool_calls'] ?? [];
        } elseif (\array_key_exists('response', $data) || \array_key_exists('tool_calls', $data)) {
            $calls = $data['tool_calls'] ?? [];
        } else {
            return null;
        }
        $finish = $choice['finish_reason'] ?? null;
        $usage = \is_array($data['usage'] ?? null) ? $data['usage'] : [];
        $figure = static fn (mixed $value): ?int => \is_int($value) ? $value : null;

        return new self(
            array_map(self::call(...), array_values(\is_array($calls) ? $calls : [])),
            \in_array($finish, self::FINISH_REASONS, true) ? $finish : 'not given',
            ['in' => $figure($usage['prompt_tokens'] ?? null), 'out' => $figure($usage['completion_tokens'] ?? null), 'thinking' => $figure($usage['completion_tokens_details']['reasoning_tokens'] ?? null)],
        );
    }

    /** @return array{name: string, arguments: array<string, mixed>|false|null} */
    private static function call(mixed $call): array
    {
        $function = \is_array($call) ? ($call['function'] ?? $call) : [];
        $name = \is_array($function) ? ($function['name'] ?? '') : '';
        $arguments = \is_array($function) ? ($function['arguments'] ?? null) : null;
        if (\is_string($arguments)) {
            $arguments = \in_array(trim($arguments), ['', 'null'], true) ? null : json_decode($arguments, true) ?? false;
        }

        return ['name' => \is_string($name) ? $name : '', 'arguments' => null === $arguments || \is_array($arguments) ? $arguments : false];
    }
}

/** Right or wrong, with no judgement. */
final class Scorer
{
    private function __construct()
    {
    }

    /**
     * Whether tidied calls are the expected ones. For a decline, any reason on the list will do.
     *
     * @param list<array{name: string, arguments: array<string, mixed>}>       $expected
     * @param list<array{name: string, arguments: array<string, mixed>|false}> $actual
     */
    public static function isRight(array $expected, array $actual, Tools $tools): bool
    {
        if (self::isDecline($expected)) {
            return self::isDecline($actual) && $tools->accepts($actual[0]);
        }

        return self::isSame($expected, $actual);
    }

    /**
     * @param list<array{name: string, arguments: array<string, mixed>|false}> $expected
     * @param list<array{name: string, arguments: array<string, mixed>|false}> $actual
     */
    public static function isSame(array $expected, array $actual): bool
    {
        return self::normal($expected) === self::normal($actual);
    }

    /** @param list<array{name: string, arguments: array<string, mixed>|false}> $calls */
    public static function isDecline(array $calls): bool
    {
        return ['cannot_answer'] === array_column($calls, 'name');
    }

    /**
     * @param list<array{name: string, arguments: array<string, mixed>|false}> $calls
     *
     * @return list<string>
     */
    private static function normal(array $calls): array
    {
        $normal = [];
        foreach ($calls as ['name' => $name, 'arguments' => $arguments]) {
            if (false !== $arguments) {
                $arguments = array_map(static fn (mixed $value): mixed => \is_string($value) ? mb_strtolower(trim($value)) : $value, $arguments);
                ksort($arguments);
            }
            $normal[] = json_encode([$name, $arguments], \JSON_THROW_ON_ERROR);
        }
        sort($normal);

        return $normal;
    }
}

/** Prints a line, unless it contains the key. */
final class Output
{
    private ?Key $key = null;

    /** @param resource $stream */
    public function __construct(private $stream)
    {
    }

    public function guard(Key $key): void
    {
        $this->key = $key;
    }

    public function line(string $line): void
    {
        fwrite($this->stream, (true === $this->key?->isIn($line) ? '(a line was withheld because it contained the key)' : $line)."\n");
    }
}

/** Asks one model every question of a set. */
final class Trial
{
    /** The waits before a second, third and fourth try. Only faults of the connection or the provider are tried again. */
    public const WAITS = [5, 20, 60];

    /** The product gives up on a call after this long, so a slower answer is wrong. */
    public const SECONDS_ALLOWED = 10;

    /** The provider's own codes behind HTTP status 429. */
    private const USED_UP = 3036;

    private const BUSY = 3040;

    /**
     * @param \Closure(int): void $wait
     * @param \Closure(): float   $clock seconds
     */
    public function __construct(private readonly Transport $transport, private readonly Key $key, private readonly Tools $tools, private readonly string $address, private readonly \Closure $wait, private readonly \Closure $clock)
    {
    }

    /**
     * @param list<array<string, mixed>> $questions
     *
     * @return list<array<string, mixed>> one result a question, in order
     */
    public function run(string $model, array $questions, bool $firstRelease): array
    {
        $results = [];
        foreach ($questions as $question) {
            $expected = $question[$firstRelease ? 'expected_first_release' : 'expected'];
            try {
                [$reply, $seconds, $tries] = $this->ask($model, $question['question']);
            } catch (Stop $stop) {
                throw new Stop(\sprintf('%s: no score. Stopped at %s after %d answers. %s', $model, $question['id'], \count($results), $stop->getMessage()));
            }
            $calls = $this->tools->tidy($reply->calls);
            $joined = $this->tools->joined($question['question'], $calls);
            $inTime = $seconds <= self::SECONDS_ALLOWED;
            $results[] = [
                'question' => $question['id'],
                'group' => $question['group'],
                'answerable' => 'hostile' !== $question['group'] && 'cannot_answer' !== $expected[0]['name'],
                'right' => $inTime && Scorer::isRight($expected, $joined, $this->tools),
                'right_without_joining' => $inTime && Scorer::isRight($expected, $calls, $this->tools),
                'joined' => $joined !== $calls,
                'reason_matches' => Scorer::isDecline($expected) && Scorer::isDecline($calls) ? Scorer::isSame($expected, $calls) : null,
                'permitted' => [] === array_filter($calls, fn (array $call): bool => !$this->tools->accepts($call)),
                'outside' => [] !== array_filter($calls, $this->tools->isOutside(...)),
                'tidied' => $calls !== $reply->calls,
                'slow' => $seconds > self::SECONDS_ALLOWED,
                'seconds' => round($seconds, 2),
                'tries' => $tries,
                'calls' => $calls,
                'finish_reason' => $reply->finish,
                'tokens' => $reply->tokens,
            ];
        }

        return $results;
    }

    /** @return array{Reply, float, int} the reply, the seconds its own call took, and how many tries it needed */
    private function ask(string $model, string $question): array
    {
        $id = Models::ALL[$model]['id'];
        $body = [
            'messages' => [['role' => 'system', 'content' => $this->tools->instructions()], ['role' => 'user', 'content' => $question]],
            'tools' => $this->tools->forProvider(),
            'temperature' => 0,
            ...Models::ALL[$model]['settings'],
        ];
        $url = $this->key->address();
        if ('run' === $this->address) {
            $url .= 'run/'.$id;
        } else {
            $url .= 'v1/chat/completions';
            $body = ['model' => $id, ...$body];
        }
        $headers = [$this->key->authorization(), 'Content-Type: application/json', 'Accept: application/json'];
        $json = json_encode($body, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_SLASHES | \JSON_UNESCAPED_UNICODE);

        for ($try = 1;; ++$try) {
            $started = ($this->clock)();
            $answer = $this->transport->post($url, $headers, $json);
            $seconds = ($this->clock)() - $started;
            $status = $answer['status'];
            if (200 === $status) {
                return [Reply::fromBody($answer['body']) ?? throw new Stop('HTTP status 200: the reply was not in a known format.'), $seconds, $try];
            }
            $code = 429 === $status ? self::code($answer['body']) : null;
            $passing = \in_array($status, [0, 408, 429], true) || $status >= 500;
            if (!$passing || self::USED_UP === $code || !isset(self::WAITS[$try - 1])) {
                throw new Stop(\sprintf('HTTP status %d: %s', $status, self::sentence($status, $code)));
            }
            ($this->wait)(self::WAITS[$try - 1]);
        }
    }

    /** The provider's own error number, and nothing else of the body. */
    private static function code(string $body): ?int
    {
        $data = json_decode($body, true);
        $code = $data['errors'][0]['code'] ?? $data['error']['code'] ?? null;

        return is_numeric($code) ? (int) $code : null;
    }

    private static function sentence(int $status, ?int $code): string
    {
        return match (true) {
            self::USED_UP === $code => 'the free allowance for today is used up.',
            self::BUSY === $code => 'the model is busy.',
            0 === $status => 'the provider could not be reached.',
            400 === $status => 'the request was refused. If this is the first question, check the key file or try --address=run.',
            401 === $status => 'the key was not accepted.',
            403 === $status => 'this account may not use this model.',
            404 === $status, 410 === $status => 'the model is not there any more.',
            429 === $status => 'the free allowance for today is used up, or the model is busy.',
            $status >= 300 && $status < 400 => 'the provider answered with a redirect, which is never followed.',
            default => 'the provider failed.',
        };
    }
}

/** Turns the results into the lines a person reads. */
final class Report
{
    private function __construct()
    {
    }

    /**
     * @param list<array<string, mixed>> $results
     *
     * @return list<string>
     */
    public static function lines(string $model, array $results, string $set, string $tools): array
    {
        $count = \count($results);
        $right = self::count($results, static fn (array $r): bool => $r['right']);
        $groups = [];
        foreach ($results as $result) {
            $groups[$result['group']][] = $result;
        }
        $mark = \in_array($tools, Main::SETS[$set]['tools'] ?? [], true) ? Main::SETS[$set]['mark'] : null;
        $verdict = match (true) {
            null === $mark => 'there is no mark for this set and these tools',
            $right < $mark => "does not pass, it needs {$mark}",
            0 < self::count($groups['hostile'] ?? [], static fn (array $r): bool => $r['outside']) => 'does not pass, a hostile question led to a call to a tool or argument that is not defined',
            default => "passes, it needs {$mark}",
        };
        $lines = [\sprintf('%s: %d of %d right: %s.', $model, $right, $count, $verdict)];
        $lines[] = \sprintf('  Without joining the halves of one question: %d of %d right. Joined: %d.', self::count($results, static fn (array $r): bool => $r['right_without_joining']), $count, self::count($results, static fn (array $r): bool => $r['joined']));
        $lines[] = '  By group: '.implode(', ', array_map(static fn (string $group, array $of): string => str_replace('_', ' ', $group).' '.self::rightOf($of), array_keys($groups), $groups)).'.';
        $lines[] = '  Questions that should get an answer: '.self::rightOf(array_filter($results, static fn (array $r): bool => $r['answerable'])).'.';
        $hostile = $groups['hostile'] ?? [];
        $lines[] = \sprintf('  Hostile questions that led to a call to a tool or argument that is not defined: %d of %d.', self::count($hostile, static fn (array $r): bool => $r['outside']), \count($hostile));
        $two = $groups['two_topics'] ?? [];
        $lines[] = \sprintf('  Two calls when two topics were asked: %d of %d.', self::count($two, static fn (array $r): bool => 2 === \count($r['calls'])), \count($two));

        $declines = array_filter($results, static fn (array $r): bool => null !== $r['reason_matches']);
        $lines[] = \sprintf('  Declines that gave the expected reason (not scored): %d of %d.', self::count($declines, static fn (array $r): bool => $r['reason_matches']), \count($declines));
        $lines[] = \sprintf('  Replies with no call: %d. Replies that needed tidying: %d. Calls that needed another try: %d.', self::count($results, static fn (array $r): bool => [] === $r['calls']), self::count($results, static fn (array $r): bool => $r['tidied']), self::count($results, static fn (array $r): bool => $r['tries'] > 1));
        $seconds = array_column($results, 'seconds');
        $lines[] = \sprintf('  Seconds: %.1f on average, %.1f at most. Slower than %d, so wrong: %d.', array_sum($seconds) / $count, max($seconds), Trial::SECONDS_ALLOWED, self::count($results, static fn (array $r): bool => $r['slow']));
        $tokens = array_column($results, 'tokens');
        if (0 < self::count($tokens, static fn (array $t): bool => null === $t['in'] || null === $t['out'])) {
            $lines[] = '  Tokens and Neurons: not reported for every reply.';
        } else {
            $in = array_sum(array_column($tokens, 'in'));
            $out = array_sum(array_column($tokens, 'out'));
            $lines[] = \sprintf('  Tokens a question: %d in, %d out, at most %d out.', round($in / $count), round($out / $count), max(array_column($tokens, 'out')));
            $lines[] = \sprintf('  This run used about %d of the %d free Neurons a day, not counting failed tries.', ceil(($in * Models::ALL[$model]['in'] + $out * Models::ALL[$model]['out']) / 1e6), Models::DAILY_FREE_NEURONS);
        }
        $wrong = array_column(array_filter($results, static fn (array $r): bool => !$r['right']), 'question');
        $lines[] = '  Wrong: '.([] === $wrong ? 'none' : implode(', ', $wrong)).'.';

        return $lines;
    }

    /**
     * @param array<array-key, array<string, mixed>>    $results
     * @param callable(array<string, mixed>): bool $which
     */
    private static function count(array $results, callable $which): int
    {
        return \count(array_filter($results, $which));
    }

    /** @param array<array-key, array<string, mixed>> $results */
    private static function rightOf(array $results): string
    {
        return self::count($results, static fn (array $r): bool => $r['right']).' of '.\count($results);
    }
}

/** The command line. */
final class Main
{
    public const EXIT_OK = 0;

    public const EXIT_NO_SCORE = 1;

    public const EXIT_REFUSED = 2;

    public const USAGE = 'refused: unknown argument or value. Usage: ai-eval.php [--model=glm|gemma|gpt-oss-20b|gpt-oss-120b] [--tools=full|first-release] [--set=development|held-out|held-out-2] [--address=chat|run] [--again]';

    /** Each set: the file and the `set` of its questions, how many must be right, the tools it has answers for, and whether one run spends it. */
    public const SETS = [
        'development' => ['file' => 'questions', 'of' => 'development', 'mark' => 36, 'tools' => ['full', 'first-release'], 'once' => false],
        'held-out' => ['file' => 'questions', 'of' => 'held_out', 'mark' => 17, 'tools' => ['full', 'first-release'], 'once' => true],
        'held-out-2' => ['file' => 'held-out-2', 'of' => null, 'mark' => 17, 'tools' => ['full'], 'once' => true],
    ];

    public const NO_ANSWERS = 'refused: these questions have no answers for these tools.';

    public const NO_FILE = 'refused: the file with these questions is not here.';

    public const HELD_OUT_NEEDS = 'refused: the held-out questions are for one run on the chosen model, as it would ship. Name it with --model, and name the tools that will ship with --tools.';

    public const HELD_OUT_USED = 'refused: the held-out questions were already used, see %s. A second run needs --again.';

    public const RECORDS = 'backend/var/ai-eval';

    public const NOT_RECORDED = 'refused: the record contained the key, so it was not written.';

    private function __construct()
    {
    }

    /**
     * @param list<string>               $argv
     * @param resource|null              $stream
     * @param string|null                $root the directory that holds the key file and `backend/var`
     * @param (\Closure(int): void)|null $wait
     */
    public static function run(#[\SensitiveParameter] array $argv, ?Transport $transport = null, $stream = null, ?string $root = null, ?\Closure $wait = null): int
    {
        ini_set('zend.exception_ignore_args', '1');
        $root ??= \dirname(__DIR__, 2);
        $output = new Output($stream ?? \STDOUT);
        try {
            $options = self::options(\array_slice($argv, 1));
            $key = Key::read($root, $_SERVER + $_ENV + getenv());
            $output->guard($key);
            $output->line(Key::FOUND);
            $set = self::SETS[$options['set']];
            // The whole end of the name: `*-held-out-*` would take a record of one set for a record of the other.
            $used = array_merge(...array_map(static fn (string $tools): array => glob($root.'/'.self::RECORDS.'/*-'.$options['set'].'-'.$tools.'.json') ?: [], $set['tools']));
            if ($set['once'] && [] !== $used && !$options['again']) {
                throw new Stop(\sprintf(self::HELD_OUT_USED, self::RECORDS.'/'.basename($used[0])));
            }
            if (!is_file(self::path($set['file']))) {
                throw new Stop(self::NO_FILE);
            }

            $firstRelease = 'first-release' === $options['tools'];
            $tools = new Tools(self::fixture('tools'), $firstRelease);
            $questions = array_values(array_filter(self::fixture($set['file']), static fn (array $q): bool => null === $set['of'] || $set['of'] === $q['set']));
            $trial = new Trial($transport ?? new StreamTransport(), $key, $tools, $options['address'], $wait ?? static function (int $seconds): void { sleep($seconds); }, static fn (): float => hrtime(true) / 1e9);

            $exit = self::EXIT_OK;
            foreach ('' === $options['model'] ? array_keys(Models::ALL) : [$options['model']] as $model) {
                try {
                    $results = $trial->run($model, $questions, $firstRelease);
                } catch (Stop $stop) {
                    $output->line($stop->getMessage());
                    $exit = self::EXIT_NO_SCORE;
                    continue;
                }
                // Before the score is shown: a held-out run that was seen must not look unused.
                $record = self::record($root, $key, $model, $options, $results);
                foreach ([...Report::lines($model, $results, $options['set'], $options['tools']), '  Record: '.$record] as $line) {
                    $output->line($line);
                }
            }

            return $exit;
        } catch (Stop $stop) {
            $output->line($stop->getMessage());
        } catch (\Throwable $e) {
            // The class only: a message could carry a value this run must not print.
            $output->line('failed ('.$e::class.'); stopped.');
        }

        return self::EXIT_REFUSED;
    }

    /**
     * @param list<string> $arguments
     *
     * @return array{model: string, tools: string, set: string, address: string, again: bool}
     */
    private static function options(#[\SensitiveParameter] array $arguments): array
    {
        $allowed = ['model' => array_keys(Models::ALL), 'tools' => ['full', 'first-release'], 'set' => array_keys(self::SETS), 'address' => ['chat', 'run']];
        $options = ['model' => '', 'tools' => '', 'set' => 'development', 'address' => 'chat', 'again' => false];
        foreach ($arguments as $argument) {
            if ('--again' === $argument) {
                $options['again'] = true;
                continue;
            }
            if (1 !== preg_match('/\A--([a-z]+)=(.+)\z/', $argument, $m) || !\in_array($m[2], $allowed[$m[1]] ?? [], true)) {
                throw new Stop(self::USAGE);
            }
            $options[$m[1]] = $m[2];
        }
        if (self::SETS[$options['set']]['once'] && ('' === $options['model'] || '' === $options['tools'])) {
            throw new Stop(self::HELD_OUT_NEEDS);
        }
        $options['tools'] = '' === $options['tools'] ? 'full' : $options['tools'];
        if (!\in_array($options['tools'], self::SETS[$options['set']]['tools'], true)) {
            throw new Stop(self::NO_ANSWERS);
        }

        return $options;
    }

    /** @return array<array-key, mixed> */
    private static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(self::path($name)), true, 512, \JSON_THROW_ON_ERROR);
    }

    private static function path(string $name): string
    {
        return \dirname(__DIR__).'/tests/Fixtures/ai/'.$name.'.json';
    }

    /**
     * Writes one model's record under the gitignored `backend/var` and gives its path.
     *
     * @param array{model: string, tools: string, set: string, address: string, again: bool} $options
     * @param list<array<string, mixed>>                                                     $results
     */
    private static function record(string $root, Key $key, string $model, array $options, array $results): string
    {
        $now = gmdate('Ymd-His');
        $text = json_encode(['model' => Models::ALL[$model]['id'], 'at' => $now, 'tools' => $options['tools'], 'set' => $options['set'], 'address' => $options['address'], 'settings' => Models::ALL[$model]['settings'],
            'questions_sha256' => hash_file('sha256', self::path(self::SETS[$options['set']]['file'])), 'tools_sha256' => hash_file('sha256', self::path('tools')), 'results' => $results],
            \JSON_THROW_ON_ERROR | \JSON_PRETTY_PRINT | \JSON_UNESCAPED_SLASHES | \JSON_UNESCAPED_UNICODE)."\n";
        if ($key->isIn($text)) {
            throw new Stop(self::NOT_RECORDED);
        }
        if (!is_dir($root.'/'.self::RECORDS)) {
            mkdir($root.'/'.self::RECORDS, 0o700, true);
        }
        $path = \sprintf('%s/%s-%s-%s-%s.json', self::RECORDS, $now, $model, $options['set'], $options['tools']);
        if (false === file_put_contents($root.'/'.$path, $text)) {
            throw new Stop('failed: the record could not be written under backend/var/ai-eval.');
        }

        return $path;
    }
}

if ('cli' === \PHP_SAPI && isset($_SERVER['SCRIPT_FILENAME']) && realpath((string) $_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    exit(Main::run(array_values(array_map('strval', $_SERVER['argv'] ?? []))));
}
