<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Modules\UserManagement\Infrastructure\Http\CredentialKeyBootCheck;
use PhpParser\Node;
use PhpParser\NodeFinder;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor\NameResolver;
use PhpParser\NodeVisitor\ParentConnectingVisitor;
use PhpParser\ParserFactory;
use Psr\Log\LoggerInterface;

/**
 * **How a source file may write to the server's log.** The logger is Symfony's own (no Monolog). In production, and in a worker,
 * it drops everything below `error`, and it writes a value only where the message has that value's `{key}`. So a warning is never
 * read by anybody, and a value without its place in the message is lost. An exception given as a value is written whole, with its
 * message and its trace, and a message can quote an address.
 *
 * What it can't see: whether a text holds an address; a value that comes to `false` or `null`, which is written as nothing; a value
 * prepared in more than one step, or in another method; an exception kept in a property; a logger reached by reflection or by a
 * cast of its owner. Tests that look for an address, and review, cover the first.
 */
final class LogLineRules
{
    private const LEVELS = ['error', 'critical', 'alert', 'emergency'];

    /** What an exception can be asked for that quotes data. */
    private const WORDS = ['getmessage', 'getprevious', 'gettrace', 'gettraceasstring', '__tostring'];

    /** All an exception may be asked for. Anything else can quote data: a mail exception's `getDebug()` holds the whole conversation, the recipient included. */
    private const PLACE_AND_CODE = ['getfile', 'getline', 'getcode', 'getsqlstate', 'getstatuscode', 'gettype'];

    /** The one class that writes to PHP's log itself, because it runs before there is a logger. Its line is fixed text. */
    private const WITHOUT_A_LOGGER = CredentialKeyBootCheck::class;

    /** Its messages may contain a variable, because `AiSourceRules` already refuses an exception's words there. */
    private const MAY_JOIN_A_VARIABLE = 'App\\Modules\\Ai\\';

    /** @return array{calls: int, broken: list<string>} */
    public static function read(string $source): array
    {
        // Every rule is about something with "log" in its name, and most files have nothing of the kind.
        if (false === stripos($source, 'log')) {
            return ['calls' => 0, 'broken' => []];
        }
        $traverser = new NodeTraverser(new NameResolver(), new ParentConnectingVisitor(true));
        $nodes = $traverser->traverse((new ParserFactory())->createForHostVersion()->parse($source) ?? []);
        $find = new NodeFinder();
        [$properties, $broken] = self::loggers($find, $nodes);
        $namespace = $find->findFirstInstanceOf($nodes, Node\Stmt\Namespace_::class);
        $mayJoin = $namespace instanceof Node\Stmt\Namespace_ && str_starts_with($namespace->name?->toString().'\\', self::MAY_JOIN_A_VARIABLE);

        $class = $find->findFirstInstanceOf($nodes, Node\Stmt\Class_::class);
        if (self::WITHOUT_A_LOGGER !== $class?->namespacedName?->toString()) {
            foreach ($find->findInstanceOf($nodes, Node\Expr\FuncCall::class) as $call) {
                if ($call->name instanceof Node\Name && \in_array($call->name->toLowerString(), ['error_log', 'syslog'], true)) {
                    $broken[] = self::at($call, 'writes to the log without the logger');
                }
            }
        }

        $calls = 0;
        foreach ($find->find($nodes, static fn (Node $node): bool => $node instanceof Node\Expr\PropertyFetch || $node instanceof Node\Expr\NullsafePropertyFetch) as $fetch) {
            \assert($fetch instanceof Node\Expr\PropertyFetch || $fetch instanceof Node\Expr\NullsafePropertyFetch);
            if (!$fetch->name instanceof Node\Identifier) {
                if ([] !== $properties && $fetch->var instanceof Node\Expr\Variable && 'this' === $fetch->var->name) {
                    $broken[] = self::at($fetch, 'reads a property by a value beside a logger');
                }
                continue;
            }
            // `logger` even where this file declares none: a trait would use its class's.
            if (!\in_array($fetch->name->toString(), ['logger', ...$properties], true)) {
                continue;
            }
            $call = self::parent($fetch);
            if (!$fetch instanceof Node\Expr\PropertyFetch || !$fetch->var instanceof Node\Expr\Variable || 'this' !== $fetch->var->name
                || !$call instanceof Node\Expr\MethodCall || $call->var !== $fetch || $call->isFirstClassCallable()
                || !$call->name instanceof Node\Identifier || !\in_array($call->name->toLowerString(), self::LEVELS, true)) {
                $broken[] = self::at($fetch, 'uses the logger for something other than error() or above');
                continue;
            }
            ++$calls;
            array_push($broken, ...self::line($find, $call, $mayJoin));
        }

        return ['calls' => $calls, 'broken' => array_values(array_unique($broken))];
    }

