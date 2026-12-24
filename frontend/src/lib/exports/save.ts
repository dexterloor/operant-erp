// The one place a file is handed to the browser to save. The bytes go in exactly as the server sent them: decoding them
// would drop the byte-order mark Excel needs. Nothing is kept here: the object URL lives until its timer revokes it.

/** Safari may still be reading the URL after the click, so it isn't revoked at once. */
export const REVOKE_AFTER_MS = 60_000;

export function saveFile(bytes: ArrayBuffer, fileName: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
