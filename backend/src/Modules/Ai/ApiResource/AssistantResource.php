<?php

declare(strict_types=1);

namespace App\Modules\Ai\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response as OpenApiResponse;
use App\Modules\Ai\ApiResource\State\AskAssistantProcessor;
use App\Modules\Ai\Application\AskAnswerPart;
use App\Modules\Ai\Application\AskWording;
use App\Modules\Ai\Application\Tool\ItemStock;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Modules\Ai\Application\Tool\ReorderRow;
use App\Modules\Ai\Application\Tool\SalesRow;
use App\Modules\Ai\Application\Tool\SalesToShip;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Platform\Security\PermissionGate;
use App\SharedKernel\Reference\UnitsOfMeasure;

/**
 * **`AskAssistant`, `POST /ai/ask`**: one question in plain words, answered in one or two parts.
 *
 * - `ai_assistant.use` opens the endpoint and nothing else. Each topic needs its own codes, and one the caller may not see is a part
 *   of the 200, not a 403.
 * - 200 and no `Location`: it makes no row a client can address. It isn't repeatable: a repeat is a new question, and counts.
 * - **Every member of a part is always there**, null where it doesn't apply. No ids, no costs: the rows are the lookups' own.
 */
#[ApiResource(
    shortName: 'Assistant',
    operations: [
        new Post(
            uriTemplate: '/ai/ask',
            name: 'AskAssistant',
            status: 200,
            openapi: new OpenApiOperation(
                operationId: 'AskAssistant',
                summary: 'Ask',
                description: 'Answers one question in plain words from the workspace\'s own records. The question is sent to an outside service, which only chooses what to look up; the records and the answer are not.',
                requestBody: new RequestBody(description: 'The question.', required: true),
                responses: [
                    '200' => new OpenApiResponse(description: 'One or two answers, in the order they were asked. A topic the caller may not see, or that can\'t be answered, is said in its own part.'),
                    '429' => new OpenApiResponse(description: 'A limit on questions was reached. `rule` says which one, and `resets_at` when to ask again.'),
                    '503' => new OpenApiResponse(description: 'Ask is switched off or can\'t answer now (`ai-unavailable`), or its daily allowance is used up until `resets_at` (`ai-capacity-exhausted`).'),
                ],
            ),
            input: AskAssistantInput::class,
            denormalizationContext: [
                'allow_extra_attributes' => false,
                'api_assign_object_to_populate' => false,
            ],
            read: false,
            processor: AskAssistantProcessor::class,
            extraProperties: [PermissionGate::OPERATION_PERMISSION => 'ai_assistant.use'],
        ),
    ],
)]
final class AssistantResource
{
    /** What Ask can look up: the names of its lookups. */
    public const TOPICS = [ItemsToReorder::NAME, ItemStock::NAME, PurchasesOnTheWay::NAME, SalesToShip::NAME];

    /** `AiPartOutcome`'s values, in order (`AskWordingTest`). */
    public const OUTCOMES = ['answered', 'nothing_found', 'not_allowed', 'not_covered', 'unclear'];

    /** Purchasing's own list, which this module may not name (`OrderStatusSchemaTest` holds the two equal). */
    public const PURCHASE_STATUSES = ['draft', 'ordered', 'partially_received', 'received', 'cancelled'];

    /** The statuses of a sales order that still has goods to ship. Sales' own list, held equal in the same place. */
    public const SALES_STATUSES = ['confirmed', 'partially_fulfilled'];

    private const REORDER_SCHEMA = [
        'type' => 'object',
        'required' => ['sku', 'item_name', 'unit_of_measure_code', 'qty_on_hand_total', 'qty_on_order', 'reorder_point', 'reorder_quantity', 'suggested_quantity', 'preferred_supplier', 'lead_time_days'],
        'properties' => [
            'sku' => ['type' => 'string'],
            'item_name' => ['type' => 'string'],
            'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
            'qty_on_hand_total' => ['type' => 'string'],
            'qty_on_order' => ['type' => 'string'],
            'reorder_point' => ['type' => 'string'],
            'reorder_quantity' => ['type' => 'string'],
            'suggested_quantity' => ['type' => 'string'],
            'preferred_supplier' => ['type' => ['string', 'null']],
            'lead_time_days' => ['type' => ['integer', 'null']],
        ],
    ];