    /**
     * A logger is held in one way only, so that every use of it can be found.
     *
     * @param array<Node> $nodes
     *
     * @return array{list<string>, list<string>} the names of the properties, what is broken
     */
    private static function loggers(NodeFinder $find, array $nodes): array
    {
        $properties = $broken = [];
        foreach ($find->findInstanceOf($nodes, Node\Name::class) as $name) {
            $parent = self::parent($name);
            $class = $name->toString();
            if ($parent instanceof Node\UseItem) {
                $group = self::parent($parent);
                $class = ($group instanceof Node\Stmt\GroupUse ? $group->prefix->toString().'\\' : '').$class;
            }
            if ($parent instanceof Node\Stmt\Namespace_ || 1 !== preg_match('/\A\\\\?(Psr\\\\Log\\\\|Monolog\\\\|Symfony\\\\Component\\\\HttpKernel\\\\Log\\\\)|Logger(Interface|Trait|Aware\w*)?\z/i', $class)) {
                continue;
            }
            if (0 === strcasecmp($class, LoggerInterface::class)) {
                if ($parent instanceof Node\UseItem) {
                    continue;
                }
                if ($parent instanceof Node\Param && $parent->type === $name && $parent->isPrivate() && null === $parent->default
                    && $parent->var instanceof Node\Expr\Variable && \is_string($parent->var->name)) {
                    $properties[] = $parent->var->name;
                    continue;
                }
            }
            $broken[] = self::at($name, 'names a logging class other than a private LoggerInterface the constructor promotes: '.$class);
        }
        foreach ($find->findInstanceOf($nodes, Node\Scalar\String_::class) as $text) {
            if (1 === preg_match('/\A@?(monolog\.)?logger(\..*)?\z|\A\\\\?Psr\\\\Log\\\\/i', $text->value)) {
                $broken[] = self::at($text, 'names a logger in text');
            }
        }
        // The same object as the constructor's own variable.
        foreach ($find->findInstanceOf($nodes, Node\Expr\Variable::class) as $variable) {
            if (\is_string($variable->name) && \in_array($variable->name, $properties, true) && !self::parent($variable) instanceof Node\Param) {
                $broken[] = self::at($variable, 'uses the logger as a variable');
            }
        }

        return [$properties, $broken];
    }

    /** @return list<string> */
    private static function line(NodeFinder $find, Node\Expr\MethodCall $call, bool $mayJoin): array
    {
        $arguments = $call->getArgs();
        foreach ($arguments as $argument) {
            if ($argument->unpack || null !== $argument->name) {
                return [self::at($call, 'gives its message and values by name or unpacked')];
            }
        }
        if (!\in_array(\count($arguments), [1, 2], true)) {
            return [self::at($call, 'takes a message and its values, and nothing else')];
        }

        [$exceptions, $lists] = self::unsafe($find, $call);
        $broken = [];
        $message = '';
        foreach (self::pieces($arguments[0]->value) as $piece) {
            if ($piece instanceof Node\Scalar\String_) {
                $message .= $piece->value;
            } elseif ($mayJoin && $piece instanceof Node\Expr\Variable && \is_string($piece->name) && !\in_array($piece->name, $exceptions, true)) {
                $message .= "\0";
            } else {
                $broken[] = self::at($call, 'has a message that isn\'t plain text; put the value in the array and {its key} in the text');
            }
        }
        $values = $arguments[1]->value ?? new Node\Expr\Array_();
        if (!$values instanceof Node\Expr\Array_) {
            return [...$broken, self::at($call, 'takes its values from somewhere else than an array written in the call')];
        }

        preg_match_all('/\{([^{}]*)\}/', $message, $places);
        $keys = [];
        foreach ($values->items as $item) {
            if ($item->byRef || !$item->key instanceof Node\Scalar\String_) {
                $broken[] = self::at($call, 'has a value without a key written as text');
                continue;
            }
            $key = $keys[] = $item->key->value;
            if (!$item->value instanceof Node\Scalar\String_ && !\in_array($key, $places[1], true)) {
                $broken[] = self::at($call, 'loses a value, because the message has no {'.$key.'}');
            }
            foreach (self::results($item->value) as $result) {
                if ($result instanceof Node\Expr\Array_ || $result instanceof Node\Expr\Cast\Array_
                    || ($result instanceof Node\Expr\Variable && \in_array($result->name, $lists, true))) {
                    $broken[] = self::at($call, 'gives a list, which is written as [array]: '.$key);
                }
            }
            if (self::quotes($find, $item->value, $exceptions)) {
                $broken[] = self::at($call, 'gives an exception or its words: '.$key);
            }
        }
        foreach (array_diff($places[1], $keys) as $place) {
            $broken[] = self::at($call, 'has no value for {'.$place.'}');
        }

        return $broken;
    }

