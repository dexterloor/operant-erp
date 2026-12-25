// The two refusals of a list's file the web app reads by their rules (`backend/src/Modules/AuditLog/Application/ExportRunner.php`).
// Their sentences are shown as served, and advise narrower filters; a page that has none adds its own way (csv-export-code-red.md
// M-2). Compared in lib/exports/request.ts only. Imports nothing.
export const EXPORT_REFUSAL = { tooManyRows: 'export.too_many_rows', tooLarge: 'export.too_large' } as const;
