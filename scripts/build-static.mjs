import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const TS_FILES = [
  'src/sim/types.ts',
  'src/sim/rng.ts',
  'src/sim/grid.ts',
  'src/sim/engine.ts',
  'src/sim/pathfinding.ts',
  'src/sim/ai.ts',
  'src/sim/levels.ts',
  'src/bench/layouts.ts',
  'src/ui/share.ts',
  'src/ui/storage.ts',
  'src/ui/renderer.ts',
  'src/ui/main.ts',
];

async function build() {
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  // 1. Transpile (type-strip) browser TS modules to JS and rewrite .ts imports -> .js
  for (const rel of TS_FILES) {
    const srcPath = path.join(ROOT, rel);
    const outRel = rel.replace(/\.ts$/, '.js');
    const outPath = path.join(DIST, outRel);
    await mkdir(path.dirname(outPath), { recursive: true });

    const raw = await readFile(srcPath, 'utf8');
    const stripped = stripTypeScriptTypes(raw, { mode: 'strip' });
    const rewritten = stripped.replace(/(from\s+['"][^'"]+)\.ts(['"])/g, '$1.js$2');
    await writeFile(outPath, rewritten, 'utf8');
  }

  // 2. Copy static assets
  await cp(path.join(ROOT, 'styles.css'), path.join(DIST, 'styles.css'));
  await cp(path.join(ROOT, 'icons'), path.join(DIST, 'icons'), { recursive: true });

  // 3. Rewrite index.html to use relative paths & .js entry point (subpath-safe for GitHub Pages)
  const html = (await readFile(path.join(ROOT, 'index.html'), 'utf8'))
    .replace('href="/manifest.webmanifest"', 'href="./manifest.webmanifest"')
    .replace('href="/icons/icon-192.png"', 'href="./icons/icon-192.png"')
    .replace('href="/icons/icon.svg"', 'href="./icons/icon.svg"')
    .replace('href="/styles.css"', 'href="./styles.css"')
    .replace('src="/src/ui/main.ts"', 'src="./src/ui/main.js"');
  await writeFile(path.join(DIST, 'index.html'), html, 'utf8');

  // 4. Rewrite manifest.webmanifest to use relative paths for GitHub Pages subpaths
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  manifest.id = './';
  manifest.start_url = './';
  manifest.scope = './';
  manifest.icons = manifest.icons.map((ic) => ({
    ...ic,
    src: ic.src.startsWith('/') ? `.${ic.src}` : ic.src,
  }));
  await writeFile(
    path.join(DIST, 'manifest.webmanifest'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );

  // 5. Rewrite sw.js to cache relative .js paths
  const sw = (await readFile(path.join(ROOT, 'sw.js'), 'utf8'))
    .replaceAll("'/'", "'./'")
    .replace(/'\/([^']+)'/g, "'./$1'")
    .replace(/\.ts'/g, ".js'");
  await writeFile(path.join(DIST, 'sw.js'), sw, 'utf8');

  // Add .nojekyll so GitHub Pages serves everything cleanly
  await writeFile(path.join(DIST, '.nojekyll'), '', 'utf8');

  console.log(`Built static PWA bundle in ${DIST} (${TS_FILES.length} JS modules)`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
