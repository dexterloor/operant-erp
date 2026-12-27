<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response as OpenApiResponse;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Modules\Ai\ApiResource\AskAssistantInput;
use App\Modules\Ai\ApiResource\AssistantResource;
use App\Modules\Ai\ApiResource\AssistantTopicsResource;
use App\Modules\Ai\ApiResource\State\AskAssistantProcessor;
use App\Modules\Ai\ApiResource\State\AssistantTopicsProvider;
use App\Modules\Ai\Application\AiReadConnection;
use App\Modules\Ai\Application\Ask;
use App\Modules\Ai\Application\AskDeadline;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\Ai\Application\AskOutOfTime;
use App\Modules\Ai\Application\ModelFailed;
use App\Modules\Ai\Infrastructure\CloudflareModelClient;
use App\Modules\Analytics\Application\Contract\ReorderRule;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\AuditLog\Application\Contract\AiQuestionLimit;
use App\Modules\AuditLog\Application\Contract\AiQuestionLog;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionRefused;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Modules\AuditLog\Application\Contract\AiWorkspaceNotIncluded;
use App\Modules\Inventory\Application\Contract\ManagedItemsSql;
use App\Modules\Purchasing\Application\Contract\OpenPurchaseLinesSql;
use App\Modules\Sales\Application\Contract\OpenSalesLinesSql;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Http\Problem\TransactionContention;
use App\Platform\Security\PermissionGate;
use App\Platform\Security\RequestIdentity;
use App\Platform\Tenancy\TenantContext;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception as DatabaseFailure;
use Doctrine\DBAL\Exception\DriverException;
use PhpParser\Node;
use PhpParser\NodeFinder;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor\NameResolver;
use PhpParser\NodeVisitor\ParentConnectingVisitor;
use PhpParser\ParserFactory;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Contracts\HttpClient\Exception\TransportExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * **What a source file of `Modules\Ai` may say** (`docs/session13/ask-c4-sec.md` §6). The module runs beside `erp_app`, so what keeps
 * it from that login is this list: every class, function and kind of call it uses is one of these, or the file is refused. An
 * allow-list, because a list of forbidden things would miss the next way round.
 *
 * What it can't see is wiring that isn't in the source; `AiContainerTest` reads that from the running container.
 */
final class AiSourceRules
{
    public const MODULE = 'App\\Modules\\Ai\\';

    /** Other modules' classes that hold only constants or pure calculation. `AiContainmentTest` checks that they still do. */
    public const PURE_CONTRACTS = [ManagedItemsSql::class, OpenPurchaseLinesSql::class, OpenSalesLinesSql::class, ReorderRule::class];

    private const CLASSES = [
        ...self::PURE_CONTRACTS,
        // The values Ask's one way to write takes. The way itself is in the list below, for one file.
        AiPartOutcome::class, AiQuestionPart::class, AiQuestionResult::class,
        RequestIdentity::class,
        \Attribute::class, \BackedEnum::class, \LogicException::class, \Throwable::class,
    ];

    /**
     * What one file may name and no other file may: the class it declares => the classes. The connection, the network, the question
     * log and the web framework each have their one place.
     */
    private const BY_FILE = [
        AiReadConnection::class => [Connection::class, TenantContext::class],
        CloudflareModelClient::class => [HttpClientInterface::class, TransportExceptionInterface::class, LoggerInterface::class, \SensitiveParameter::class],
        Ask::class => [AiQuestionLog::class, AiQuestionRefused::class, AiQuestionLimit::class, AiWorkspaceNotIncluded::class, ApiProblem::class, LoggerInterface::class,
            DatabaseFailure::class, DriverException::class, TransactionContention::class],
        AskDeadline::class => [ClockInterface::class, \DateTimeImmutable::class, \DateTimeZone::class],
        ModelFailed::class => [\RuntimeException::class],
        AskOutOfTime::class => [\RuntimeException::class],
        AssistantResource::class => [ApiProperty::class, ApiResource::class, Post::class, OpenApiOperation::class, OpenApiResponse::class, RequestBody::class, PermissionGate::class],
        AssistantTopicsResource::class => [ApiProperty::class, ApiResource::class, Get::class, OpenApiOperation::class, PermissionGate::class],
        AskAssistantInput::class => [ApiProperty::class],
        AskAssistantProcessor::class => [Operation::class, ProcessorInterface::class, ApiProblem::class, Request::class],
        AssistantTopicsProvider::class => [Operation::class, ProviderInterface::class],
    ];

