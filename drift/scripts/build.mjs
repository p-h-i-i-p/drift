// Builds the static site into dist/. Browsers run the modules as they are, so there is nothing to bundle:
// this copies the site and refuses to finish if any file is broken, missing or imports something that is not there.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'dist');
const problems = [];

const modules = fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js')).map(f => path.join(root, 'src', f));
for (const file of modules) {
  const name = path.relative(root, file);
  try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); } catch (error) { problems.push(`${name} does not parse:\n${error.stderr}`); continue; }
  for (const [, names, target] of fs.readFileSync(file, 'utf8').matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)'/gm)) {
    const from = path.resolve(path.dirname(file), target);
    if (!fs.existsSync(from)) { problems.push(`${name} imports ${target}, which does not exist`); continue; }
    const exported = await import(pathToFileURL(from));
    for (const wanted of names.split(',').map(n => n.trim().split(/\s+as\s+/)[0]).filter(Boolean))
      if (!(wanted in exported)) problems.push(`${name} imports ${wanted} from ${target}, which does not export it`);
  }
}

const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
for (const [, link] of page.matchAll(/(?:src|href)="(\.{0,2}\/[^"]*)"/g)) {
  if (link.startsWith('/')) problems.push(`index.html links to ${link}: use a relative path, or it breaks on GitHub Pages`);
  else if (!fs.existsSync(path.join(root, link))) problems.push(`index.html links to ${link}, which does not exist`);
}

if (problems.length) {
  console.error(`Build failed.\n\n${problems.join('\n')}`);
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'src'), { recursive: true });
const files = [path.join(root, 'index.html'), path.join(root, 'LICENSE'), ...modules];
let bytes = 0;
for (const file of files) { fs.copyFileSync(file, path.join(out, path.relative(root, file))); bytes += fs.statSync(file).size; }
console.log(`Built dist/: ${files.length} files, ${Math.round(bytes / 1024)} KB.`);
