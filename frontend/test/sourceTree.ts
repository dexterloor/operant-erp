import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Reading and parsing for the tests that scan source files, each file read and parsed once per test file (vitest gives every
// test file its own copy of this module). It changes how the text reaches a check, never what the check looks at.
//
// Call `readSourceTree` while the test file loads, not inside a test: the reads then fall outside the time limit of any one
// test. On a machine whose antivirus is scanning, opening the files is the slowest part.

export const SRC = path.resolve(__dirname, '../src');

export interface SourceText {
  /** Relative to the directory asked for, with forward slashes. */
  readonly file: string;
  readonly source: string;
}

/** Every file (any extension, name order, depth first) under `dir`, given relative to src/; '' is all of src/. */
export function readSourceTree(dir = ''): readonly SourceText[] {
  const root = path.join(SRC, dir);
  const out: SourceText[] = [];
  const visit = (rel: string) => {
    for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      // A link is followed, as `statSync` would.
      const isDirectory = entry.isSymbolicLink() ? statSync(path.join(root, child)).isDirectory() : entry.isDirectory();
      if (isDirectory) visit(child);
      else out.push(Object.freeze({ file: child, source: readFileSync(path.join(root, child), 'utf8') }));
    }
  };
  visit('');
  return Object.freeze(out);
}

const TREES = new Map<string, ts.SourceFile>();
/**
 * The syntax tree of `source`. The key is the whole text with the file's name, so a planted text always gets its own tree and
 * can't be answered by the real file's. Read the tree, never change it.
 */
export function parsed(file: string, source: string): ts.SourceFile {
  const key = `${file}\0${source}`;
  let tree = TREES.get(key);
  if (tree === undefined) {
    tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    TREES.set(key, tree);
  }
  return tree;
}

/**
 * False only when no string or name in `source` can have the value `word`: neither the word itself nor a backslash (which could
 * spell it with an escape, `\u002e`) is in the text. It lets a scan skip parsing such a file; it never decides a match.
 */
export const mayHold = (source: string, word: string): boolean => source.includes(word) || source.includes('\\');