    /** What an API attribute may set. The rest could name a service, an expression or a class to run. */
    private const API_SETTINGS = ['shortName', 'operations', 'uriTemplate', 'name', 'status', 'openapi', 'input', 'denormalizationContext', 'read', 'processor', 'provider', 'extraProperties',
        'required', 'schema', 'operationId', 'summary', 'description', 'requestBody', 'responses'];

    /** Property type => the methods that may be called on it. Nothing else may be done with such a property, passing it on included. */
    private const USES = [
        RequestIdentity::class => ['authenticated'],
        TenantContext::class => ['establishon'],
        Connection::class => ['istransactionactive', 'begintransaction', 'executestatement', 'fetchallassociative', 'rollback', 'close'],
        HttpClientInterface::class => ['request'],
        AiQuestionLog::class => ['reserve', 'finish', 'isincluded'],
        // The server's log drops everything below an error.
        LoggerInterface::class => ['error'],
        ClockInterface::class => ['now'],
    ];

    private const FUNCTIONS = [
        'addcslashes', 'array_column', 'array_diff_key', 'array_filter', 'array_intersect_key', 'array_keys', 'array_map', 'array_slice', 'array_values',
        'ceil', 'count', 'implode', 'in_array', 'is_array', 'is_int', 'is_string', 'json_decode', 'json_encode', 'ksort', 'max', 'mb_check_encoding', 'mb_str_split', 'mb_strlen', 'mb_strtolower',
        'number_format', 'preg_match', 'preg_quote', 'preg_replace', 'serialize', 'sprintf', 'str_contains', 'strtolower', 'trim',
    ];

    /** Of those, the ones that call something they are given. A name in text would get round the list above. */
    private const TAKE_A_CALLBACK = ['array_filter', 'array_map'];

    /** Types that say nothing about what is held, so a container could put anything there. */
    private const OPEN_TYPES = ['closure', 'callable', 'object', 'mixed', 'iterable', 'self', 'static'];

    /** What a request holds besides the caller's address: the token, cookies, other parameters. */
    private const OF_A_REQUEST = ['headers', 'server', 'cookies', 'query', 'request', 'attributes', 'files'];

    /** Other ways to the same, and the words of an exception, which can hold the question, the address of the provider or a stored value. */
    private const NEVER_CALLED = ['getcontent', 'getpayload', 'toarray', 'getuser', 'getpassword', 'getsession', 'getmessage', 'getprevious', 'gettrace', 'gettraceasstring', '__tostring'];

    private const OUTSIDE_WORLD = ['GLOBALS', '_ENV', '_SERVER', '_GET', '_POST', '_COOKIE', '_FILES', '_REQUEST', '_SESSION'];

