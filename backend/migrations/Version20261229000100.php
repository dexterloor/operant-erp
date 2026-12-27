<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **Takes who may do what away from the login Ask reads on.** `erp_ai` could read `role`, `role_permission`, `user_role` and
 * `permission` since the first migrations gave it SELECT on almost everything. No lookup reads them and none may
 * (`SECURITY_MODEL.md` PC-8), so the login doesn't need them. `user_role` also says which person has which role (M-15).
 *
 * Only `erp_ai` loses anything: `erp_app` still reads all four, to load each person's permissions and to define roles. Taking away
 * SELECT on a table takes away SELECT on its columns too. `down()` gives back exactly what `up()` takes.
 */
final class Version20261229000100 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'erp_ai may no longer read role, role_permission, user_role and permission.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('REVOKE SELECT ON role, role_permission, user_role, permission FROM erp_ai');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('GRANT SELECT ON role, role_permission, user_role, permission TO erp_ai');
    }
}
