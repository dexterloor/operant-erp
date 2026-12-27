<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskStatement;
use App\Modules\Inventory\Application\Contract\ManagedItemsSql;
use App\Modules\Inventory\Application\Contract\PickableStock;
use App\Modules\Inventory\Application\Contract\PickableStockSql;
use App\Modules\Inventory\Application\PickableStockReader;
use App\Modules\Inventory\Application\ReorderStockReader;
use App\Modules\Purchasing\Application\Contract\OpenPurchaseLinesSql;
use App\Modules\Purchasing\Application\OpenPurchaseSupplyReader;
use App\Modules\Purchasing\Application\PurchaseOrderLineRow;
use App\Modules\Sales\Application\Contract\OpenSalesLinesSql;
use App\Modules\Sales\Application\SalesOrderLineRow;
use App\Modules\Sales\Application\SalesOrderViews;
use App\Tests\Support\AiSourceRules;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor\NameResolver;
use PhpParser\NodeVisitor\ParentConnectingVisitor;
use PhpParser\ParserFactory;

/**
 * **`Modules\Ai` runs beside a login that can write everything, and these tests are what keeps it from it** (`ARCHITECTURE.md` C-3,
 * AI-1 to AI-3, AI-SQL-1 and AI-SQL-2). They replace a process of its own, so they hold only while they run.
 */
final class AiContainmentTest extends TestCase
{
    private const SRC = __DIR__.'/../../src';

    /** Words of SQL that come before a bracket without being functions, and the one alias that does. */
    private const NOT_FUNCTIONS = ['select', 'and', 'or', 'in', 'join', 'over', 'from', 'where', 'on', 'as', 'when', 'then', 'case', 'between', 'lateral', 'exists', 'p'];

    /** Every function a statement may call. None reads or changes a setting, a file, a lock or another session. */
    private const SQL_FUNCTIONS = ['cast', 'coalesce', 'count', 'greatest', 'lower', 'now', 'numeric', 'sum', 'unnest'];

