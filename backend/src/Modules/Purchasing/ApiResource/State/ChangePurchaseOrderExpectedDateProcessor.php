<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Modules\Purchasing\ApiResource\ChangePurchaseOrderExpectedDateInput;
use App\Modules\Purchasing\ApiResource\PurchaseOrderResource;
use App\Modules\Purchasing\Application\PurchaseOrderExpectedDateChange;

/**
 * `ChangePurchaseOrderExpectedDate` — API-21 branch 5: 200 with the order as it now is. Only the delegation is here, for
 * `ApprovePurchaseOrderProcessor`'s reason: the checks and the write are one sequence inside one transaction.
 *
 * @implements ProcessorInterface<ChangePurchaseOrderExpectedDateInput, PurchaseOrderResource>
 */
final readonly class ChangePurchaseOrderExpectedDateProcessor implements ProcessorInterface
{
    public function __construct(private PurchaseOrderExpectedDateChange $changes)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): PurchaseOrderResource
    {
        \assert($data instanceof ChangePurchaseOrderExpectedDateInput);

        return $this->changes->change((string) ($uriVariables['id'] ?? ''), $data);
    }
}
