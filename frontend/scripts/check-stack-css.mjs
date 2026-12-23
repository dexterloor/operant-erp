// After `next build`: the stacked-table rules (components/ui/TableScroll.module.css) are in the built CSS for both widths,
// and no other rule can beat them (stack-css-lib.mjs says how that is decided). Source text can't show this, because the
// bundler renames classes and orders files. Fails if there is no build: a check that reads nothing is not a pass.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { stackReport } from './stack-css-lib.mjs';

const dir = path.resolve(process.argv[2] ?? '.next/static');

if (!existsSync(dir)) {
  console.error(`No build output at ${dir}: run next build first.`);
  process.exit(1);
}

const files = [];
const walk = (d) => {
  for (const name of readdirSync(d).sort()) {
    const p = path.join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.css')) files.push(p);
  }
};
walk(dir);

if (files.length === 0) {
  console.error(`${dir} holds no stylesheets: nothing was checked.`);
  process.exit(1);
}
const { problems, compared } = stackReport(files.map((f) => readFileSync(f, 'utf8')).join('\n'));
if (problems.length > 0) {
  console.error(`The stacked table layout can lose in the built CSS:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`The stacked table rules win in the built CSS (${files.length} stylesheets, ${compared} competing rules compared).`);
