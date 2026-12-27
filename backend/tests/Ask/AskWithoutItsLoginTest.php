<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Tests\Support\FakeModelClient;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\Attributes\Test;

/**
 * **An installation that never set `AI_DATABASE_URL`, or left it blank**, and most do: the application's own container, started that way. The connection
 * is built before anything asks whether Ask is on, so an address it can't be built from would break the topics read on every page.
 */
final class AskWithoutItsLoginTest extends AskToolTestCase
{
    private string $log;

    protected function setUp(): void
    {
        // The server's own log, which would otherwise go to this process's error output and count as a failure.
        $this->log = (string) tempnam(sys_get_temp_dir(), 'ask');
        ini_set('error_log', $this->log);
        // Before the first kernel. The test has a process of its own, so no other test misses it.
        unset($_ENV['AI_DATABASE_URL'], $_SERVER['AI_DATABASE_URL']);
        putenv('AI_DATABASE_URL');
        if ('aBlankLoginIsTheSameAsNone' === $this->name()) {
            $_ENV['AI_DATABASE_URL'] = $_SERVER['AI_DATABASE_URL'] = '';
            putenv('AI_DATABASE_URL=');
        }
        parent::setUp();
        $this->owner()->executeStatement('TRUNCATE ai_budget_day');
    }

    protected function tearDown(): void
    {
        unlink($this->log);
        parent::tearDown();
    }

    /** *Mutations:* make the default an empty address, or leave its version out → 500 → red. */
    #[Test]
    #[RunInSeparateProcess]
    public function askIsUnavailableAndNotBroken(): void
    {
        $this->assertUnavailableAndNotBroken();
    }

    /** *Mutation:* use the default only when the setting is missing → 500 → red. */
    #[Test]
    #[RunInSeparateProcess]
    public function aBlankLoginIsTheSameAsNone(): void
    {
        self::assertSame('', $_ENV['AI_DATABASE_URL'] ?? null);
        $this->assertUnavailableAndNotBroken();
    }

    private function assertUnavailableAndNotBroken(): void
    {
        $this->actAs(self::TENANT_A, ['ai_assistant.use', 'purchase_order.view']);
        $model = self::getContainer()->get(FakeModelClient::class);
        \assert($model instanceof FakeModelClient);

        // Switched off, as it is unless somebody switches it on.
        $this->send('GET', '/ai/topics');
        self::assertSame([200, ['topics' => []]], [$this->httpStatus(), $this->json()]);
        $this->askedWithoutAnAnswer();
        self::assertSame([], $model->asked);
        self::assertSame('', (string) file_get_contents($this->log), 'Being switched off is not a fault.');

        // Switched on, with the login forgotten.
        $model->willCall(self::call('purchases_on_the_way', []));
        $this->send('GET', '/ai/topics');
        self::assertSame(200, $this->httpStatus());
        $this->askedWithoutAnAnswer();
        self::assertSame([['status' => 'failed', 'cost_microusd' => FakeModelClient::COST]], $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT status, cost_microusd FROM ai_question'));

        $log = (string) file_get_contents($this->log);
        self::assertSame(1, substr_count($log, 'Ask: a lookup failed (exception Doctrine\\DBAL\\Exception'), $log);
        self::assertStringNotContainsString('A request was answered', $log);
        self::assertStringNotContainsString('on the way', $log);

        $connection = self::getContainer()->get('doctrine.dbal.ai_connection');
        \assert($connection instanceof Connection);
        self::assertSame(['127.0.0.1', 1, 'erp_ai'], [$connection->getParams()['host'] ?? null, $connection->getParams()['port'] ?? null, $connection->getParams()['user'] ?? null], 'Control: the login was there after all.');
    }

    private function askedWithoutAnAnswer(): void
    {
        $this->send('POST', '/ai/ask', ['question' => 'What is on the way?']);
        self::assertSame([503, 'urn:erp:problem:ai-unavailable'], [$this->httpStatus(), $this->json()['type'] ?? null]);
    }
}
