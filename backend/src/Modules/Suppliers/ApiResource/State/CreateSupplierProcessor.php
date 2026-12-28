<?php

declare(strict_types=1);

namespace App\Modules\Suppliers\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Modules\Suppliers\ApiResource\CreateSupplierInput;
use App\Modules\Suppliers\ApiResource\SupplierResource;
use App\Modules\Suppliers\Application\SupplierWriter;
use App\SharedKernel\ValueObject\SharedNameSwitch;
use Symfony\Component\HttpFoundation\Request;

/**
 * `CreateSupplier`: the body's values to `SupplierWriter::create()`, its view back as the 201 body (`GetSupplier`'s). The
 * query's `allow_shared_name` is handed over raw, as a {@see SharedNameSwitch}: the writer refuses a malformed one in the same
 * 422 as the body's field errors.
 *
 * @implements ProcessorInterface<CreateSupplierInput, SupplierResource>
 */
final readonly class CreateSupplierProcessor implements ProcessorInterface
{
    public function __construct(private SupplierWriter $writer)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): SupplierResource
    {
        \assert($data instanceof CreateSupplierInput);
        $request = $context['request'] ?? null;
        $switch = SharedNameSwitch::fromQuery($request instanceof Request ? ($request->query->all()[SharedNameSwitch::PARAMETER] ?? null) : null);

        return SupplierResource::fromView($this->writer->create($data->submitted(), $switch));
    }
}
