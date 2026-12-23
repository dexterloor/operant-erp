<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\ApiResource;

use ApiPlatform\Metadata\ApiProperty;

/**
 * `CreateExport`'s body: `{resource, filters?, sort?}` (§4.2; design §6.2). **`view` is dropped** (Departure 4, notice N-6):
 * TB-7's "status segment" is the `status` filter and its "archived view" is the `archived` filter, both members of
 * `filters` under API-14a, so a separate `view` was a second copy of the same choice. An unknown top-level field is refused
 * by the deserializer (`allow_extra_attributes: false`, API-9).
 *
 * The types are checked by the processor, not by PHP property types, so a wrong type is a 422 naming the field rather than
 * a deserializer exception: `resource` is already a string by the time this is built (the gate refused anything else, 422
 * before the 403), `sort` must be a string, null or absent, and `filters` is held to the List's declared members by
 * `ExportRunner` (API-14a; members per resource cannot be one static schema, so the schema names the shape and the run-time
 * check names the members — `ExportContractTest::filterMembersAreTheListOperationsQueryParameters`).
 */
final class CreateExportInput
{
    #[ApiProperty(required: true, schema: ['type' => 'string', 'minLength' => 1, 'description' => 'What to export, named by its table: `inventory_item` exports what `ListItems` returns.'])]
    public mixed $resource = null;

    #[ApiProperty(schema: [
        'type' => ['object', 'null'],
        'additionalProperties' => ['type' => 'string'],
        'description' => 'The list\'s own filters, by name, each value as text: the query parameters its list operation takes, except `limit`, `after`, `before` and `sort`.',
    ])]
    public mixed $filters = null;

    #[ApiProperty(schema: ['type' => ['string', 'null'], 'minLength' => 1, 'description' => 'One of the `sort` values its list operation takes, if it takes any.'])]
    public mixed $sort = null;
}