    /** @return list<string> what is wrong with the file, empty when nothing is */
    public static function broken(string $source): array
    {
        $nodes = (new ParserFactory())->createForNewestSupportedVersion()->parse($source) ?? [];
        $nodes = (new NodeTraverser(new NameResolver(), new ParentConnectingVisitor()))->traverse($nodes);
        $find = new NodeFinder();
        $broken = [];

        $declared = null;
        foreach ($find->findInstanceOf($nodes, Node\Stmt\ClassLike::class) as $class) {
            if (null !== $declared && null !== $class->namespacedName) {
                // The rights below belong to the first, and a second would have them too.
                $broken[] = 'declares a second class, '.$class->namespacedName->toString();
            }
            $declared ??= $class->namespacedName?->toString();
            if ($class instanceof Node\Stmt\Class_ && null !== $class->extends && !str_starts_with($class->extends->toString(), self::MODULE)
                && !\in_array($class->extends->toString(), self::BY_FILE[$declared] ?? [], true)) {
                $broken[] = 'extends '.$class->extends->toString();
            }
        }

        foreach (self::classesNamed($nodes) as $name) {
            $allowed = str_starts_with($name, self::MODULE)
                || str_starts_with($name, 'App\\SharedKernel\\')
                || \in_array($name, self::CLASSES, true)
                || \in_array($name, self::BY_FILE[$declared] ?? [], true);
            if (!$allowed) {
                $broken[] = 'names the class '.$name;
            }
        }

        foreach ($find->find($nodes, static fn (Node $node): bool => true) as $node) {
            $broken[] = match (true) {
                $node instanceof Node\Expr\FuncCall && !$node->name instanceof Node\Name => 'calls a function by a value',
                $node instanceof Node\Expr\FuncCall && !\in_array($node->name->toLowerString(), self::FUNCTIONS, true) => 'calls the function '.$node->name->toString(),
                $node instanceof Node\Expr\FuncCall && \in_array($node->name->toLowerString(), self::TAKE_A_CALLBACK, true) && !self::hasPlainCallback($node) => 'gives '.$node->name->toString().' a callback that can\'t be read',
                $node instanceof Node\Expr\BinaryOp\Pipe => 'uses the pipe operator, which calls a function by a value',
                ($node instanceof Node\Expr\New_ || $node instanceof Node\Expr\StaticCall || $node instanceof Node\Expr\ClassConstFetch || $node instanceof Node\Expr\StaticPropertyFetch) && $node->class instanceof Node\Expr
                    && !self::asksForAName($node) => 'uses a class by a value',
                $node instanceof Node\Expr\New_ && $node->class instanceof Node\Stmt\Class_ => 'declares an anonymous class',
                ($node instanceof Node\Expr\MethodCall || $node instanceof Node\Expr\NullsafeMethodCall || $node instanceof Node\Expr\PropertyFetch || $node instanceof Node\Expr\NullsafePropertyFetch
                    || $node instanceof Node\Expr\StaticCall || $node instanceof Node\Expr\ClassConstFetch) && !$node->name instanceof Node\Identifier => 'uses a member by a value',
                $node instanceof Node\Expr\Eval_, $node instanceof Node\Expr\Include_, $node instanceof Node\Expr\ShellExec, $node instanceof Node\Stmt\Global_, $node instanceof Node\Stmt\InlineHTML => 'runs or reads something else: '.$node->getType(),
                $node instanceof Node\Expr\Variable && (!\is_string($node->name) || \in_array($node->name, self::OUTSIDE_WORLD, true)) => 'uses the variable '.(\is_string($node->name) ? $node->name : 'named by a value'),
                $node instanceof Node\Stmt\TraitUse => 'uses a trait',
                // Output during a request lets PHP notice that the caller left, and it would stop before the question is recorded.
                $node instanceof Node\Stmt\Echo_, $node instanceof Node\Expr\Print_ => 'writes output',
                $node instanceof Node\Arg && null !== $why = self::wrongApiSetting($node) => $why,
                ($node instanceof Node\Expr\PropertyFetch || $node instanceof Node\Expr\NullsafePropertyFetch) && $node->name instanceof Node\Identifier
                    && \in_array($node->name->toString(), self::OF_A_REQUEST, true) => 'reads the request: '.$node->name->toString(),
                ($node instanceof Node\Expr\MethodCall || $node instanceof Node\Expr\NullsafeMethodCall) && $node->name instanceof Node\Identifier && \in_array($node->name->toLowerString(), self::NEVER_CALLED, true)
                    && !('getcontent' === $node->name->toLowerString() && CloudflareModelClient::class === $declared) => 'reads what it may not: ->'.$node->name->toString().'()',
                $node instanceof Node\Expr\Cast\Array_, $node instanceof Node\Expr\Cast\Object_ => 'turns an object into an array, which shows what it keeps private',
                $node instanceof Node\Expr\AssignRef => 'keeps a reference',
                $node instanceof Node\Expr\Variable && 'this' === $node->name && !self::isOnlyLookedInto($node) => 'uses $this as a value',
                $node instanceof Node\Expr\FuncCall && 'serialize' === $node->name->toLowerString() && AskInterpreter::class !== $declared => 'serializes outside the interpreter',
                $node instanceof Node\Scalar\String_ && self::namesAClass($node->value) => 'names a class or a service in text: '.$node->value,
                default => null,
            };
        }

        return array_values(array_unique(array_filter([...$broken, ...self::looseTypes($find, $nodes), ...self::misused($find, $nodes)])));
    }

    /**
     * Every class a file names: imports, types, attributes, `new`, static calls, `extends`, `implements`, `catch`, constants.
     *
     * @param array<Node> $nodes with names resolved
     *
     * @return list<string>
     */
    public static function classesNamed(array $nodes): array
    {
        $names = [];
        foreach ((new NodeFinder())->findInstanceOf($nodes, Node\Name::class) as $name) {
            $parent = $name->getAttribute('parent');
            if ($parent instanceof Node\Expr\FuncCall || $parent instanceof Node\Expr\ConstFetch || $parent instanceof Node\Stmt\Namespace_ || $name->isSpecialClassName()) {
                continue;
            }
            if ($parent instanceof Node\UseItem) {
                $group = $parent->getAttribute('parent');
                $names[] = ($group instanceof Node\Stmt\GroupUse ? $group->prefix->toString().'\\' : '').$name->toString();
            } elseif (!$parent instanceof Node\Stmt\GroupUse) {
                $names[] = $name->toString();
            }
        }

        return array_values(array_unique($names));
    }

