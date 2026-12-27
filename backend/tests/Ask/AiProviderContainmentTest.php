<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\ModelClient;
use App\Modules\Ai\Infrastructure\CloudflareModelClient;
use App\Tests\Support\FakeModelClient;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\DependencyInjection\Argument\ArgumentInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Definition;
use Symfony\Component\DependencyInjection\Reference;

/** **No test can reach the provider, and in production one class makes the API's only calls to an outside service.** */
final class AiProviderContainmentTest extends KernelTestCase
{
    /** What an installation with Ask switched on has in its environment. None of it is real. */
    private const SWITCHED_ON = ['AI_PROVIDER' => 'cloudflare', 'AI_PROVIDER_ACCOUNT' => 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', 'AI_PROVIDER_TOKEN' => 'made-up-made-up-made-up', 'AI_WORKSPACES' => 'elsewhere'];

    /**
     * Whatever this machine's `.env` says.
     *
     * *Mutation:* set the four as defaults of environment variables, not as parameters → red.
     */
    #[Test]
    #[RunInSeparateProcess]
    public function theTestsUseTheFakeEvenWithAKeyInTheEnvironment(): void
    {
        foreach (self::SWITCHED_ON as $name => $value) {
            $_ENV[$name] = $_SERVER[$name] = $value;
        }
        $container = self::getContainer();

        self::assertInstanceOf(FakeModelClient::class, $container->get(ModelClient::class));
        $real = $container->get('test.ask.cloudflare');
        self::assertInstanceOf(CloudflareModelClient::class, $real);
        self::assertFalse($real->isReady());
        self::assertSame(['none', '', '', 'tenant-a,tenant-b'], array_map($container->getParameter(...), ['app.ai.provider', 'app.ai.account', 'app.ai.token', 'app.ai.workspaces']));
        self::assertFalse($container->has('http_client'));
        self::assertFalse($container->has('profiler'));
    }

    /**
     * And Ask is off, with no key and no workspace, until somebody sets those.
     *
     * *Mutations:* switch the framework's HTTP client on; make `cloudflare` the default → red.
     */
    #[Test]
    #[RunInSeparateProcess]
    public function inProductionOnlyTheAdapterHoldsAnHttpClient(): void
    {
        $kernel = self::createKernel(['environment' => 'prod', 'debug' => false]);
        $builder = \Closure::bind(function (): ContainerBuilder {
            $this->initializeBundles();

            return $this->buildContainer();
        }, $kernel, $kernel::class)();
        // Read in bulk: asked for one by one, the bag answers with a placeholder.
        $defaults = $builder->getParameterBag()->all();
        self::assertSame(['none', '', '', ''], array_map(static fn (string $name): mixed => $defaults['env('.$name.')'] ?? null, array_keys(self::SWITCHED_ON)));
        $builder->compile();

        // Compiling puts a service with one user inside that user, so whatever a service is given is looked into.
        $holders = $clients = [];
        foreach ($builder->getDefinitions() as $id => $definition) {
            if (self::isAClient((string) $definition->getClass())) {
                $clients[] = $id;
            } else {
                $holders = [...$holders, ...self::holdersIn($definition, $builder)];
            }
        }
        self::assertSame([CloudflareModelClient::class], array_values(array_unique($holders)));
        self::assertSame([], array_diff($clients, ['app.ask.http_client']));
        self::assertFalse($builder->has('http_client'));
    }

    /**
     * What the container can't show: a client made on the spot, or PHP's own ways of calling a web address.
     *
     * *Mutation:* `HttpClient::create()` in another module → red.
     */
    #[Test]
    public function noOtherSourceFileCallsAnAddress(): void
    {
        $callers = [];
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(\dirname(__DIR__, 2).'/src', \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);
            if ('php' === $file->getExtension() && self::callsAnAddress((string) file_get_contents($file->getPathname()))) {
                $callers[] = $file->getFilename();
            }
        }
        self::assertSame(['CloudflareModelClient.php'], $callers);

        foreach (['use Symfony\Component\HttpClient\HttpClient;', 'curl_init();', 'file_get_contents("https://x.test/");', '$a = "http://x.test/$b";', 'new \SoapClient(null);', 'fsockopen("x", 1);'] as $way) {
            self::assertTrue(self::callsAnAddress('<?php '.$way), $way);
        }
        self::assertFalse(self::callsAnAddress('<?php // curl_init() and https://x.test/'), 'Control: a comment calls nothing.');
    }

    private static function callsAnAddress(string $source): bool
    {
        $code = '';
        foreach (\PhpToken::tokenize($source) as $token) {
            $code .= $token->is([\T_COMMENT, \T_DOC_COMMENT]) ? ' ' : $token->text;
        }

        return 1 === preg_match('~HttpClient|SoapClient|https?://|\b(?:curl|ftp|ssh2|socket)_\w+\s*\(|\b(?:p?fsockopen|stream_socket_client|get_headers)\s*\(~i', $code);
    }

    /**
     * The classes that are given a client: in a constructor, a method call, a property, a factory or a list inside one of those.
     *
     * @return list<string>
     */
    private static function holdersIn(Definition $definition, ContainerBuilder $builder): array
    {
        $holders = [];
        $given = [$definition->getArguments(), $definition->getMethodCalls(), $definition->getProperties(), $definition->getFactory(), $definition->getConfigurator()];
        while ([] !== $given) {
            $one = array_pop($given);
            if ($one instanceof ArgumentInterface) {
                $one = $one->getValues();
            }
            if (\is_array($one)) {
                $given = [...$given, ...array_values($one)];
                continue;
            }
            $held = $one instanceof Reference && $builder->has((string) $one) ? $builder->findDefinition((string) $one) : $one;
            if ($held instanceof Definition && self::isAClient((string) $held->getClass())) {
                $holders[] = (string) $definition->getClass();
            } elseif ($one instanceof Definition) {
                $holders = [...$holders, ...self::holdersIn($one, $builder)];
            }
        }

        return $holders;
    }

    private static function isAClient(string $class): bool
    {
        return str_contains($class, 'HttpClient') && !str_starts_with($class, 'App\\');
    }
}
