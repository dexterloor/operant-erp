<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **Admits `ai.question.asked` to the audit event catalogue and to the events that may carry an address**, minted with its
 * writer (`AiQuestionAuditWriter`). Two closed CHECKs re-issued, in `Version20261027000200`'s shape:
 *  - `audit_log_event_type_values`: the live seventy-four members, read off `pg_constraint`, plus the new one: seventy-five.
 *    **It supersedes `Version20261227000100`'s event list.**
 *  - `audit_log_ip_address_scope`: the live 26 members plus the new one: 27. **It supersedes `Version20261027000200`'s address list.**
 *
 * No grant: `erp_app` already holds `INSERT` on `audit_log`. The lists are written out, never generated from `AuditEvent`.
 * `down()` re-issues the previous lists and **fails once a row of the new kind exists**: the audit log is never rewritten.
 * That failure leaves the narrower list in force, so every new `ai.question.asked` row is refused; run `up()` again.
 * (`doctrine:migrations:execute --up` puts both lists back and then ends in an error, because the version still counts as applied.)
 */
final class Version20261228000200 extends AbstractMigration
{
    private const EVENTS = 'audit_log_event_type_values';

    private const ADDRESSES = 'audit_log_ip_address_scope';

    /** See `Version20260919000400`: without this the `NOT VALID` / `VALIDATE` split buys nothing. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function getDescription(): string
    {
        return 'Admit ai.question.asked to the event catalogue (74 to 75) and the address scope (26 to 27).';
    }

    public function up(Schema $schema): void
    {
        $this->reissue(self::EVENTS, <<<'SQL'
            ALTER TABLE audit_log ADD CONSTRAINT audit_log_event_type_values CHECK (event_type IN (
                'auth.login.success',
                'auth.login.failure',
                'auth.login.tenant_inactive',
                'auth.password.changed',
                'authz.permission.denied',
                'data.export.completed',
                'purchase_order.placed',
                'purchase_order.cancelled',
                'sales_order.cancelled',
                'invoice.issued',
                'invoice.paid',
                'invoice.payment_reversed',
                'invoice.voided',
                'stock_movement.adjusted',
                'role.assigned',
                'role.revoked',
                'goods_receipt.created',
                'sales_order.confirmed',
                'fulfilment.created',
                'sales_order.deleted',
                'purchase_order.deleted',
                'sales_return.created',
                'credit_note.issued',
                'role.assignment_proposed',
                'role.assignment_lapsed',
                'role.assignment_rejected',
                'role.assignment_cancelled',
                'credit_note.return_decided',
                'role.permissions_changed',
                'role.updated',
                'role.deleted',
                'customer.created',
                'customer.updated',
                'supplier.created',
                'supplier.updated',
                'customer_address.created',
                'customer_address.updated',
                'warehouse.created',
                'warehouse.updated',
                'storage_location.created',
                'storage_location.updated',
                'supplier.restored',
                'supplier.deleted',
                'customer.restored',
                'customer.deleted',
                'customer_contact.created',
                'customer_contact.updated',
                'customer_contact.deleted',
                'customer_address.deleted',
                'warehouse.restored',
                'storage_location.restored',
                'storage_location.deleted',
                'warehouse.deleted',
                'sales_order.restored',
                'purchase_order.restored',
                'role.restored',
                'supplier_product.created',
                'supplier_product.updated',
                'supplier_product.deleted',
                'inventory_item.deleted',
                'inventory_item.restored',
                'tenant_settings.updated',
                'user.deactivated',
                'user.reactivated',
                'user.updated',
                'user.deleted',
                'user.restored',
                'auth.login.credential_mismatch',
                'auth.password_reset.issued',
                'auth.credential.identity_mismatch',
                'auth.password.reset',
                'user.created',
                'inventory_item.updated',
                'purchase_order.expected_date_changed',
                'ai.question.asked'
            )) NOT VALID
            SQL);
        $this->reissue(self::ADDRESSES, <<<'SQL'
            ALTER TABLE audit_log ADD CONSTRAINT audit_log_ip_address_scope CHECK (ip_address IS NULL OR event_type IN (
                'auth.login.success',
                'auth.login.failure',
                'auth.login.tenant_inactive',
                'auth.password.changed',
                'authz.permission.denied',
                'data.export.completed',
                'role.assigned',
                'role.revoked',
                'role.assignment_proposed',
                'role.assignment_lapsed',
                'role.assignment_rejected',
                'role.assignment_cancelled',
                'role.permissions_changed',
                'role.updated',
                'role.deleted',
                'role.restored',
                'user.deactivated',
                'user.reactivated',
                'user.updated',
                'user.deleted',
                'user.restored',
                'auth.login.credential_mismatch',
                'auth.password_reset.issued',
                'auth.credential.identity_mismatch',
                'auth.password.reset',
                'user.created',
                'ai.question.asked'
            )) NOT VALID
            SQL);
    }

    /** The previous lists, as they stood on the server before this migration. */
    public function down(Schema $schema): void
    {
        $this->reissue(self::EVENTS, <<<'SQL'
            ALTER TABLE audit_log ADD CONSTRAINT audit_log_event_type_values CHECK (event_type IN (
                'auth.login.success',
                'auth.login.failure',
                'auth.login.tenant_inactive',
                'auth.password.changed',
                'authz.permission.denied',
                'data.export.completed',
                'purchase_order.placed',
                'purchase_order.cancelled',
                'sales_order.cancelled',
                'invoice.issued',
                'invoice.paid',
                'invoice.payment_reversed',
                'invoice.voided',
                'stock_movement.adjusted',
                'role.assigned',
                'role.revoked',
                'goods_receipt.created',
                'sales_order.confirmed',
                'fulfilment.created',
                'sales_order.deleted',
                'purchase_order.deleted',
                'sales_return.created',
                'credit_note.issued',
                'role.assignment_proposed',
                'role.assignment_lapsed',
                'role.assignment_rejected',
                'role.assignment_cancelled',
                'credit_note.return_decided',
                'role.permissions_changed',
                'role.updated',
                'role.deleted',
                'customer.created',
                'customer.updated',
                'supplier.created',
                'supplier.updated',
                'customer_address.created',
                'customer_address.updated',
                'warehouse.created',
                'warehouse.updated',
                'storage_location.created',
                'storage_location.updated',
                'supplier.restored',
                'supplier.deleted',
                'customer.restored',
                'customer.deleted',
                'customer_contact.created',
                'customer_contact.updated',
                'customer_contact.deleted',
                'customer_address.deleted',
                'warehouse.restored',
                'storage_location.restored',
                'storage_location.deleted',
                'warehouse.deleted',
                'sales_order.restored',
                'purchase_order.restored',
                'role.restored',
                'supplier_product.created',
                'supplier_product.updated',
                'supplier_product.deleted',
                'inventory_item.deleted',
                'inventory_item.restored',
                'tenant_settings.updated',
                'user.deactivated',
                'user.reactivated',
                'user.updated',
                'user.deleted',
                'user.restored',
                'auth.login.credential_mismatch',
                'auth.password_reset.issued',
                'auth.credential.identity_mismatch',
                'auth.password.reset',
                'user.created',
                'inventory_item.updated',
                'purchase_order.expected_date_changed'
            )) NOT VALID
            SQL);
        $this->reissue(self::ADDRESSES, <<<'SQL'
            ALTER TABLE audit_log ADD CONSTRAINT audit_log_ip_address_scope CHECK (ip_address IS NULL OR event_type IN (
                'auth.login.success',
                'auth.login.failure',
                'auth.login.tenant_inactive',
                'auth.password.changed',
                'authz.permission.denied',
                'data.export.completed',
                'role.assigned',
                'role.revoked',
                'role.assignment_proposed',
                'role.assignment_lapsed',
                'role.assignment_rejected',
                'role.assignment_cancelled',
                'role.permissions_changed',
                'role.updated',
                'role.deleted',
                'role.restored',
                'user.deactivated',
                'user.reactivated',
                'user.updated',
                'user.deleted',
                'user.restored',
                'auth.login.credential_mismatch',
                'auth.password_reset.issued',
                'auth.credential.identity_mismatch',
                'auth.password.reset',
                'user.created'
            )) NOT VALID
            SQL);
    }

    private function reissue(string $constraint, string $addConstraint): void
    {
        $this->addSql(sprintf('ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS %s', $constraint));
        $this->addSql($addConstraint);
        $this->addSql(sprintf('ALTER TABLE audit_log VALIDATE CONSTRAINT %s', $constraint));
    }
}