    /**
     * What a class can be given must have a type that says what it is.
     *
     * @param array<Node> $nodes
     *
     * @return list<string>
     */
    private static function looseTypes(NodeFinder $find, array $nodes): array
    {
        $slots = [];
        foreach ($find->findInstanceOf($nodes, Node\Stmt\Property::class) as $property) {
            $slots['$'.$property->props[0]->name->toString()] = $property->type;
        }
        foreach ($find->findInstanceOf($nodes, Node\Stmt\ClassMethod::class) as $method) {
            $isTheConstructor = '__construct' === $method->name->toLowerString();
            if (!$isTheConstructor && !$method->isPublic()) {
                continue;
            }
            foreach ($method->params as $parameter) {
                \assert($parameter->var instanceof Node\Expr\Variable && \is_string($parameter->var->name));
                $slots[$method->name->toString().'($'.$parameter->var->name.')'] = $parameter->type;
            }
            if (!$isTheConstructor) {
                $slots[$method->name->toString().'()'] = $method->returnType;
            }
        }

        // The interface gives its parameter no other type.
        $isAProcessor = [] !== $find->find($nodes, static fn (Node $node): bool => $node instanceof Node\Stmt\Class_
            && \in_array(ProcessorInterface::class, array_map(static fn (Node\Name $name): string => $name->toString(), $node->implements), true));
        $loose = [];
        foreach ($slots as $where => $type) {
            if (null === $type) {
                $loose[] = $where.' has no type';
                continue;
            }
            foreach ($find->find([$type], static fn (Node $node): bool => $node instanceof Node\Identifier || $node instanceof Node\Name) as $name) {
                if (\in_array(strtolower($name->toString()), self::OPEN_TYPES, true) && !('process($data)' === $where && $isAProcessor) && !($name instanceof Node\Name && $name->isSpecialClassName())) {
                    $loose[] = $where.' can hold anything: '.$name->toString();
                }
                if (Connection::class === $name->toString() && !str_starts_with($where, '__construct(')) {
                    $loose[] = $where.' hands out the connection';
                }
            }
        }

        return $loose;
    }

    /**
     * The objects that could do harm are only ever called, and only the methods listed. `TenantContext::establishOn()` is given
     * the connection, which is the one time it is passed on.
     *
     * @param array<Node> $nodes
     *
     * @return list<string>
     */
    private static function misused(NodeFinder $find, array $nodes): array
    {
        $types = [];
        foreach ([...$find->findInstanceOf($nodes, Node\Param::class), ...$find->findInstanceOf($nodes, Node\Stmt\Property::class)] as $slot) {
            // Inside a `?` or a union the uses below wouldn't be followed.
            foreach (null === $slot->type || $slot->type instanceof Node\Name ? [] : $find->findInstanceOf([$slot->type], Node\Name::class) as $name) {
                if (isset(self::USES[$name->toString()])) {
                    return ['takes '.$name->toString().' in a type that isn\'t only that'];
                }
            }
        }
        foreach ($find->findInstanceOf($nodes, Node\Param::class) as $parameter) {
            if ($parameter->type instanceof Node\Name && isset(self::USES[$parameter->type->toString()]) && $parameter->var instanceof Node\Expr\Variable && \is_string($parameter->var->name)) {
                if (0 === $parameter->flags) {
                    return ['takes '.$parameter->type->toString().' in a way that can\'t be followed'];
                }
                $types[$parameter->var->name] = $parameter->type->toString();
            }
        }
        foreach ($find->findInstanceOf($nodes, Node\Stmt\Property::class) as $property) {
            if ($property->type instanceof Node\Name && isset(self::USES[$property->type->toString()])) {
                return ['keeps '.$property->type->toString().' in a way that can\'t be followed'];
            }
        }

        $misused = [];
        foreach ($find->find($nodes, static fn (Node $node): bool => $node instanceof Node\Expr\PropertyFetch || $node instanceof Node\Expr\NullsafePropertyFetch) as $fetch) {
            \assert($fetch instanceof Node\Expr\PropertyFetch || $fetch instanceof Node\Expr\NullsafePropertyFetch);
            $type = $fetch->name instanceof Node\Identifier ? $types[$fetch->name->toString()] ?? null : null;
            if (null === $type) {
                continue;
            }
            $parent = $fetch->getAttribute('parent');
            $isCalled = $parent instanceof Node\Expr\MethodCall && $parent->var === $fetch && !$parent->isFirstClassCallable()
                && $parent->name instanceof Node\Identifier && \in_array($parent->name->toLowerString(), self::USES[$type], true);
            $call = $parent instanceof Node\Arg ? $parent->getAttribute('parent') : null;
            $isGivenToTheTenancy = Connection::class === $type && $call instanceof Node\Expr\MethodCall && $call->name instanceof Node\Identifier && 'establishon' === $call->name->toLowerString();
            if (!$isCalled && !$isGivenToTheTenancy) {
                $misused[] = 'uses '.$type.' for something else on line '.$fetch->getStartLine();
            }
        }
        // The same methods reached some other way, such as through a local variable.
        foreach ([...$find->findInstanceOf($nodes, Node\Expr\MethodCall::class), ...$find->findInstanceOf($nodes, Node\Expr\NullsafeMethodCall::class)] as $call) {
            if ($call->name instanceof Node\Identifier && \in_array($call->name->toLowerString(), ['run', 'call', 'bindto', 'set', 'clear', 'getconnection', 'getnativeconnection', 'getcontainer'], true)) {
                $misused[] = 'calls ->'.$call->name->toString().'()';
            }
        }

        return $misused;
    }

