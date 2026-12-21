/**
 * Unit tests for src/lib/sanitize-html.ts + src/lib/json-ld.ts.
 * No test runner, no new dependencies: compiles the pure TypeScript
 * modules with the project's own tsc into a temp dir, then runs
 * node:assert checks (same pattern as src/lib/search/__tests__).
 *
 * Run:  node src/lib/__tests__/run-sanitize-html-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-sanitize-tests-'));

execSync(
  `npx tsc ${join(libDir, 'sanitize-html.ts')} ${join(libDir, 'json-ld.ts')} ` +
    `--outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);

const require = createRequire(import.meta.url);
const { sanitizeHtml, sanitizeHtmlIfMarkup } = require(join(outDir, 'sanitize-html.js'));
const { safeJsonLdStringify } = require(join(outDir, 'json-ld.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}
const lacks = (html, needle) =>
  assert.ok(!html.toLowerCase().includes(needle.toLowerCase()), `expected no ${needle} in: ${html}`);

// --- Required cases -------------------------------------------------------

check('script tag and its contents are removed', () => {
  const out = sanitizeHtml('<p>Hi</p><script>alert(1)</script><p>Bye</p>');
  assert.strictEqual(out, '<p>Hi</p><p>Bye</p>');
  lacks(sanitizeHtml('<SCRIPT SRC=https://evil.example/x.js></SCRIPT>ok'), 'script');
  assert.strictEqual(sanitizeHtml('<script>alert(1)'), ''); // unclosed eats rest
});

check('onerror and other on* handlers are stripped', () => {
  const out = sanitizeHtml('<img src="https://example.com/a.png" onerror="alert(1)" alt="GPU">');
  assert.strictEqual(out, '<img src="https://example.com/a.png" alt="GPU">');
  lacks(sanitizeHtml('<p onclick="alert(1)" onmouseover=alert(2)>x</p>'), 'on');
  lacks(sanitizeHtml('<svg><animate onbegin="alert(1)"></animate></svg>'), 'onbegin');
});

check('javascript: hrefs are dropped, including obfuscated ones', () => {
  for (const href of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '&#106;avascript:alert(1)',
    'java&#115;cript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
  ]) {
    const out = sanitizeHtml(`<a href="${href}">click</a>`);
    lacks(out, 'href');
    assert.ok(out.includes('click'), out);
  }
});

check('iframe (incl. srcdoc / video embeds) is removed with contents', () => {
  assert.strictEqual(
    sanitizeHtml('<p>a</p><iframe src="https://www.youtube.com/embed/x"></iframe><p>b</p>'),
    '<p>a</p><p>b</p>'
  );
  lacks(sanitizeHtml('<iframe srcdoc="<script>alert(1)</script>"></iframe>'), 'iframe');
  lacks(sanitizeHtml('<object data="x.swf"></object><embed src="x.swf"><form action="/x"><input name="q"></form>'), 'form');
});

check('legit formatting is preserved', () => {
  const input =
    '<h2>Overview</h2><p>Fast <strong>RTX</strong> card with <em>16GB</em> VRAM.<br>Second line.</p>' +
    '<ul><li>One</li><li>Two</li></ul><ol><li>First</li></ol>' +
    '<p><a href="https://example.com/spec" title="Spec">Specs</a> ' +
    '<a href="/graphics-card">Internal</a> <a href="mailto:sales@example.com">Mail</a></p>' +
    '<table><thead><tr><th>Model</th><th>VRAM</th></tr></thead>' +
    '<tbody><tr><td colspan="2">RTX 5060</td></tr></tbody></table>' +
    '<img src="/api/media/42" alt="Card photo" width="800">' +
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="dot">';
  const out = sanitizeHtml(input);
  for (const frag of [
    '<h2>Overview</h2>', '<strong>RTX</strong>', '<em>16GB</em>', '<br>',
    '<ul><li>One</li><li>Two</li></ul>', '<ol><li>First</li></ol>',
    '<a href="https://example.com/spec" title="Spec">Specs</a>',
    '<a href="/graphics-card">Internal</a>',
    '<a href="mailto:sales@example.com">Mail</a>',
    '<th>Model</th>', '<td colspan="2">RTX 5060</td>',
    '<img src="/api/media/42" alt="Card photo" width="800">',
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="dot">',
  ]) {
    assert.ok(out.includes(frag), `missing ${frag} in: ${out}`);
  }
});

// --- Extra hardening ------------------------------------------------------

check('style/class/id attributes never survive', () => {
  const out = sanitizeHtml('<p style="color:red" class="x" id="y">t</p><span style="font-size:99px">s</span>');
  assert.strictEqual(out, '<p>t</p><span>s</span>');
});

check('img src schemes: data:text/html and svg data URIs dropped', () => {
  lacks(sanitizeHtml('<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">'), 'src=');
  lacks(sanitizeHtml('<img src="data:image/svg+xml,<svg onload=alert(1)>">'), 'src=');
  lacks(sanitizeHtml('<img src="x" srcset="javascript:alert(1)">'), 'srcset');
});

check('target=_blank gets rel=noopener noreferrer', () => {
  const out = sanitizeHtml('<a href="https://example.com" target="_blank">x</a>');
  assert.ok(out.includes('rel="noopener noreferrer"'), out);
});

check('text is escaped and entities round-trip', () => {
  assert.strictEqual(sanitizeHtml('5 < 6 & 7 > 2'), '5 &lt; 6 &amp; 7 &gt; 2');
  assert.strictEqual(sanitizeHtml('<p>Fish &amp; Chips &copy; 2026</p>'), '<p>Fish &amp; Chips \u00a9 2026</p>');
  // Entity-encoded markup stays text, never becomes a tag.
  lacks(sanitizeHtml('&lt;script&gt;alert(1)&lt;/script&gt;'), '<script');
});

check('malformed / nested markup cannot break out', () => {
  lacks(sanitizeHtml('<scr<script>ipt>alert(1)</script>'), '<script');
  lacks(sanitizeHtml('<<script>script>alert(1)<</script>/script>'), '<script');
  lacks(sanitizeHtml('<p><a href="https://example.com">x<script>alert(1)</script></a></p>'), 'script');
  lacks(sanitizeHtml('<math><mtext><script>alert(1)</script></mtext></math>'), 'script');
  lacks(sanitizeHtml('<!-- <script>alert(1)</script> --><p>ok</p>'), 'script');
  // Unclosed allowed tags are closed; stray closers dropped.
  assert.strictEqual(sanitizeHtml('<p>one<p>two'), '<p>one</p><p>two</p>');
  assert.strictEqual(sanitizeHtml('hi</div></p>'), 'hi');
  assert.strictEqual(sanitizeHtml('<ul><li>a<li>b</ul>'), '<ul><li>a</li><li>b</li></ul>');
});

check('attribute quoting cannot inject new attributes', () => {
  const out = sanitizeHtml(`<a href="https://example.com" title='"><script>alert(1)</script>'>x</a>`);
  lacks(out, '<script');
  assert.ok(out.includes('&quot;&gt;'), out);
});

check('empty / non-string input', () => {
  assert.strictEqual(sanitizeHtml(''), '');
  assert.strictEqual(sanitizeHtml(null), '');
  assert.strictEqual(sanitizeHtml(undefined), '');
  assert.strictEqual(sanitizeHtml(42), '');
});

check('sanitizeHtmlIfMarkup keeps plain text, sanitizes markup', () => {
  assert.strictEqual(sanitizeHtmlIfMarkup('Fish & Chips, 5 < 6'), 'Fish & Chips, 5 < 6');
  assert.strictEqual(
    sanitizeHtmlIfMarkup('<p>ok</p><script>alert(1)</script>'),
    '<p>ok</p>'
  );
  assert.strictEqual(sanitizeHtmlIfMarkup(null), '');
});

check('JSON-LD cannot break out of its script block', () => {
  const out = safeJsonLdStringify({ name: '</script><script>alert(1)</script>', amp: 'a & b' });
  lacks(out, '</script');
  lacks(out, '<');
  assert.deepStrictEqual(JSON.parse(out), {
    name: '</script><script>alert(1)</script>',
    amp: 'a & b',
  });
});

console.log(`\n${passed} checks passed`);
