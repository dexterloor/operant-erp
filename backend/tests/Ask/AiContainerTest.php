<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AiReadConnection;
use App\Modules\Ai\Application\AskAnswerer;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Platform\Security\RequestIdentity;
use App\Platform\Tenancy\DatabaseRoles;
use App\Platform\Tenancy\TenantContext;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\Yaml\Yaml;

/**
 * **What the services of `Modules\Ai` really hold**, read from the running container: the source scan (`AiContainmentTest`) can't see
 * what configuration injects. And the other way round: nothing else needs them.
 *
 * The walk starts at the answerer and the interpreter. **Whatever uses them first must be added as a start**: the operation of the
 * next commit, with its processor.
 */
final class AiContainerTest extends KernelTestCase
{
    private const MODULE = 'App\\Modules\\Ai\\';

    /** What a service of the module may hold besides the module's own objects. The first two only in {@see AiReadConnection}. */
    private const MAY_HOLD = [Connection::class, TenantContext::class, RequestIdentity::class];

    /**
     * *Mutations:* bind the connection to `app`; a `calls:` entry or a second service of the module in `services.yaml`; a `\Closure` from
     * the container → red.
     */
    #[Test]
    public function aServiceHoldsNothingThatReachesTheApplicationsLogin(): void
    {
        $container = self::getContainer();
        $found = [];
        $this->walk($container->get('test.ask.answerer'), 'answerer', $found);
        $this->walk($container->get('test.ask.interpreter'), 'interpreter', $found);

        foreach ([AskAnswerer::class, AskInterpreter::class, AiReadConnection::class, ItemsToReorder::class, PurchasesOnTheWay::class] as $class) {
            self::assertArrayHasKey($class, $found, 'The walk never reached '.$class.', so it proves nothing about it.');
        }
        $connection = $found[Connection::class] ?? null;
        self::assertInstanceOf(Connection::class, $connection);
        self::assertSame($container->get('test.doctrine.dbal.ai_connection'), $connection);
        self::assertSame(DatabaseRoles::AI, $connection->fetchOne('SELECT current_user'));
    }

