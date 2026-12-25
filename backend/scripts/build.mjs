// Bundles each file in src/handlers to dist/<name>/index.js for Lambda.
import { readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const handlersDir = fileURLToPath(new URL('../src/handlers/', import.meta.url));
const outdir = fileURLToPath(new URL('../dist/', import.meta.url));
const names = readdirSync(handlersDir)
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.slice(0, -'.ts'.length));

rmSync(outdir, { recursive: true, force: true });

await build({
  entryPoints: Object.fromEntries(names.map((name) => [`${name}/index`, `${handlersDir}${name}.ts`])),
  outdir,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  sourcemap: true,
  logLevel: 'info',
});
