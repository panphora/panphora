import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const exec = promisify(execFile);
const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const revealedInMeta = JSON.parse(readFileSync(join(repo, 'site/meta.json'), 'utf8')).revealReactions === true;
for (const reveal of [false, true]) test(`public build retains registry and gates controls (reveal=${reveal})`, async () => {
  const output = await mkdtemp(join(tmpdir(), 'panphora-build-'));
  await exec(process.execPath, [join(repo, 'scripts/build-site.mjs'), '--out', output, '--no-optimize', ...(reveal ? ['--reveal-reactions'] : [])], { env: { ...process.env, PANPHORA_BUILD_CACHE: join(output, 'cache.json') } });
  const html = await readFile(join(output, 'core/panphora.html'), 'utf8');
  const tags = [...html.matchAll(/<script type="application\/json" data-rules-name="api"[^>]*>([^<]*)<\/script>/g)];
  assert.equal(tags.length, 1);
  const rules = JSON.parse(tags[0][1]);
  assert.equal(rules.projects[1].actions, '@data-actions');
  assert.ok([...html.matchAll(/<article[^>]*data-id=/g)].length > 1);
  assert.ok(html.includes('/_/reactions/panphora'));
  assert.equal(html.includes('.like-slot, .notify-region { display: none'), !(reveal || revealedInMeta));
  assert.ok(!html.includes('stub until'));
  for (const marker of ['clay.js', 'redpen.js', 'opens-in', 'documentid', '../claygoo']) assert.ok(!html.includes(marker), marker);
});

test('revealing refuses a source page that still has the stub', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panphora-stub-'));
  const source = join(dir, 'index.htmlclay');
  await writeFile(source, '<html><head><style></style></head><body><script>// stub until the backend exists</script></body></html>');
  await assert.rejects(exec(process.execPath, [join(repo, 'scripts/build-site.mjs'), '--out', join(dir, 'out'), '--reveal-reactions'], { env: { ...process.env, PANPHORA_SOURCE: source, PANPHORA_BUILD_CACHE: join(dir, 'cache.json') } }), /in-memory stub/);
});

const SOURCE = join(process.env.HOME, 'htmlfile/20261029-panphora-bakeoff/seat-argon-v2/index.htmlclay');
const build = (output, { env = {}, args = [] } = {}) => exec(process.execPath, [join(repo, 'scripts/build-site.mjs'), '--out', output, '--no-optimize', ...args], { env: { PANPHORA_BUILD_CACHE: join(output, 'cache.json'), ...process.env, ...env } });

test('the build refuses to drop a project or a line that is live, and names them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panphora-live-'));
  const live = join(dir, 'live.html');
  const source = await readFile(SOURCE, 'utf8');
  const kept = /<article [^>]*data-id="([^"]+)"[\s\S]*?<span class="update-text">([\s\S]*?)<\/span>/.exec(source);
  const article = (id, text) => `<article class="entry" data-id="${id}"><ul><li class="entry-update"><time></time><span class="update-text">${text}</span></li></ul></article>`;
  await writeFile(live, article(kept[1], kept[2]) + article(kept[1], 'A line only the live page has.') + article('zz-gone', 'Its only line.'));
  await assert.rejects(build(join(dir, 'out'), { env: { PANPHORA_LIVE_PAGE: live } }), (e) => {
    assert.match(e.stderr, /would remove 3 project\(s\) or line\(s\)/);
    assert.match(e.stderr, new RegExp(`${kept[1]}: A line only the live page has\\.`));
    assert.match(e.stderr, /project zz-gone/);
    assert.ok(!e.stderr.includes(`${kept[1]}: ${kept[2]}`), 'a line that is still there is not listed');
    return true;
  });
  await build(join(dir, 'out'), { env: { PANPHORA_LIVE_PAGE: live }, args: ['--allow-removed'] });
  assert.ok((await readFile(join(dir, 'out/core/panphora.html'), 'utf8')).includes(`data-id="${kept[1]}"`));
});

