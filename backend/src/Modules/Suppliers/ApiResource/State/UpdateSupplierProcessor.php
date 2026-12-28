<?php

declare(strict_types=1);

namespace App\Modules\Suppliers\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Modules\Suppliers\ApiResource\SupplierResource;
use App\Modules\Suppliers\ApiResource\UpdateSupplierInput;
use App\Modules\Suppliers\Application\SupplierWriter;
use App\SharedKernel\ValueObject\SharedNameSwitch;
use Symfony\Component\HttpFoundation\Request;

/**
 * `UpdateSupplier`: exactly the submitted fields to `SupplierWriter::update()`, the row read back as the 200 body. The
 * query's `allow_shared_name` is handed over raw, as a {@see SharedNameSwitch}, never a body field.
 *
 * @implements ProcessorInterface<UpdateSupplierInput, SupplierResource>
 */
final readonly class UpdateSupplierProcessor implements ProcessorInterface
{
    public function __construct(private SupplierWriter $writer)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): SupplierResource
    {
        \assert($data instanceof UpdateSupplierInput);
        $request = $context['request'] ?? null;
        $switch = SharedNameSwitch::fromQuery($request instanceof Request ? ($request->query->all()[SharedNameSwitch::PARAMETER] ?? null) : null);

        return SupplierResource::fromView($this->writer->update((string) ($uriVariables['id'] ?? ''), $data->submitted(), $switch));
    }
}