    #[Test]
    public function configurationWiresOnlyTheConnection(): void
    {
        $directory = \dirname(__DIR__, 2).'/config';
        $services = Yaml::parseFile($directory.'/services.yaml', Yaml::PARSE_CUSTOM_TAGS);

        $entries = array_filter($services['services'], static fn (string $id): bool => str_starts_with($id, self::MODULE), \ARRAY_FILTER_USE_KEY);
        self::assertSame([AiReadConnection::class => ['arguments' => ['$ai' => '@doctrine.dbal.ai_connection']]], $entries);
        self::assertSame(1, substr_count(serialize($services['services']), 'doctrine.dbal.ai_connection'), 'Something else is bound to the login Ask reads on.');
        self::assertSame(1, substr_count(serialize($services['services']), 'Modules\\Ai'), 'Another service names the module.');

        // The other blocks, `when@prod` above all: the running container here is the test one, so it can't show them.
        foreach ($services as $block => $content) {
            if ('services' === $block) {
                continue;
            }
            $allowed = 'when@test' === $block ? ['test.ask.answerer', 'test.ask.interpreter', 'test.doctrine.dbal.ai_connection'] : [];
            $wired = \is_array($content) && \is_array($content['services'] ?? null) ? $content['services'] : [];
            $rest = $content;
            unset($rest['services']);
            foreach ([...$wired, '(the rest of the block)' => $rest] as $id => $entry) {
                $text = $id.' '.serialize($entry);
                if (str_contains($text, 'Modules\\Ai') || str_contains($text, 'dbal.ai_connection')) {
                    self::assertContains($id, $allowed, $block.' wires Ask, or the login it reads on.');
                    self::assertSame(['alias', 'public'], array_keys($entry), $id);
                }
            }
        }

        $naming = $reading = $binding = [];
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($directory, \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);
            $text = (string) file_get_contents($file->getPathname());
            $path = substr($file->getPathname(), \strlen($directory) + 1);
            if (1 === preg_match('/Modules[\\\\\/]+Ai\b/', $text)) {
                $naming[] = $path;
            }
            if (str_contains($text, 'dbal.ai_connection')) {
                $binding[] = $path;
            }
            if (str_contains($text, 'AI_DATABASE_URL')) {
                $reading[] = $path;
            }
        }
        self::assertSame(['services.yaml'], $naming, 'The module is named in other configuration, such as a Doctrine mapping.');
        self::assertSame(['services.yaml'], $binding);
        self::assertSame(['packages/doctrine.yaml'], $reading);
    }

    /** No service of the module listens to anything: a tag would hand it an event, and with it more than it may hold. */
    #[Test]
    #[RunInSeparateProcess]
    public function noServiceOfTheModuleIsTagged(): void
    {
        $builder = $this->freshContainer();
        $builder->compile();
        $checked = 0;
        foreach ($builder->getDefinitions() as $id => $definition) {
            if (str_starts_with((string) $definition->getClass(), self::MODULE)) {
                ++$checked;
                self::assertSame([], array_diff(array_keys($definition->getTags()), ['container.excluded', 'container.no_preload', 'container.preload']), $id);
                self::assertSame([], $definition->getMethodCalls(), $id);
                self::assertNull($definition->getFactory(), $id);
            }
        }
        self::assertGreaterThan(0, $checked);
    }

    /**
     * Take the module away and the container still compiles: nothing in the application needs it.
     *
     * *Mutation:* inject `AskAnswerer` into `ReorderSuggester` → red.
     */
    #[Test]
    #[RunInSeparateProcess]
    public function theApplicationWorksWithoutTheModule(): void
    {
        $builder = $this->freshContainer();
        $removed = 0;
        foreach (array_keys($builder->getDefinitions()) as $id) {
            if (str_starts_with($id, self::MODULE)) {
                $builder->removeDefinition($id);
                ++$removed;
            }
        }
        foreach ($builder->getAliases() as $id => $alias) {
            if (str_starts_with((string) $alias, self::MODULE)) {
                $builder->removeAlias($id);
            }
        }
        self::assertGreaterThan(5, $removed);

        $builder->compile();

        self::assertTrue($builder->has('http_kernel'));
        foreach ($builder->getDefinitions() as $id => $definition) {
            self::assertStringStartsNotWith(self::MODULE, (string) $definition->getClass(), $id);
        }
    }

    /**
     * The container as configuration describes it, not yet compiled. The kernel's own cached one is left alone. Compiling one
     * takes much memory that isn't all given back, so each test that does it runs in a process of its own.
     */
    private function freshContainer(): ContainerBuilder
    {
        $kernel = self::bootKernel();

        return \Closure::bind(fn (): ContainerBuilder => $this->buildContainer(), $kernel, $kernel::class)();
    }

    /** @param array<class-string, object> $found */
    private function walk(mixed $value, string $path, array &$found): void
    {
        if (\is_array($value)) {
            foreach ($value as $key => $item) {
                $this->walk($item, $path.'['.$key.']', $found);
            }

            return;
        }
        if (!\is_object($value) || $value instanceof \UnitEnum) {
            return;
        }
        if (!str_starts_with($value::class, self::MODULE)) {
            $allowed = array_values(array_filter(self::MAY_HOLD, static fn (string $class): bool => $value instanceof $class));
            self::assertNotSame([], $allowed, $path.' holds '.$value::class.'.');
            if (RequestIdentity::class !== $allowed[0]) {
                self::assertStringEndsWith('AiReadConnection', explode('::', $path)[\count(explode('::', $path)) - 2] ?? '', $path.' holds '.$value::class.'.');
            }
            $found[$allowed[0]] = $value;

            return;
        }
        $found[$value::class] = $value;
        for ($class = new \ReflectionClass($value); false !== $class; $class = $class->getParentClass()) {
            foreach ($class->getProperties() as $property) {
                if (!$property->isStatic() && $property->isInitialized($value)) {
                    $this->walk($property->getValue($value), $path.' '.$value::class.'::'.$property->getName(), $found);
                }
            }
        }
    }
}
