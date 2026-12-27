<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Tests\Support\LogLineRules;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **Every line the source writes to the server's log is one that is written, with its values** ({@see LogLineRules} says why each rule
 * is there). `CredentialTransplantTest` reads one such line back from the running container's logger.
 */
final class LogLinesTest extends TestCase
{
    private const SRC = __DIR__.'/../../src';

    /** The calls there were when this was written: a check that finds fewer isn't reading them. */
    private const AT_LEAST = 12;

    #[Test]
    public function everyLogLineIsWrittenWithItsValues(): void
    {
        $calls = 0;
        $broken = [];
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(self::SRC, \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);
            if ('php' !== $file->getExtension()) {
                continue;
            }
            $read = LogLineRules::read((string) file_get_contents($file->getPathname()));
            $calls += $read['calls'];
            foreach ($read['broken'] as $what) {
                $broken[] = substr($file->getPathname(), \strlen(self::SRC) + 1).' '.$what;
            }
        }

        self::assertSame([], $broken);
        self::assertGreaterThanOrEqual(self::AT_LEAST, $calls);
    }

    /** @return iterable<string, array{string, string}> what is planted, and a word of the complaint */
    public static function plants(): iterable
    {
        $level = 'for something other than error()';
        yield 'a warning' => [self::body('$this->logger->warning("x");'), $level];
        yield 'a notice' => [self::body('$this->logger->notice("x");'), $level];
        yield 'info' => [self::body('$this->logger->info("x");'), $level];
        yield 'debug' => [self::body('$this->logger->debug("x");'), $level];
        yield 'log() with a level' => [self::body('$this->logger->log("error", "x");'), $level];
        yield 'a level by a value' => [self::body('$l = "warning"; $this->logger->{$l}("x");'), $level];
        yield '?->' => [self::body('$this->logger?->error("x");'), $level];
        yield '$this?->' => [self::body('$this?->logger->error("x");'), $level];
        yield 'a call as a value' => [self::body('$f = $this->logger->error(...);'), $level];
        yield 'a copy' => [self::body('$l = $this->logger; $l->warning("x");'), $level];
        yield 'passed on' => [self::body('other($this->logger);'), $level];
        yield 'a callback' => [self::body('call_user_func([$this->logger, "warning"], "x");'), $level];
        yield 'the logger of another object' => [self::body('$that->logger->error("x");'), $level];
        yield 'the property by a value' => [self::body('$p = "logger"; $this->{$p}->warning("x");'), 'property by a value'];
        yield 'a trait' => ["<?php\nnamespace App\\X;\ntrait T { function a(): void { \$this->logger->warning('x'); } }", $level];

        $held = 'names a logging class other than';
        yield 'nullable' => [self::holding('private ?LoggerInterface $logger'), $held];
        yield 'null by default' => [self::holding('private LoggerInterface $logger = null'), $held];
        yield 'a union' => [self::holding('private LoggerInterface|string $logger'), $held];
        yield 'not promoted' => [self::holding('LoggerInterface $logger'), $held];
        yield 'not private' => [self::holding('protected LoggerInterface $logger'), $held];
        yield 'another logger' => [self::holding('private \Symfony\Component\HttpKernel\Log\Logger $logger'), $held];
        yield 'an import of another logger' => ["<?php\nnamespace App\\X;\nuse Monolog\\Logger as Lines;", $held];
        yield 'an import in a group' => ["<?php\nnamespace App\\X;\nuse Psr\\Log\\{LogLevel};", $held];
        yield 'LoggerAwareInterface' => ["<?php\nnamespace App\\X;\nfinal class P implements \\Psr\\Log\\LoggerAwareInterface {}", $held];
        yield 'LoggerAwareTrait' => ["<?php\nnamespace App\\X;\nfinal class P { use \\Psr\\Log\\LoggerAwareTrait; }", $held];
        yield 'a property' => ["<?php\nnamespace App\\X;\nfinal class P { private \\Psr\\Log\\LoggerInterface \$l; }", $held];
        yield 'its class name' => [self::body('$this->container->get(LoggerInterface::class);'), $held];
        yield 'its service name' => [self::body('$this->container->get("logger");'), 'names a logger in text'];
        yield 'the constructor\'s variable' => ["<?php\nnamespace App\\X;\nfinal class P { function __construct(private \\Psr\\Log\\LoggerInterface \$log) { \$log->warning('x'); } }", 'as a variable'];

        $direct = 'without the logger';
        yield 'error_log()' => [self::body('error_log("x");'), $direct];
        yield 'error_log() from the root' => [self::body('\error_log("x");'), $direct];
        yield 'syslog()' => [self::body('syslog(4, "x");'), $direct];

        $plain = 'isn\'t plain text; put the value in the array';
        yield 'a variable in the text' => [self::body('$this->logger->error("x {$id}");'), $plain];
        yield 'a variable joined' => [self::body('$this->logger->error("x ".$id);'), $plain];
        yield 'a call in the message' => [self::body('$this->logger->error(sprintf("x %s", $id));'), $plain];
        yield 'an exception\'s words in the message' => [self::body('try { b(); } catch (\Throwable $e) { $this->logger->error("x ".$e->getMessage()); }'), $plain];
        yield 'a variable in the text in Ask' => [self::body('$this->logger->error("x {$id}");', 'App\Modules\Ai\Application'), $plain];
        yield 'a call in the message in Ask' => [self::body('$this->logger->error("x ".b());', 'App\Modules\Ai\Application'), $plain];
        yield 'an exception\'s words in a variable in Ask' => [self::body('try { b(); } catch (\Throwable $e) { $m = $e->getMessage(); $this->logger->error("x ".$m); }', 'App\Modules\Ai\Application'), $plain];
        yield 'a module that only sounds like Ask' => [self::body('$this->logger->error("x ".$id);', 'App\Modules\Aim'), $plain];

        yield 'values in a variable' => [self::body('$c = ["id" => $id]; $this->logger->error("x {id}", $c);'), 'somewhere else'];
        yield 'values joined' => [self::body('$this->logger->error("x {id}", ["id" => $id] + $more);'), 'somewhere else'];
        yield 'values spread' => [self::body('$this->logger->error("x", [...$more]);'), 'without a key'];
        yield 'a value without a key' => [self::body('$this->logger->error("x", [$id]);'), 'without a key'];
        yield 'a key by a value' => [self::body('$this->logger->error("x {id}", [$key => $id]);'), 'without a key'];
        yield 'values by name' => [self::body('$this->logger->error(message: "x", context: ["id" => $id]);'), 'by name or unpacked'];
        yield 'unpacked' => [self::body('$this->logger->error(...["x", ["id" => $id]]);'), 'by name or unpacked'];
        yield 'a value without its place' => [self::body('$this->logger->error("x", ["id" => $id]);'), 'no {id}'];
        yield 'a place without its value' => [self::body('$this->logger->error("x {id}");'), 'no value for {id}'];
        yield 'a place with spaces' => [self::body('$this->logger->error("x { id }", ["id" => $id]);'), 'no {id}'];

        $list = 'gives a list';
        yield 'a list' => [self::body('$this->logger->error("x {l}", ["l" => [$id]]);'), $list];
        yield 'a list on one side' => [self::body('$this->logger->error("x {l}", ["l" => $id ? [$id] : "none"]);'), $list];
        yield 'a list in a variable' => [self::body('$l = []; $l[] = $id; $this->logger->error("x {l}", ["l" => $l]);'), $list];
        yield 'a list from a parameter' => [self::body('$this->logger->error("x {l}", ["l" => $list]);'), $list];

        $words = 'an exception or its words';
        $caught = static fn (string $value): string => self::body('try { b(); } catch (\Throwable $e) { $this->logger->error("x {e}", ["e" => '.$value.']); }');
        yield 'the exception' => [$caught('$e'), $words];
        yield 'the exception as text' => [$caught('(string) $e'), $words];
        yield 'the exception inside a call' => [$caught('substr($e, 0, 9)'), $words];
        yield 'its message' => [$caught('$e->getMessage()'), $words];
        yield 'its message, spelled otherwise' => [$caught('$e?->GETMESSAGE()'), $words];
        yield 'the one before it' => [$caught('$e->getPrevious()::class'), $words];
        yield 'the mail server\'s conversation' => [$caught('$e->getDebug()'), $words];
        yield 'the query and its parameters' => [$caught('$e->getQuery()'), $words];
        yield 'its trace' => [$caught('json_encode($e->getTrace())'), $words];
        yield 'its trace as text' => [$caught('$e->getTraceAsString()'), $words];
        yield '__toString()' => [$caught('$e->__toString()'), $words];
        yield 'a method by a value' => [$caught('$e->{$m}()'), $words];
        yield 'its message in a variable' => [self::body('try { b(); } catch (\Throwable $e) { $m = $e->getMessage(); $this->logger->error("x {e}", ["e" => $m]); }'), $words];
        yield 'the message of an exception that was kept' => [self::body('$this->logger->error("x {e}", ["e" => $this->failed->getMessage()]);'), $words];
        yield 'the trace of an exception that was kept' => [self::body('$this->logger->error("x {e}", ["e" => json_encode($this->failed->getTrace())]);'), $words];
        yield 'an exception from a parameter' => [self::body('$this->logger->error("x {e}", ["e" => $failure]);'), $words];
    }

    #[Test]
    #[DataProvider('plants')]
    public function eachWayToLoseALineOrToSayTooMuchIsRefused(string $source, string $complaint): void
    {
        self::assertStringContainsString($complaint, implode("\n", LogLineRules::read($source)['broken']));
    }

    #[Test]
    public function aCorrectLineIsAccepted(): void
    {
        $correct = <<<'PHP'
            try { b(); } catch (\Throwable $e) {
                $this->logger->critical('Nothing but text.');
                $this->logger->error('Refused {type}.', ['type' => $envelope->getMessage()::class]);
                $this->logger->error('It failed '.'({id}, {class} at {place}, {state}, {names}).', [
                    'id' => $id, 'class' => $e::class, 'place' => basename($e->getFile()).':'.$e->getLine(), 'kind' => 'database',
                    'state' => $e instanceof \PDOException ? $e->getCode() : null, 'names' => [] === $list ? 'none' : implode(', ', $list),
                ]);
            }
            PHP;
        self::assertSame(['calls' => 3, 'broken' => []], LogLineRules::read(self::body($correct)));

        $joined = '$this->logger->error($id." is missing ({id})", ["id" => $id]);';
        self::assertSame(['calls' => 1, 'broken' => []], LogLineRules::read(self::body($joined, 'App\Modules\Ai\Application')));
    }

    private static function body(string $body, string $namespace = 'App\X'): string
    {
        return "<?php\nnamespace $namespace;\nuse Psr\\Log\\LoggerInterface;\nfinal class P {\n function __construct(private LoggerInterface \$logger) {}\n"
            ." function a(string \$id, array \$list, \\RuntimeException \$failure): void { $body }\n}\n";
    }

    private static function holding(string $parameter): string
    {
        return "<?php\nnamespace App\\X;\nuse Psr\\Log\\LoggerInterface;\nfinal class P { function __construct($parameter) {} }\n";
    }
}