    /** @return iterable<string, array{string}> */
    public static function files(): iterable
    {
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(self::SRC.'/Modules/Ai', \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);
            yield substr($file->getPathname(), \strlen(self::SRC) + 1) => [$file->getPathname()];
        }
    }

    #[Test]
    #[DataProvider('files')]
    public function aFileOfTheModuleUsesOnlyWhatIsListed(string $path): void
    {
        self::assertStringEndsWith('.php', $path);
        self::assertSame([], AiSourceRules::broken((string) file_get_contents($path)));
    }

    /**
     * Each way out that the review named. All must be refused, or the test above proves nothing.
     *
     * @return iterable<string, array{string, string}> what is planted, and a word of the complaint
     */
    public static function waysOut(): iterable
    {
        $tool = static fn (string $body, string $constructor = '', string $before = '', string $class = 'final class Probe'): string => "<?php\nnamespace App\\Modules\\Ai\\Application\\Tool;\n$before\n$class {\n public function __construct($constructor) {}\n $body\n}\n";

        yield 'the entity manager' => [$tool('', 'private EntityManagerInterface $em', 'use Doctrine\ORM\EntityManagerInterface;'), 'EntityManagerInterface'];
        yield 'an import nothing uses' => [$tool('', '', 'use App\Modules\Inventory\Application\Contract\AdjustStock;'), 'AdjustStock'];
        yield 'an import in a group' => [$tool('', '', 'use App\Modules\Inventory\Application\Contract\{AdjustStock, StockReturn};'), 'AdjustStock'];
        yield 'a setter' => [$tool('#[\Symfony\Contracts\Service\Attribute\Required] public function setStock(\App\Modules\Inventory\Application\Contract\AdjustStock $s): void {}'), 'AdjustStock'];
        yield 'another audit writer' => [$tool('', 'private \App\Modules\AuditLog\Infrastructure\DenialAuditWriter $audit'), 'DenialAuditWriter'];
        yield 'the connection in a tool' => [$tool('', 'private \Doctrine\DBAL\Connection $c'), 'Connection'];
        yield 'the tenancy in a tool' => [$tool('', 'private \App\Platform\Tenancy\TenantContext $t'), 'TenantContext'];
        yield 'an identity of its own' => [$tool('public function a(string $t): string { return (new \App\Platform\Security\Identity($t, "u", "l", []))->tenantId; }'), 'Identity'];
        yield 'another person' => [$tool('public function a(): void { $this->who->set($this->who->authenticated()); }', 'private \App\Platform\Security\RequestIdentity $who'), 'RequestIdentity'];
        yield 'another person through a variable' => [$tool('public function a(): void { $w = $this->who; $w->clear(); }', 'private \App\Platform\Security\RequestIdentity $who'), 'RequestIdentity'];
        yield 'a class from text' => [$tool('public function a(string $c): void { new $c(); }'), 'class by a value'];
        yield 'a static call from text' => [$tool('public function a(string $c): void { $c::make(); }'), 'class by a value'];
        yield 'a method from text' => [$tool('public function a(string $m): void { $this->$m(); }'), 'member by a value'];
        yield 'a function from text' => [$tool('public function a(string $f): void { $f(); }'), 'function by a value'];
        yield 'a class name in text' => [$tool('public function a(): string { return "App\\\\Modules\\\\Inventory\\\\Application\\\\StockAdjuster"; }'), 'in text'];
        yield 'a service name in text' => [$tool('public function a(): string { return "doctrine.dbal.app_connection"; }'), 'in text'];
        yield 'a connection by hand' => [$tool('public function a(): void { pg_con'.'nect(getenv("X")); }'), 'pg_con'.'nect'];
        yield 'a call by name' => [$tool('public function a(): void { call_user_func("x"); }'), 'call_user_func'];
        yield 'the driver itself' => [$tool('public function a(): \PDO { return \PDO::connect("x"); }'), 'PDO'];
        yield 'a callback in text' => [$tool('public function a(): array { return array_map("getenv", ["APP_DATABASE_URL"]); }'), 'array_map'];
        yield 'another callback in text' => [$tool('public function a(): array { return array_filter(["ls"], "system"); }'), 'array_filter'];
        yield 'a callback by its name' => [$tool('public function a(): array { return array_map(array: ["ls"], callback: "system"); }'), 'array_map'];
        yield 'an unpacked callback' => [$tool('public function a(array $x): array { return array_map(...$x); }'), 'array_map'];
        yield 'a callback in a variable' => [$tool('public function a(string $f): array { return array_map($f, ["x"]); }'), 'array_map'];
        yield 'a class in two pieces of text' => [$tool('public function a(): array { return array_map(["App"."\\Platform\\X", "make"], ["x"]); }'), 'array_map'];
        yield 'array_map itself as a value' => [$tool('public function a(): array { $f = array_map(...); return []; }'), 'array_map'];
        yield 'a forbidden function as a callback' => [$tool('public function a(): array { return array_map(getenv(...), ["x"]); }'), 'getenv'];
        yield 'the pipe operator' => [$tool('public function a(): mixed { return "APP_DATABASE_URL" |> "getenv"; }'), 'pipe'];
        yield 'reflection' => [$tool('public function a(): void { new \ReflectionProperty($this, "x"); }'), 'Reflection'];
        yield 'code in text' => [$tool('public function a(string $x): void { eval($x); }'), 'Eval'];
        yield 'another file' => [$tool('public function a(string $x): void { include $x; }'), 'Include'];
        yield 'a command' => [$tool('public function a(): void { `ls`; }'), 'ShellExec'];
        yield 'the environment' => [$tool('public function a(): string { return $_ENV["X"]; }'), '_ENV'];
        yield 'a function from the container' => [$tool('', '#[\Symfony\Component\DependencyInjection\Attribute\AutowireServiceClosure("x")] private \Closure $c'), 'AutowireServiceClosure'];
        yield 'a function' => [$tool('', 'private \Closure $c'), 'Closure'];
        yield 'anything at all' => [$tool('', 'private mixed $c'), 'can hold anything'];
        yield 'a parameter without a type' => [$tool('', 'private $c'), 'no type'];
        yield 'the container' => [$tool('', 'private \Psr\Container\ContainerInterface $c'), 'ContainerInterface'];
        yield 'an inherited controller' => [$tool('', '', '', 'final class Probe extends \Symfony\Bundle\FrameworkBundle\Controller\AbstractController'), 'extends'];
        yield 'a trait' => [$tool('use \App\Platform\Something;'), 'trait'];
        yield 'an event listener' => [$tool('', '', '#[\Symfony\Component\EventDispatcher\Attribute\AsEventListener]'), 'AsEventListener'];
        yield 'an entity' => [$tool('', '', '#[\Doctrine\ORM\Mapping\Entity(repositoryClass: "x")]'), 'Entity'];
        yield 'a reader of another module' => [$tool('', 'private \App\Modules\Inventory\Application\Contract\ReorderStock $s'), 'ReorderStock'];

        $data = 'private \App\Modules\Ai\Application\AiReadConnection $data';
        yield 'private read by call()' => [$tool('public function a(): array { return (fn () => $this->ai->fetchAllAssociative("SELECT 1"))->call($this->data); }', $data), '->call()'];
        yield 'private read by bindTo()' => [$tool('public function a(): array { return (fn () => $this->ai->fetchAllAssociative("SELECT 1"))->bindTo($this->data, $this->data)(); }', $data), '->bindTo()'];
        yield 'private read by a cast' => [$tool('public function a(): void { foreach ((array) $this->data as $o) { $o->executeStatement("x"); } }', $data), 'into an array'];
        yield 'another workspace by a cast' => [$tool('public function a(string $t): void { [$c, $x] = array_values((array) $this->data); $x->establishOn($c, $t); }', $data), 'into an array'];
        yield 'private written out' => [$tool('public function a(): string { return serialize($this->data); }', $data), 'serializes'];
        yield 'a reference' => [$tool('public function a(): void { $x = &$this->data; }', $data), 'reference'];
        yield 'another person through ?->' => [$tool('public function a(): void { $this->who?->clear(); }', 'private ?\App\Platform\Security\RequestIdentity $who'), 'RequestIdentity'];
        yield 'another person in a union' => [$tool('', 'private \App\Platform\Security\RequestIdentity|string $who'), 'RequestIdentity'];
        yield 'clear() through ?->' => [$tool('public function a(?self $x): void { $x?->clear(); }'), 'clear'];

        $connection = (string) file_get_contents(self::SRC.'/Modules/Ai/Application/AiReadConnection.php');
        $end = strrpos($connection, '}');
        \assert(\is_int($end));
        $with = static fn (string $method): string => substr($connection, 0, $end).$method."\n}\n";
        yield 'the connection handed out' => [$with('public function connection(): Connection { return $this->ai; }'), 'hands out'];
        yield 'the connection lent' => [$with('public function lend(\Closure $work): void { $work($this->ai); }'), 'Closure'];
        yield 'run() instead of establishOn()' => [$with('private function b(): void { $this->tenants->run("x", static fn () => null); }'), 'TenantContext'];
        yield 'run() by another spelling' => [$with('private function b(): array { return [$this->tenants, "run"]; }'), 'TenantContext'];
        yield 'run() as a value' => [$with('private function b(): void { $this->tenants->run(...); }'), 'TenantContext'];
        $nullable = static fn (string $type, string $method): string => str_replace('private '.$type.' $', 'private ?'.$type.' $', $with($method));
        yield 'run() through ?->' => [$nullable('TenantContext', 'private function b(): void { $this->tenants?->run("x", static fn ($em) => null); }'), 'TenantContext'];
        yield 'the driver through ?->' => [$nullable('Connection', 'private function b(): void { $this->ai?->getNativeConnection(); }'), 'Connection'];
        yield 'its own properties, one by one' => [$with('private function b(): void { foreach ($this as $o) { $o->executeStatement("x"); } }'), '$this as a value'];
        yield 'its own properties by name' => [$with('private function b(): array { return array_column([$this], "ai"); }'), '$this as a value'];
        yield 'the driver underneath' => [$with('private function b(): void { $this->ai->getNativeConnection(); }'), 'Connection'];

        // The network, the question log and the web framework: each in its one place, and used for its one purpose.
        yield 'the network in a tool' => [$tool('', 'private \Symfony\Contracts\HttpClient\HttpClientInterface $http'), 'HttpClientInterface'];
        yield 'another network client' => [$tool('public function a(): void { \Symfony\Component\HttpClient\HttpClient::create(); }'), 'HttpClient'];
        yield 'the question log in a tool' => [$tool('', 'private \App\Modules\AuditLog\Application\Contract\AiQuestionLog $log'), 'AiQuestionLog'];
        yield 'the log file in a tool' => [$tool('', 'private \Psr\Log\LoggerInterface $logger'), 'LoggerInterface'];
        yield 'anything through process() in a tool' => [$tool('public function process(mixed $data): void {}'), 'can hold anything'];
        yield 'text to the caller' => [$tool('public function a(): void { echo "x"; }'), 'writes output'];
        yield 'text to the caller by print' => [$tool('public function a(): void { print "x"; }'), 'writes output'];
        $in = static function (string $file): \Closure {
            $source = (string) file_get_contents(self::SRC.'/Modules/Ai/'.$file);
            $end = strrpos($source, '}');
            \assert(\is_int($end));

            return static fn (string $method): string => substr($source, 0, $end).$method."\n}\n";
        };
        $adapter = $in('Infrastructure/CloudflareModelClient.php');
        yield 'the network handed out' => [$adapter('public function http(): HttpClientInterface { return $this->http; }'), 'HttpClientInterface'];
        yield 'a client with other settings' => [$adapter('private function b(): void { $this->http->withOptions([]); }'), 'HttpClientInterface'];
        yield 'the connection in the adapter' => [$adapter('private function b(\Doctrine\DBAL\Connection $c): void {}'), 'Connection'];
        yield 'the read connection\'s tenancy in the adapter' => [$adapter('private function b(\App\Platform\Tenancy\TenantContext $t): void {}'), 'TenantContext'];
        $ask = $in('Application/Ask.php');
        yield 'the network beside the question log' => [$ask('private function b(\Symfony\Contracts\HttpClient\HttpClientInterface $http): void {}'), 'HttpClientInterface'];
        yield 'a log level that is dropped' => [$ask('private function b(): void { $this->logger->warning("x"); }'), 'LoggerInterface'];
        yield 'an exception\'s words' => [$ask('private function b(\Throwable $e): void { $this->logger->error($e->getMessage()); }'), '->getMessage()'];
        yield 'the exception before it' => [$tool('public function a(\Throwable $e): void { $e->getPrevious(); }'), '->getPrevious()'];
        yield 'an exception\'s trace' => [$tool('public function a(\Throwable $e): string { return $e?->getTraceAsString(); }'), '->getTraceAsString()'];
        yield 'a second class in the file with the connection' => [(string) file_get_contents(self::SRC.'/Modules/Ai/Application/AiReadConnection.php')."\nfinal readonly class Second { public function __construct(private Connection \$ai) {} }\n", 'second class'];
        $processor = $in('ApiResource/State/AskAssistantProcessor.php');
        yield 'the caller\'s token' => [$processor('private function b(Request $request): ?string { return $request->headers->get("Authorization"); }'), 'reads the request: headers'];
        yield 'the caller\'s other parameters' => [$processor('private function b(Request $request): array { return $request->query->all(); }'), 'reads the request: query'];
        yield 'the caller\'s body' => [$processor('private function b(Request $request): string { return $request->getContent(); }'), '->getContent()'];
        yield 'anything at all beside process()' => [$processor('public function other(mixed $data): void {}'), 'can hold anything'];
        $resource = static fn (string $setting): string => "<?php\nnamespace App\\Modules\\Ai\\ApiResource;\n#[\\ApiPlatform\\Metadata\\ApiResource(operations: [new \\ApiPlatform\\Metadata\\Post($setting)])]\nfinal class AssistantResource {}\n";
        yield 'a processor from elsewhere' => [$resource('processor: \App\Modules\Inventory\ApiResource\State\CreateItemProcessor::class'), 'processor that isn\'t'];
        yield 'a processor by its service name' => [$resource('processor: "some_service"'), 'processor that isn\'t'];
        yield 'an expression' => [$resource('security: "is_granted(1)"'), 'sets security'];
        yield 'a controller' => [$resource('controller: "x"'), 'sets controller'];
        yield 'a setting without its name' => [$resource('"/ai/other"'), 'without a name'];
    }

    #[Test]
    #[DataProvider('waysOut')]
    public function everyWayOutIsRefused(string $source, string $complaint): void
    {
        self::assertStringContainsStringIgnoringCase($complaint, implode("\n", AiSourceRules::broken($source)));
    }

    #[Test]
    public function theScanReadsTheWholeModule(): void
    {
        self::assertGreaterThan(15, \count(iterator_to_array(self::files())));
        self::assertSame([], AiSourceRules::broken("<?php\nnamespace App\\Modules\\Ai\\Application\\Tool;\nfinal class Probe { public function a(string \$x): string { return trim(\$x); } }\n"), 'Control: harmless code is refused.');
    }

    /**
     * The other modules' classes that Ask may name hold only constants and calculation: no constructor, nothing to instantiate, and
     * no class that does more. `PickableStock` is an interface with a reader behind it; only a constant of it is read.
     */
    #[Test]
    public function theContractsAskMayNameDoNothing(): void
    {
        $pure = [...AiSourceRules::PURE_CONTRACTS, PickableStockSql::class];
        foreach ($pure as $class) {
            $reflection = new \ReflectionClass($class);
            self::assertTrue($reflection->isFinal() && !$reflection->isInterface() && null === $reflection->getConstructor() && [] === $reflection->getProperties(), $class);
            foreach ($reflection->getMethods() as $method) {
                self::assertTrue($method->isStatic(), $class.'::'.$method->getName());
                foreach ([$method->getReturnType(), ...array_map(static fn (\ReflectionParameter $parameter): ?\ReflectionType => $parameter->getType(), $method->getParameters())] as $type) {
                    self::assertTrue($type instanceof \ReflectionNamedType && $type->isBuiltin(), $class.'::'.$method->getName());
                }
            }
            $source = (string) file_get_contents((string) $reflection->getFileName());
            $nodes = (new NodeTraverser(new NameResolver(), new ParentConnectingVisitor()))->traverse((new ParserFactory())->createForNewestSupportedVersion()->parse($source) ?? []);
            foreach (AiSourceRules::classesNamed($nodes) as $named) {
                self::assertContains($named, [...$pure, PickableStock::class], $class.' names '.$named.'.');
            }
            self::assertSame(substr_count($source, 'PickableStock::'), substr_count($source, 'PickableStock::NEVER_PICKABLE_KIND'), $class);
        }
    }

    /**
     * The API's readers use the same text, so a rule changed for one is changed for both.
     *
     * *Mutation:* add `draft` to the sales statuses → red.
     */
    #[Test]
    public function askAndTheScreensShareTheirSql(): void
    {
        self::assertSame(ReorderStockReader::MANAGED_ITEMS, AskStatement::ManagedItems->value);
        self::assertSame(OpenPurchaseSupplyReader::ON_ORDER, AskStatement::OnOrder->value);
        self::assertStringContainsString(PickableStockReader::PICKABLE_FROM.' WHERE '.PickableStockReader::PICKABLE_WHERE, ManagedItemsSql::STATEMENT);
        foreach ([AskStatement::PurchaseLines, AskStatement::PurchaseLinesWithSupplier] as $statement) {
            self::assertStringContainsString(OpenPurchaseLinesSql::FROM, $statement->value);
            self::assertStringContainsString(OpenPurchaseLinesSql::WHERE, $statement->value);
            self::assertStringContainsString(PurchaseOrderLineRow::OUTSTANDING.' > 0', $statement->value);
        }
        self::assertSame('sol.quantity - sol.quantity_fulfilled', OpenSalesLinesSql::REMAINING);
        self::assertStringContainsString(' ELSE '.OpenSalesLinesSql::REMAINING."\n", SalesOrderLineRow::QUANTITY_OUTSTANDING);
        foreach ([AskStatement::SalesLines, AskStatement::SalesLinesWithCustomer] as $statement) {
            self::assertStringContainsString(OpenSalesLinesSql::FROM, $statement->value);
            self::assertStringContainsString(OpenSalesLinesSql::WHERE, $statement->value);
            self::assertStringContainsString('('.OpenSalesLinesSql::REMAINING.')::text AS outstanding', $statement->value);
        }
        preg_match('/so\.status IN \(([^)]+)\)/', OpenSalesLinesSql::WHERE, $statuses);
        self::assertSame("'".implode("', '", SalesOrderViews::SEGMENTS['open'])."'", $statuses[1] ?? null);
    }

    /**
     * AI-SQL-2. A statement is one SELECT that calls only listed functions. Quotes, comments and escapes are refused outright, so a
     * forbidden word can't be hidden in one.
     *
     * *Mutations:* `WITH x AS (INSERT …)`; `set_config` in a sub-select → red.
     */
    #[Test]
    public function everyStatementIsOnePlainSelect(): void
    {
        foreach (AskStatement::cases() as $statement) {
            self::assertSame([], self::wrongWith($statement->value), $statement->name);
        }
    }

    #[Test]
    public function aStatementThatDoesMoreIsRefused(): void
    {
        foreach ([
            'WITH x AS (INSERT INTO supplier (id) VALUES (NULL) RETURNING id) SELECT id FROM x',
            "SELECT (SELECT set_config('app.tenant_id', CAST(:t AS text), true)) AS x",
            "SELECT set_config/**/('app.tenant_id', 'x', true)",
            "SELECT \"set_config\"('app.tenant_id', 'x', true)",
            "SELECT U&'x' AS x",
            'SELECT 1 AS x; DELETE FROM supplier',
            'SELECT 1 AS x -- more',
            'SELECT $$x$$ AS x',
            'SELECT pg_advisory_lock(1) AS x',
            'SELECT lo_import(1) AS x',
            'SELECT pg_sleep(9) AS x',
            'SELECT id FROM supplier FOR UPDATE',
            'SELECT id INTO x FROM supplier',
            'SET app.tenant_id = 1',
            'DO 1', 'COPY supplier TO STDOUT', 'EXECUTE x',
            'SELECT id FROM supplier WHERE name = :name',
        ] as $statement) {
            self::assertNotSame([], self::wrongWith($statement), $statement);
        }
    }

    /**
     * Nothing outside the module names it (A-4): not a class, not the console, not configuration other than its one entry.
     *
     * *Mutation:* import `AskAnswerer` in Analytics → red.
     */
    #[Test]
    public function nothingElseNamesTheModule(): void
    {
        $naming = [];
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(self::SRC, \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);
            $path = substr($file->getPathname(), \strlen(self::SRC) + 1);
            if ('php' !== $file->getExtension() || str_starts_with($path, 'Modules/Ai/')) {
                continue;
            }
            $source = (string) file_get_contents($file->getPathname());
            if (!str_contains($source, 'Modules\\Ai') && !str_contains($source, 'Modules\\\\Ai')) {
                continue;
            }
            foreach (\PhpToken::tokenize($source) as $token) {
                if (!$token->is([\T_COMMENT, \T_DOC_COMMENT]) && 1 === preg_match('/Modules\\\\+Ai\\\\/', $token->text)) {
                    $naming[] = $path;
                }
            }
        }
        self::assertSame([], $naming);
    }

    /** @return list<string> */
    private static function wrongWith(string $statement): array
    {
        $wrong = [];
        if (1 !== preg_match('/^(SELECT|WITH)\s/', $statement)) {
            $wrong[] = 'It isn\'t a SELECT.';
        }
        foreach (['"', '--', '/*', '\\', '$$', ';'] as $hiding) {
            if (str_contains($statement, $hiding)) {
                $wrong[] = 'It contains '.$hiding.'.';
            }
        }
        if (1 === preg_match('/\b(U&|insert|update|delete|merge|truncate|set|reset|do|execute|copy|call|listen|notify|lock|into|create|alter|drop|grant|revoke|prepare|discard|share|returning)(?!\w)/i', $statement, $word)) {
            $wrong[] = 'It says '.$word[1].'.';
        }
        preg_match_all('/([A-Za-z_][\w.]*)\s*\(/', $statement, $called);
        foreach (array_diff(array_map(strtolower(...), $called[1]), self::NOT_FUNCTIONS, self::SQL_FUNCTIONS) as $function) {
            $wrong[] = 'It calls '.$function.'.';
        }
        $parameters = preg_match_all('/(?<!:):[a-z_]+/', $statement);
        if ($parameters !== preg_match_all('/CAST\(:[a-z_]+ AS [a-z]+(\[\])?\)/', $statement)) {
            $wrong[] = 'It has a parameter without a type.';
        }

        return $wrong;
    }
}