    private const STOCK_SCHEMA = [
        'type' => 'object',
        'required' => ['sku', 'item_name', 'unit_of_measure_code', 'warehouse', 'qty_on_hand'],
        'properties' => [
            'sku' => ['type' => 'string'],
            'item_name' => ['type' => 'string'],
            'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
            'warehouse' => ['type' => ['string', 'null'], 'description' => 'Null when none of the item is on hand anywhere.'],
            'qty_on_hand' => ['type' => 'string', 'description' => 'Everything on hand in the warehouse, whether or not it can be picked.'],
        ],
    ];

    private const PURCHASE_SCHEMA = [
        'type' => 'object',
        'required' => ['order_number', 'status', 'supplier', 'warehouse', 'ordered_day', 'expected_day', 'days_late', 'sku', 'item_name', 'quantity_outstanding', 'unit_of_measure_code'],
        'properties' => [
            'order_number' => ['type' => 'string'],
            'status' => ['type' => 'string', 'enum' => self::PURCHASE_STATUSES],
            'supplier' => ['type' => ['string', 'null'], 'description' => 'Null when the caller may not see suppliers.'],
            'warehouse' => ['type' => 'string'],
            'ordered_day' => ['type' => 'string', 'format' => 'date'],
            'expected_day' => ['type' => ['string', 'null'], 'format' => 'date'],
            'days_late' => ['type' => ['integer', 'null'], 'description' => '0 when it isn\'t late, null without an expected day.'],
            'sku' => ['type' => 'string'],
            'item_name' => ['type' => 'string'],
            'quantity_outstanding' => ['type' => 'string'],
            'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
        ],
    ];

    private const SALES_SCHEMA = [
        'type' => 'object',
        'required' => ['order_number', 'status', 'customer_code', 'customer', 'warehouse', 'sku', 'item_name', 'quantity_outstanding', 'unit_of_measure_code'],
        'properties' => [
            'order_number' => ['type' => 'string'],
            'status' => ['type' => 'string', 'enum' => self::SALES_STATUSES],
            'customer_code' => ['type' => ['string', 'null'], 'description' => 'Null when the caller may not see customers.'],
            'customer' => ['type' => ['string', 'null'], 'description' => 'Null when the caller may not see customers.'],
            'warehouse' => ['type' => 'string'],
            'sku' => ['type' => 'string'],
            'item_name' => ['type' => 'string'],
            'quantity_outstanding' => ['type' => 'string'],
            'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
        ],
    ];

    private const PART_SCHEMA = [
        'type' => 'object',
        'required' => ['outcome', 'topic', 'answer', 'read_as', 'note', 'total', 'cut_off', 'link', 'items_to_reorder', 'item_stock', 'purchases_on_the_way', 'sales_to_ship'],
        'properties' => [
            'outcome' => ['type' => 'string', 'enum' => self::OUTCOMES],
            'topic' => ['type' => ['string', 'null'], 'enum' => [...self::TOPICS, null], 'description' => 'What was looked up, or would have been. Null when the question was about something else.'],
            'answer' => ['type' => 'string', 'description' => 'The answer in words, fit to show a person.'],
            'read_as' => ['type' => ['string', 'null'], 'description' => 'How the question was read, including what was not narrowed down. Null when nothing was looked up.'],
            'note' => ['type' => ['string', 'null'], 'description' => 'One more sentence, when there is something to add.'],
            'total' => ['type' => ['integer', 'null'], 'description' => 'How many matched, which can be more than the rows sent. Null when nothing was looked up.'],
            'cut_off' => ['type' => 'boolean', 'description' => 'Whether fewer rows were sent than matched.'],
            'link' => ['type' => ['string', 'null'], 'enum' => [...AskWording::LINKS, null], 'description' => 'The name of the screen that shows more.'],
            'items_to_reorder' => ['type' => ['array', 'null'], 'items' => self::REORDER_SCHEMA],
            'item_stock' => ['type' => ['array', 'null'], 'items' => self::STOCK_SCHEMA],
            'purchases_on_the_way' => ['type' => ['array', 'null'], 'items' => self::PURCHASE_SCHEMA],
            'sales_to_ship' => ['type' => ['array', 'null'], 'items' => self::SALES_SCHEMA],
        ],
    ];

