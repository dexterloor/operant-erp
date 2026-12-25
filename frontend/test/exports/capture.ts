import { vi } from 'vitest';

// What the browser was asked to save. jsdom has no object URLs and doesn't follow a clicked link, so both are recorded here
// instead; the bytes are read back from the very object the link pointed at.

export interface Saved {
  readonly fileName: string;
  readonly href: string;
  readonly file: Blob;
}

export function captureSaves() {
  const saved: Saved[] = [];
  const files = new Map<string, Blob>();
  const createObjectURL = vi.fn((file: Blob) => {
    const url = `blob:test/${files.size + 1}`;
    files.set(url, file);
    return url;
  });
  const revokeObjectURL = vi.fn();
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ fileName: this.download, href: this.href, file: files.get(this.href)! });
  });
  return {
    saved,
    createObjectURL,
    revokeObjectURL,
    restore() {
      click.mockRestore();
      Reflect.deleteProperty(URL, 'createObjectURL');
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    },
  };
}

/** A saved file's bytes (jsdom's Blob is read through FileReader). */
export function bytesOf(file: Blob): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/**
 * A file no text decoder would return unchanged: the byte-order mark Excel needs, a two-byte letter, a carriage return, and
 * one byte (0xff) that is not UTF-8 at all.
 */
export const CSV_BYTES = Uint8Array.from([0xef, 0xbb, 0xbf, 0x69, 0x64, 0x0d, 0x0a, 0xc3, 0xa9, 0xff, 0x0d, 0x0a]);

const file = (fileName: string, bytes: Uint8Array<ArrayBuffer>, size: Record<string, string>) =>
  new Response(bytes, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${fileName}"`, ...size } });

/** The file as the web app's server hands it to the browser. */
export const csv = (fileName = 'customer-20261225.csv', bytes: Uint8Array<ArrayBuffer> = CSV_BYTES) => file(fileName, bytes, { 'x-file-bytes': String(bytes.byteLength) });

/** The file as the API sends it. `stated`: the length it claims; null for an API that states none. */
export const apiCsv = (fileName = 'customer-20261225.csv', bytes: Uint8Array<ArrayBuffer> = CSV_BYTES, stated: number | null = bytes.byteLength) =>
  file(fileName, bytes, stated === null ? {} : { 'content-length': String(stated) });
