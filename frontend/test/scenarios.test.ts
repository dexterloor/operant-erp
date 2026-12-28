// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Every acceptance scenario of a finished story has exactly one browser test, titled with its id, and every such test has a
// scenario. The scenarios are in docs/uat, which is private: a copy without docs/ skips that half and says so. The tests' own
// half always runs. The browser tests themselves need a running demo and are not run here.

/** The stories whose browser tests are finished. */
const FINISHED: readonly string[] = ['PUR-1', 'PUR-2', 'PUR-3', 'PUR-4', 'PUR-5', 'PUR-6', 'PUR-7', 'PUR-8'];

interface Spec {
  readonly file: string;
  readonly source: string;
}
const TITLE = /^(([A-Z]{3})-(\d+)\.[a-z]) \S/;
const SWITCHES = ['skip', 'fixme', 'fail', 'only'];

/** The ids of the tests in `specs`, and what is wrong with them. Read from the code's structure, so a comment is never a test. */
function read(specs: readonly Spec[]): { ids: string[]; faults: string[] } {
  const ids: string[] = [];
  const faults: string[] = [];
  for (const { file, source } of specs) {
    if (!file.endsWith('.spec.ts')) faults.push(`${file}: not a .spec.ts file, so it is never run`);
    const visit = (node: ts.Node): void => {
      // Those names, however they are reached: `test.skip`, `info.skip`, or taken out of `test` first. No spec needs them for anything else.
      if (ts.isIdentifier(node) && SWITCHES.includes(node.text)) faults.push(`${file}: ${node.parent.getText().slice(0, 60)}`);
      if (ts.isElementAccessExpression(node) && /^test\b/.test(node.expression.getText())) faults.push(`${file}: ${node.getText()}`);
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test') {
        const [title] = node.arguments;
        if (title === undefined || !ts.isStringLiteral(title)) faults.push(`${file}: a title that isn't plain text`);
        else {
          const [, id, area, story] = TITLE.exec(title.text) ?? [];
          if (id === undefined) {
            if (/[A-Z]{3}-\d/.test(title.text) || file.startsWith('pur-')) faults.push(`${file}: "${title.text}" doesn't start with a scenario's id`);
          } else {
            if (ids.includes(id)) faults.push(`${file}: ${id} has another test already`);
            if (!file.startsWith(`${area!.toLowerCase()}-${story}-`)) faults.push(`${file}: ${id} belongs in the file of ${area}-${story}`);
            ids.push(id);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  }
  return { ids, faults };
}

const SPECS = path.resolve(__dirname, '../e2e/specs');
const specs = readdirSync(SPECS, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ file: path.basename(f), source: readFileSync(path.join(SPECS, f), 'utf8') }));
const tests = read(specs);

const storyOf = (id: string) => id.slice(0, id.indexOf('.'));
function compare(scenarios: readonly string[], ids: readonly string[], finished: readonly string[]): string[] {
  return [
    ...ids.filter((id) => !scenarios.includes(id)).map((id) => `${id} has a test and no scenario`),
    ...scenarios.filter((id) => finished.includes(storyOf(id)) && !ids.includes(id)).map((id) => `${id} has no test`),
    ...scenarios.filter((id, i) => scenarios.indexOf(id) !== i).map((id) => `${id} is written twice`),
    ...finished.filter((story) => !scenarios.some((id) => storyOf(id) === story)).map((story) => `${story} has no scenario`),
  ];
}

describe('the browser tests and the acceptance scenarios', () => {
  it('has one test for an id, in the file of its story, and none switched off', () => {
    expect(tests.faults).toEqual([]);
    expect(tests.ids.length).toBeGreaterThan(0);
  });

  // A worktree has no docs/ of its own and reads the main checkout's.
  const docs = [path.resolve(__dirname, '../../docs'), path.resolve(__dirname, '../../../01-erp-saas-ai-powered/docs')].find((d) => existsSync(d));
  it.skipIf(docs === undefined)('has a test for every scenario of a finished story, and a scenario for every test (skipped where docs/ is not in this copy)', () => {
    const uat = path.join(docs!, 'uat');
    const scenarios = readdirSync(uat)
      .filter((f) => /^UAT-.*\.md$/.test(f))
      // Every heading of this kind is a scenario's, so a mistyped one shows up as an id that no test has.
      .flatMap((f) => [...readFileSync(path.join(uat, f), 'utf8').matchAll(/^###.*$/gm)].map(([line]) => /^### ([A-Z]{3}-\d+\.[a-z]) \S/.exec(line)?.[1] ?? line));
    expect(scenarios.filter((id) => id.startsWith('#'))).toEqual([]);
    expect(scenarios.length).toBeGreaterThan(0);
    expect(compare(scenarios, tests.ids, FINISHED)).toEqual([]);
  });

  describe('would notice', () => {
    const spec = (source: string, file = 'pur-1-x.spec.ts') => read([{ file, source }]);
    const ok = "test('PUR-1.a One', async () => {});";
    it.each([
      ['a skipped test', "test.skip('PUR-1.a One', async () => {});"],
      ['a test marked to be fixed', "test.fixme('PUR-1.a One', async () => {});"],
      ['a test expected to fail', "test.fail('PUR-1.a One', async () => {});"],
      ['a test that skips itself', "test('PUR-1.a One', async () => { test.skip(true, 'later'); });"],
      ['a test skipped through its info', "test('PUR-1.a One', async ({}, info) => { info.skip(true, 'later'); });"],
      ['a skip reached another way', `${ok} (test).skip(true);`],
      ['a skip through another name', `${ok} const t = test; t.skip(true);`],
      ['a skip taken out first', `${ok} const { skip } = test; skip(true);`],
      ['a skipped group', `test.describe.skip('x', () => { ${ok} });`],
      ['a test run alone', "test.only('PUR-1.a One', async () => {});"],
      ['a switch by name', "test['skip']('PUR-1.a One', async () => {});"],
      ['a title made up in code', "test(`PUR-1.a ${'One'}`, async () => {});"],
      ['an id used twice', `${ok}${ok}`],
      ['an id in the wrong file', "test('PUR-2.a One', async () => {});"],
      ['a title without an id', "test('One', async () => {});"],
      ['a mistyped id', "test('PUR-1a One', async () => {});"],
    ])('%s', (_, source) => expect(spec(source).faults).not.toEqual([]));

    it('a file that is never run', () => expect(spec(ok, 'pur-1-x.ts').faults).toHaveLength(1));
    it('a test in a comment, which is no test', () => {
      expect(spec(`// ${ok}\n/* ${ok} */`).ids).toEqual([]);
      expect(spec(ok)).toEqual({ ids: ['PUR-1.a'], faults: [] });
    });
    it('PUR-1 taken for PUR-10', () => {
      expect(spec("test('PUR-1.a One', async () => {});", 'pur-10-x.spec.ts').faults).toHaveLength(1);
      expect(compare(['PUR-1.a', 'PUR-10.a'], ['PUR-1.a'], ['PUR-1'])).toEqual([]);
    });
    it('a missing test, a missing scenario, a scenario written twice and an unknown story', () => {
      expect(compare(['PUR-1.a', 'PUR-1.b', 'PUR-1.a'], ['PUR-1.a', 'PUR-1.c'], ['PUR-1', 'PUR-99'])).toEqual([
        'PUR-1.c has a test and no scenario',
        'PUR-1.b has no test',
        'PUR-1.a is written twice',
        'PUR-99 has no scenario',
      ]);
    });
  });
});