    /**
     * The variables of the surrounding method that hold an exception or its words, and those that hold a list.
     *
     * @return array{list<string>, list<string>}
     */
    private static function unsafe(NodeFinder $find, Node\Expr\MethodCall $call): array
    {
        $method = $call;
        while (null !== $method && !$method instanceof Node\Stmt\ClassMethod) {
            $method = self::parent($method);
        }
        if (null === $method) {
            return [[], []];
        }
        $exceptions = $lists = [];
        foreach ($find->findInstanceOf([$method], Node\Stmt\Catch_::class) as $catch) {
            if (null !== $catch->var && \is_string($catch->var->name)) {
                $exceptions[] = $catch->var->name;
            }
        }
        foreach ($find->findInstanceOf([$method], Node\Param::class) as $parameter) {
            if (null === $parameter->type || !$parameter->var instanceof Node\Expr\Variable || !\is_string($parameter->var->name)) {
                continue;
            }
            foreach ($find->find([$parameter->type], static fn (Node $node): bool => $node instanceof Node\Name || $node instanceof Node\Identifier) as $type) {
                \assert($type instanceof Node\Name || $type instanceof Node\Identifier);
                if (is_a($type->toString(), \Throwable::class, true)) {
                    $exceptions[] = $parameter->var->name;
                } elseif ('array' === $type->toLowerString()) {
                    $lists[] = $parameter->var->name;
                }
            }
        }
        foreach ($find->findInstanceOf([$method], Node\Expr\Assign::class) as $assign) {
            if ($assign->var instanceof Node\Expr\ArrayDimFetch && $assign->var->var instanceof Node\Expr\Variable && \is_string($assign->var->var->name)) {
                $lists[] = $assign->var->var->name;
            }
            if (!$assign->var instanceof Node\Expr\Variable || !\is_string($assign->var->name)) {
                continue;
            }
            if ($assign->expr instanceof Node\Expr\Array_) {
                $lists[] = $assign->var->name;
            }
            if (self::quotes($find, $assign->expr, $exceptions)) {
                $exceptions[] = $assign->var->name;
            }
        }

        return [$exceptions, $lists];
    }

    /**
     * Whether an expression holds an exception itself, or asks one for its words.
     *
     * @param list<string> $exceptions
     */
    private static function quotes(NodeFinder $find, Node\Expr $value, array $exceptions): bool
    {
        return null !== $find->findFirst([$value], static function (Node $node) use ($exceptions): bool {
            if ($node instanceof Node\Expr\MethodCall || $node instanceof Node\Expr\NullsafeMethodCall) {
                if (!$node->name instanceof Node\Identifier) {
                    return true;
                }
                $method = $node->name->toLowerString();
                if ('getmessage' === $method && self::parent($node) instanceof Node\Expr\ClassConstFetch) {
                    return false; // The class of the message in a Messenger envelope.
                }

                return \in_array($method, self::WORDS, true)
                    || ($node->var instanceof Node\Expr\Variable && \in_array($node->var->name, $exceptions, true) && !\in_array($method, self::PLACE_AND_CODE, true));
            }
            if (!$node instanceof Node\Expr\Variable || !\in_array($node->name, $exceptions, true)) {
                return false;
            }
            $parent = self::parent($node);

            return !(($parent instanceof Node\Expr\MethodCall || $parent instanceof Node\Expr\NullsafeMethodCall) && $parent->var === $node)
                && !$parent instanceof Node\Expr\ClassConstFetch && !$parent instanceof Node\Expr\Instanceof_;
        });
    }

    /** @return list<Node\Expr> */
    private static function pieces(Node\Expr $message): array
    {
        return $message instanceof Node\Expr\BinaryOp\Concat ? [...self::pieces($message->left), ...self::pieces($message->right)] : [$message];
    }

    /**
     * What an expression can come to.
     *
     * @return list<Node\Expr>
     */
    private static function results(Node\Expr $value): array
    {
        return match (true) {
            $value instanceof Node\Expr\Ternary => [...self::results($value->if ?? $value->cond), ...self::results($value->else)],
            $value instanceof Node\Expr\BinaryOp\Coalesce => [...self::results($value->left), ...self::results($value->right)],
            $value instanceof Node\Expr\Match_ => array_merge(...array_map(static fn (Node\MatchArm $arm): array => self::results($arm->body), $value->arms)),
            default => [$value],
        };
    }

    private static function parent(Node $node): ?Node
    {
        $parent = $node->getAttribute('weak_parent');

        return $parent instanceof \WeakReference ? $parent->get() : null;
    }

    private static function at(Node $node, string $what): string
    {
        return 'line '.$node->getStartLine().' '.$what;
    }
}