    /** @param list<array<string, mixed>> $parts */
    public function __construct(
        #[ApiProperty(schema: ['type' => 'array', 'minItems' => 1, 'maxItems' => 2, 'items' => self::PART_SCHEMA])]
        public array $parts,
    ) {
    }

    public static function fromParts(AskAnswerPart ...$parts): self
    {
        return new self(array_map(self::part(...), array_values($parts)));
    }

    /** @return array<string, mixed> */
    private static function part(AskAnswerPart $part): array
    {
        return [
            'outcome' => $part->outcome->value,
            'topic' => $part->topic,
            'answer' => $part->answer,
            'read_as' => $part->readAs,
            'note' => $part->note,
            'total' => $part->total,
            'cut_off' => $part->cutOff,
            'link' => $part->link,
            'items_to_reorder' => null === $part->itemsToReorder ? null : array_map(self::reorder(...), $part->itemsToReorder),
            'item_stock' => null === $part->itemStock ? null : array_map(self::stock(...), $part->itemStock),
            'purchases_on_the_way' => null === $part->purchasesOnTheWay ? null : array_map(self::purchase(...), $part->purchasesOnTheWay),
            'sales_to_ship' => null === $part->salesToShip ? null : array_map(self::sale(...), $part->salesToShip),
        ];
    }

    /** @return array<string, int|string|null> */
    private static function reorder(ReorderRow $row): array
    {
        return [
            'sku' => $row->sku,
            'item_name' => $row->itemName,
            'unit_of_measure_code' => $row->unit,
            'qty_on_hand_total' => $row->onHandPickable,
            'qty_on_order' => $row->onOrder,
            'reorder_point' => $row->reorderPoint,
            'reorder_quantity' => $row->reorderQuantity,
            'suggested_quantity' => $row->suggestedQuantity,
            'preferred_supplier' => $row->preferredSupplier,
            'lead_time_days' => $row->leadTimeDays,
        ];
    }

    /** @return array<string, string|null> */
    private static function stock(StockRow $row): array
    {
        return [
            'sku' => $row->sku,
            'item_name' => $row->itemName,
            'unit_of_measure_code' => $row->unit,
            'warehouse' => $row->warehouse,
            'qty_on_hand' => $row->onHand,
        ];
    }

    /** @return array<string, string|null> */
    private static function sale(SalesRow $row): array
    {
        return [
            'order_number' => $row->orderNumber,
            'status' => $row->status,
            'customer_code' => $row->customerCode,
            'customer' => $row->customer,
            'warehouse' => $row->warehouse,
            'sku' => $row->sku,
            'item_name' => $row->itemName,
            'quantity_outstanding' => $row->quantityOutstanding,
            'unit_of_measure_code' => $row->unit,
        ];
    }

    /** @return array<string, int|string|null> */
    private static function purchase(PurchaseRow $row): array
    {
        return [
            'order_number' => $row->orderNumber,
            'status' => $row->status,
            'supplier' => $row->supplier,
            'warehouse' => $row->warehouse,
            'ordered_day' => $row->orderedDay,
            'expected_day' => $row->expectedDay,
            'days_late' => $row->daysLate,
            'sku' => $row->sku,
            'item_name' => $row->itemName,
            'quantity_outstanding' => $row->quantityOutstanding,
            'unit_of_measure_code' => $row->unit,
        ];
    }
}