    /** `$this->…` and `match ($this)`. As a value, a class's own private properties could be read off it. */
    private static function isOnlyLookedInto(Node\Expr\Variable $this_): bool
    {
        $parent = $this_->getAttribute('parent');

        return (($parent instanceof Node\Expr\PropertyFetch || $parent instanceof Node\Expr\MethodCall) && $parent->var === $this_)
            || ($parent instanceof Node\Expr\Match_ && $parent->cond === $this_);
    }

    /** The callback is written out where it is used, or is `name(...)`, whose name the list of functions covers. No callback is fine too. */
    private static function hasPlainCallback(Node\Expr\FuncCall $call): bool
    {
        if ($call->isFirstClassCallable()) {
            return false;
        }
        foreach ($call->getArgs() as $argument) {
            if ($argument->unpack || null !== $argument->name) {
                return false;
            }
        }
        $callback = $call->getArgs()['array_map' === $call->name->toLowerString() ? 0 : 1]->value ?? null;

        return null === $callback || $callback instanceof Node\Expr\Closure || $callback instanceof Node\Expr\ArrowFunction
            || ($callback instanceof Node\Expr\CallLike && $callback->isFirstClassCallable());
    }

    /** `$failure::class` gives a name and does nothing with it. */
    private static function asksForAName(Node $node): bool
    {
        return $node instanceof Node\Expr\ClassConstFetch && $node->name instanceof Node\Identifier && 'class' === $node->name->toLowerString();
    }

    /** An argument of an API attribute that isn't listed, or that names a processor or provider outside the module. */
    private static function wrongApiSetting(Node\Arg $argument): ?string
    {
        $call = $argument->getAttribute('parent');
        $class = match (true) {
            $call instanceof Node\Attribute => $call->name->toString(),
            $call instanceof Node\Expr\New_ && $call->class instanceof Node\Name => $call->class->toString(),
            default => '',
        };
        if (!str_starts_with($class, 'ApiPlatform\\')) {
            return null;
        }
        $setting = $argument->name?->toString() ?? '(without a name)';
        if (!\in_array($setting, self::API_SETTINGS, true)) {
            return 'sets '.$setting.' on the API';
        }
        $value = $argument->value;
        $isOurs = $value instanceof Node\Expr\ClassConstFetch && $value->class instanceof Node\Name && str_starts_with($value->class->toString(), self::MODULE) && self::asksForAName($value);

        return \in_array($setting, ['processor', 'provider', 'input'], true) && !$isOurs ? 'gives the API a '.$setting.' that isn\'t the module\'s own' : null;
    }

    private static function namesAClass(string $text): bool
    {
        // A field of the provider's reply, and one of the log's. The only classes of those names are PHP's own.
        if (\in_array($text, ['error', 'exception'], true)) {
            return false;
        }

        return 1 === preg_match('/^\\\\?(App|Doctrine|Symfony)\\\\|^doctrine\.|^\\\\?[A-Za-z_][\w\\\\]*::\w+$/i', $text)
            || (1 === preg_match('/^\\\\?[A-Za-z_][\w\\\\]*$/', $text) && (class_exists($text) || interface_exists($text)));
    }
}
