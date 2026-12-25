<?php

declare(strict_types=1);

/**
 * `ExportMemoryTest`'s child: one `CreateExport` through the whole kernel, in a process of its own so that its memory limit
 * is the shipped 128 MB and not the suite's. The body goes to stdout through an output buffer without a size, the hardest
 * case a server can be set to (`output_buffering = On`). The status, the headers and the memory figures go to the file
 * named by EXPORT_HEAD.
 */

use App\Kernel;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/bootstrap.php';

$kernel = new Kernel('test', (bool) ($_SERVER['APP_DEBUG'] ?? true));
$response = $kernel->handle(Request::create('/api/v1/exports', 'POST', server: [
    'CONTENT_TYPE' => 'application/json',
    'HTTP_ACCEPT' => 'text/csv, application/problem+json',
    'HTTP_AUTHORIZATION' => 'Bearer '.getenv('EXPORT_TOKEN'),
], content: (string) getenv('EXPORT_BODY')));

$head = [
    'status' => $response->getStatusCode(),
    'length' => $response->headers->get('Content-Length'),
    'limit' => ini_get('memory_limit'),
    'built' => memory_get_peak_usage(true),
];
file_put_contents((string) getenv('EXPORT_HEAD'), json_encode($head));

memory_reset_peak_usage();
$before = memory_get_usage();
ob_start();
$response->sendContent();
ob_end_flush();

file_put_contents((string) getenv('EXPORT_HEAD'), json_encode($head + ['sending' => memory_get_peak_usage() - $before]));