test('a reworded line that keeps its id is not a removal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panphora-reword-'));
  const live = join(dir, 'live.html');
  const source = await readFile(SOURCE, 'utf8');
  const line = /<article [^>]*data-id="([^"]+)"[\s\S]*?<li class="entry-update[^"]*" data-id="([^"]+)">/.exec(source);
  await writeFile(live, `<article class="entry" data-id="${line[1]}"><ul><li class="entry-update" data-id="${line[2]}"><time></time><span class="update-text">The old wording.</span></li></ul></article>`);
  await build(join(dir, 'out'), { env: { PANPHORA_LIVE_PAGE: live } });
});

test('an update picture in a folder and an SVG mini image are uploaded and linked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panphora-stills-'));
  const real = join(dirname(SOURCE), '..', 'assets');
  await mkdir(join(dir, 'seat'));
  await mkdir(join(dir, 'assets/updates/t'), { recursive: true });
  await mkdir(join(dir, 'assets/mini'));
  for (const name of await readdir(real)) if (name !== 'updates' && name !== 'mini') await symlink(join(real, name), join(dir, 'assets', name));
  await writeFile(join(dir, 'assets/updates/t/u1.webp'), 'not really a picture');
  await writeFile(join(dir, 'assets/mini/t.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64"/>');
  const source = (await readFile(SOURCE, 'utf8'))
    .replace(/(<div class="entry-media[^"]*"><img src="\.\.\/assets\/[^"]+"[^>]*>)/, '$1<img class="entry-still" data-for="u1" src="../assets/updates/t/u1.webp?v=1" alt="">')
    .replace('<h2 class="entry-name">', '<img class="entry-mini" src="../assets/mini/t.svg" alt=""><h2 class="entry-name">');
  await writeFile(join(dir, 'seat/index.htmlclay'), source);
  await build(join(dir, 'out'), { env: { PANPHORA_SOURCE: join(dir, 'seat/index.htmlclay') } });
  const html = await readFile(join(dir, 'out/core/panphora.html'), 'utf8');
  assert.match(html, /class="entry-still" data-for="u1" src="\/_\/uploads\/panphora\/updates\/t\/u1\.webp\?v=[0-9a-f]{10}"/);
  assert.match(html, /class="entry-mini" src="\/_\/uploads\/panphora\/mini\/t\.svg\?v=[0-9a-f]{10}"/);
  assert.equal(await readFile(join(dir, 'out/uploads/panphora/updates/t/u1.webp'), 'utf8'), 'not really a picture');
  assert.ok((await readFile(join(dir, 'out/uploads/panphora/mini/t.svg'), 'utf8')).startsWith('<svg'));
});

test('a second build leaves an unchanged upload alone and rewrites one whose source changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panphora-cache-'));
  const real = join(dirname(SOURCE), '..', 'assets');
  await mkdir(join(dir, 'seat'));
  await mkdir(join(dir, 'assets/mini'), { recursive: true });
  for (const name of await readdir(real)) if (name !== 'updates' && name !== 'mini') await symlink(join(real, name), join(dir, 'assets', name));
  const mini = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64"><!-- ${n} --></svg>`;
  await writeFile(join(dir, 'assets/mini/t.svg'), mini(1));
  await writeFile(join(dir, 'seat/index.htmlclay'), (await readFile(SOURCE, 'utf8')).replace('<h2 class="entry-name">', '<img class="entry-mini" src="../assets/mini/t.svg" alt=""><h2 class="entry-name">'));
  const env = { PANPHORA_SOURCE: join(dir, 'seat/index.htmlclay'), PANPHORA_BUILD_CACHE: join(dir, 'cache.json') };
  const out = join(dir, 'out');
  const stamp = async (name) => (await stat(join(out, 'uploads/panphora', name))).mtimeMs;
  await build(out, { env });
  const before = { mini: await stamp('mini/t.svg'), og: await stamp('og.png') };
  await new Promise((done) => setTimeout(done, 20));
  await writeFile(join(dir, 'assets/mini/t.svg'), mini(2));
  await build(out, { env });
  assert.equal(await stamp('og.png'), before.og, 'an unchanged file is not written again');
  assert.ok(await stamp('mini/t.svg') > before.mini, 'a changed file is written again');
  assert.ok((await readFile(join(out, 'uploads/panphora/mini/t.svg'), 'utf8')).includes('<!-- 2 -->'));
});
