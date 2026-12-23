<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Link;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use App\Modules\Sales\ApiResource\State\CreateFulfilmentProcessor;
use App\Modules\Sales\ApiResource\State\FulfilmentProvider;
use App\Modules\Sales\Application\FulfilmentLineView;
use App\Modules\Sales\Application\FulfilmentView;
use App\Modules\Sales\Application\SalesActorRef;
use App\Modules\Sales\Application\SalesCustomerRef;
use App\Modules\Sales\Application\SalesNamedRef;
use App\Modules\Sales\Application\SalesOrderRef;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use App\Platform\Http\Instant;
use App\Platform\Security\PermissionGate;
use App\SharedKernel\Reference\UnitsOfMeasure;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * **One shipment against one sales order (FLOWS F-5 step 5) — the event that depletes stock.** Sales step 5,
 * commit 4 (2026-09-22). `GoodsReceiptResource`'s shape, one module over.
 *
 * The read shape is API-23a's derivation: `shipped_at` and the three line fields from `CreateFulfilment`'s
 * accepted cell, `id`, and §4.4.3's additions — `fulfilment_number`, the parent order's `{id, order_number}`,
 * `shipped_by = {id, display_name}` (owner ruling R6, PC-11 (4a): evidence for SoD-4, not enforcement; never
 * null — the column is NOT NULL), `lines[].inventory_item = {id, sku, name}` and, beside it, the item's current
 * `lines[].unit_of_measure_code` (BK-49); and `customer = {id, code, name}` (the order's; PC-9's thirteenth exception)
 * and `warehouse = {id, name}` (the shipment's own), both never null (BK-53). No `archived_at`: class `none`.
 * **No money field.**
 *
 * `GetFulfilment` is declared FIRST on purpose: API Platform's own `Location` names a resource's first item
 * operation, and that is the URI the 201 must carry (API-21 branch 4). Owner ruling R9 put it in step 5 for
 * exactly that reason; `ListFulfilments` stays in step 6.
 */
#[ApiResource(
    shortName: 'Fulfilment',
    operations: [
        new Get(
            uriTemplate: '/fulfilments/{id}',
            name: 'GetFulfilment',
            openapi: new OpenApiOperation(operationId: 'GetFulfilment'),
            provider: FulfilmentProvider::class,
            extraProperties: [PermissionGate::OPERATION_PERMISSION => 'fulfilment.view'],
        ),
        // N-8: no standalone create route. The fulfilment hangs off its order.
        new Post(
            uriTemplate: '/sales-orders/{id}/fulfilments',
            uriVariables: [
                'id' => new Link(fromClass: SalesOrderResource::class, identifiers: ['id'], parameterName: 'id'),
            ],
            name: 'CreateFulfilment',
            status: 201,
            openapi: new OpenApiOperation(operationId: 'CreateFulfilment'),
            input: CreateFulfilmentInput::class,
            denormalizationContext: [
                'allow_extra_attributes' => false,
                'api_assign_object_to_populate' => false,
            ],
            processor: CreateFulfilmentProcessor::class,
            // §4.2's cell is `unique:fulfilment_idem_unique` (sales step 5 C2): the header's hash IS the indexed
            // value, so the header is demanded. SoD-4: `fulfilment.create` is held by `owner` and
            // `warehouse_operator` only — `sales_rep` and `admin` are refused.
            extraProperties: [
                IdempotencyKeyGuard::OPERATION_FLAG => true,
                PermissionGate::OPERATION_PERMISSION => 'fulfilment.create',
                // F-1: a denial here names the sales order its path's {id} addresses, not a fulfilment (`PermissionGate::OPERATION_DENIAL_SUBJECT`).
                PermissionGate::OPERATION_DENIAL_SUBJECT => ['sales_order', 'id'],
            ],
        ),
    ],
)]
final class FulfilmentResource
{
    /**
     * The served schema of one `FulfilmentLineView` (BK-13 C2). Without it the list's items fall back to `string|null`, because the
     * element type lives only in a docblock. A field is optional only when it is nullable and skipped when null.
     */
    private const LINE_SCHEMA = ['type' => 'object', 'required' => ['id', 'sales_order_line', 'inventory_item', 'quantity', 'unit_of_measure_code', 'storage_location'], 'properties' => [
        'id' => ['type' => 'string', 'format' => 'uuid'],
        'sales_order_line' => ['type' => 'object', 'required' => ['id', 'line_number'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'line_number' => ['type' => 'integer'],
        ]],
        'inventory_item' => ['type' => 'object', 'required' => ['id', 'sku', 'name'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'sku' => ['type' => 'string'],
            'name' => ['type' => 'string'],
        ]],
        'quantity' => ['type' => 'string'],
        // BK-49: the item's current unit (PC-9's tenth exception); beside the item reference, never inside it.
        'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
        'storage_location' => ['type' => 'object', 'required' => ['id', 'code'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'code' => ['type' => 'string'],
        ]],
    ]];

    /**
     * @param list<FulfilmentLineView> $lines
     */
    public function __construct(
        #[ApiProperty(schema: ['type' => 'string', 'format' => 'uuid'])]
        public string $id,
        #[SerializedName('fulfilment_number')]
        public string $fulfilmentNumber,
        #[Instant]
        #[SerializedName('shipped_at')]
        public string $shippedAt,
        #[ApiProperty(schema: SalesReferenceSchema::ORDER)]
        #[SerializedName('sales_order')]
        public SalesOrderRef $salesOrder,
        #[ApiProperty(schema: ['type' => 'array', 'items' => self::LINE_SCHEMA])]
        public array $lines,
        /** Owner ruling R6 / PC-11 (4a): who declared the goods shipped. Evidence for SoD-4, not enforcement. */
        #[ApiProperty(schema: SalesReferenceSchema::ACTOR)]
        #[SerializedName('shipped_by')]
        public SalesActorRef $shippedBy,
        /** The order's customer, by its current name and code, archived ones included (BK-53). */
        #[ApiProperty(schema: SalesReferenceSchema::CUSTOMER)]
        public SalesCustomerRef $customer,
        /** The warehouse the goods left: the shipment's own, never the order's (BK-53). */
        #[ApiProperty(schema: SalesReferenceSchema::NAMED)]
        public SalesNamedRef $warehouse,
    ) {
    }

    public static function fromView(FulfilmentView $view): self
    {
        return new self($view->id, $view->fulfilmentNumber, $view->shippedAt, $view->salesOrder, $view->lines, $view->shippedBy,
            $view->customer, $view->warehouse);
    }
}
