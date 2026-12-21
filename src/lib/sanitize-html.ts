/**
 * Allowlist HTML sanitizer for staff-authored rich text (product overview,
 * category long_desc) that is rendered with dangerouslySetInnerHTML.
 *
 * No DOMPurify / sanitize-html in the dependency tree, and adding one was
 * out of scope, so this is a small dependency-free tokenizer + serializer:
 *
 *  - Only allowlisted tags are emitted; everything else is unwrapped
 *    (children kept) or, for active-content tags (script, iframe, form,
 *    svg, ...), dropped together with its contents.
 *  - Only allowlisted attributes are emitted, so on* handlers, style,
 *    class, id, srcset, formaction, xlink:href, etc. never survive.
 *  - href/src values are entity-decoded and control-character-stripped
 *    before the scheme check, so `java&#115;cript:` / `java\tscript:`
 *    style obfuscation cannot slip a javascript:/data:text/html URL past.
 *  - Text and attribute values are re-escaped on output, and emitted tags
 *    are properly nested (unclosed tags are closed, stray closers dropped),
 *    so the output cannot re-parse into a different tree in the browser
 *    (the classic mutation-XSS route).
 *
 * Applied on render (covers rows already stored) and on save (keeps new
 * payloads out of the DB and out of the admin editor's innerHTML).
 *
 * Known trade-off: inline `style` attributes are stripped, so editor
 * font/colour/alignment styling does not reach the storefront, and
 * <iframe> video embeds are removed entirely.
 */

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'div', 'span',
  'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'small',
  'ul', 'ol', 'li',
  'a', 'img',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
]);

/** Tags whose contents are active / non-text: drop the whole subtree. */
const DROP_CONTENT_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'applet',
  'form', 'button', 'select', 'textarea', 'option', 'optgroup',
  'svg', 'math', 'template', 'noscript', 'title', 'head',
  'frame', 'frameset', 'noframes', 'noembed', 'xmp', 'listing',
  'audio', 'video', 'source', 'track', 'canvas', 'map',
]);

/** Void elements among the allowed set (never pushed on the stack). */
const VOID_TAGS = new Set(['br', 'hr', 'img']);

/** Opening one of these implicitly closes an open <p>. */
const P_CLOSERS = new Set([
  'p', 'div', 'ul', 'ol', 'table', 'blockquote', 'pre', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', hellip: '\u2026',
  mdash: '\u2014', ndash: '\u2013', lsquo: '\u2018', rsquo: '\u2019',
  ldquo: '\u201c', rdquo: '\u201d', laquo: '\u00ab', raquo: '\u00bb',
  times: '\u00d7', divide: '\u00f7', deg: '\u00b0', plusmn: '\u00b1',
  middot: '\u00b7', bull: '\u2022', dagger: '\u2020', Dagger: '\u2021',
  permil: '\u2030', prime: '\u2032', Prime: '\u2033', euro: '\u20ac',
  pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', curren: '\u00a4',
  sect: '\u00a7', para: '\u00b6', micro: '\u00b5', sup1: '\u00b9',
  sup2: '\u00b2', sup3: '\u00b3', frac12: '\u00bd', frac14: '\u00bc',
  frac34: '\u00be', iexcl: '\u00a1', iquest: '\u00bf', szlig: '\u00df',
  agrave: '\u00e0', aacute: '\u00e1', acirc: '\u00e2', atilde: '\u00e3',
  auml: '\u00e4', aring: '\u00e5', aelig: '\u00e6', ccedil: '\u00e7',
  egrave: '\u00e8', eacute: '\u00e9', ecirc: '\u00ea', euml: '\u00eb',
  igrave: '\u00ec', iacute: '\u00ed', icirc: '\u00ee', iuml: '\u00ef',
  ntilde: '\u00f1', ograve: '\u00f2', oacute: '\u00f3', ocirc: '\u00f4',
  otilde: '\u00f5', ouml: '\u00f6', oslash: '\u00f8', ugrave: '\u00f9',
  uacute: '\u00fa', ucirc: '\u00fb', uuml: '\u00fc', yacute: '\u00fd',
  yuml: '\u00ff', Tab: '\t', NewLine: '\n', colon: ':', sol: '/',
  bsol: '\\', quest: '?', equals: '=', lpar: '(', rpar: ')',
  comma: ',', period: '.', semi: ';', excl: '!', dollar: '$',
  percnt: '%', ast: '*', plus: '+', hyphen: '-', lowbar: '_',
  lcub: '{', rcub: '}', lsqb: '[', rsqb: ']', verbar: '|',
  check: '\u2713', cross: '\u2717', star: '\u2605', hearts: '\u2665',
  rarr: '\u2192', larr: '\u2190', uarr: '\u2191', darr: '\u2193',
  harr: '\u2194', alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3',
  delta: '\u03b4', pi: '\u03c0', sigma: '\u03c3', omega: '\u03c9',
  infin: '\u221e', ne: '\u2260', le: '\u2264', ge: '\u2265',
  approx: '\u2248', minus: '\u2212',
};

/** Decode numeric (&#106; / &#x6a;) and the named entities above. */
function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);?/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '\ufffd';
      try {
        return String.fromCodePoint(code);
      } catch {
        return '\ufffd';
      }
    }
    // Named entities require the semicolon in our table; without it only
    // the legacy amp/lt/gt/quot set is decoded by browsers.
    const hasSemi = whole.endsWith(';');
    if (hasSemi && body in NAMED_ENTITIES) return NAMED_ENTITIES[body];
    if (!hasSemi && ['amp', 'lt', 'gt', 'quot', 'nbsp', 'copy', 'reg'].includes(body)) {
      return NAMED_ENTITIES[body];
    }
    return whole;
  });
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;');
}

/**
 * Validate a URL attribute. Returns the cleaned URL to emit, or null to
 * drop the attribute. `kind` is 'link' (a[href]) or 'image' (img[src]).
 */
function safeUrl(raw: string, kind: 'link' | 'image'): string | null {
  // Browsers strip tab/LF/CR anywhere in a URL and leading C0/space, so do
  // the same before looking at the scheme — otherwise "java\tscript:" or
  // " javascript:" would pass a naive prefix check and still execute.
  const url = decodeEntities(raw).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!url) return null;

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  if (!schemeMatch) {
    // Relative URL, fragment or query. Reject backslash forms (\/, \\,
    // /\) which browsers normalise into protocol-relative URLs.
    if (url.startsWith('\\') || /^\/\\/.test(url)) return null;
    return url;
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (kind === 'link') {
    return scheme === 'http' || scheme === 'https' || scheme === 'mailto' ? url : null;
  }
  if (scheme === 'http' || scheme === 'https') return url;
  if (scheme === 'data') {
    // Raster data URIs only: no data:text/html, and no data:image/svg+xml
    // (inert inside <img>, but there is no need to admit it).
    return /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);/i.test(url) ? url : null;
  }
  return null;
}

interface Attr {
  name: string;
  value: string;
}

function parseAttrs(source: string): Attr[] {
  const attrs: Attr[] = [];
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    attrs.push({
      name: m[1].toLowerCase(),
      value: m[2] ?? m[3] ?? m[4] ?? '',
    });
  }
  return attrs;
}

/** Build the attribute string for an allowed tag ('' when none survive). */
function renderAttrs(tag: string, attrs: Attr[]): string {
  const get = (name: string) => attrs.find((a) => a.name === name)?.value;
  const parts: string[] = [];
  const push = (name: string, value: string) => parts.push(`${name}="${escapeAttr(value)}"`);
  const pushNumber = (name: string, max: number) => {
    const raw = get(name);
    if (raw === undefined) return;
    const n = parseInt(decodeEntities(raw).trim(), 10);
    if (Number.isFinite(n) && n > 0 && n <= max) push(name, String(n));
  };

  if (tag === 'a') {
    const href = get('href');
    const safe = href !== undefined ? safeUrl(href, 'link') : null;
    if (safe) push('href', safe);
    const title = get('title');
    if (title !== undefined) push('title', decodeEntities(title));
    if (get('target')?.trim().toLowerCase() === '_blank') {
      push('target', '_blank');
      push('rel', 'noopener noreferrer');
    }
  } else if (tag === 'img') {
    const src = get('src');
    const safe = src !== undefined ? safeUrl(src, 'image') : null;
    if (safe) push('src', safe);
    const alt = get('alt');
    push('alt', alt !== undefined ? decodeEntities(alt) : '');
    const title = get('title');
    if (title !== undefined) push('title', decodeEntities(title));
    pushNumber('width', 10000);
    pushNumber('height', 10000);
  } else if (tag === 'td' || tag === 'th') {
    pushNumber('colspan', 100);
    pushNumber('rowspan', 100);
  } else if (tag === 'ol') {
    pushNumber('start', 100000);
  } else if (tag === 'li') {
    pushNumber('value', 100000);
  }
  return parts.length ? ' ' + parts.join(' ') : '';
}

/**
 * Sanitize staff-authored HTML down to the allowlist above.
 * Non-string / empty input returns ''.
 */
export function sanitizeHtml(input: unknown): string {
  if (typeof input !== 'string' || !input) return '';

  let out = '';
  const stack: string[] = [];
  let i = 0;
  const len = input.length;

  const closeThrough = (tag: string) => {
    const idx = stack.lastIndexOf(tag);
    if (idx === -1) return;
    while (stack.length > idx) out += `</${stack.pop()}>`;
  };

  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      out += escapeText(decodeEntities(input.slice(i)));
      break;
    }
    if (lt > i) out += escapeText(decodeEntities(input.slice(i, lt)));

    // Comments, doctypes, CDATA, processing instructions: drop.
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (input.startsWith('<![CDATA[', lt)) {
      const end = input.indexOf(']]>', lt + 9);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (input.startsWith('<!', lt) || input.startsWith('<?', lt)) {
      const end = input.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    const tagMatch = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(input.slice(lt, lt + 80));
    if (!tagMatch) {
      // A lone '<' that does not open a tag is literal text.
      out += '&lt;';
      i = lt + 1;
      continue;
    }
    const isClose = tagMatch[1] === '/';
    const tag = tagMatch[2].toLowerCase();

    // Find the closing '>' of this tag, respecting quoted attribute values.
    let j = lt + tagMatch[0].length;
    let quote = '';
    while (j < len) {
      const ch = input[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) {
      // Unterminated tag: the rest is not markup we can trust; drop it.
      break;
    }
    const attrSource = input.slice(lt + tagMatch[0].length, j);
    i = j + 1;

    if (isClose) {
      if (ALLOWED_TAGS.has(tag) && !VOID_TAGS.has(tag)) closeThrough(tag);
      continue;
    }

    if (DROP_CONTENT_TAGS.has(tag)) {
      // Skip to the matching close tag. A self-closing slash does not
      // close these in HTML parsing, so ignore it here too.
      const closeRe = new RegExp(`</\\s*${tag}\\s*>`, 'i');
      const rest = input.slice(i);
      const closeMatch = closeRe.exec(rest);
      i = closeMatch ? i + closeMatch.index + closeMatch[0].length : len;
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap: drop the tag itself (and its attributes), keep children.
      // Covers input, link, meta, base, font, center, unknown tags, ...
      continue;
    }

    // Implied end tags, mirroring browser parsing so output nesting is
    // exactly what the browser will build.
    if (P_CLOSERS.has(tag)) closeThrough('p');
    if (tag === 'li') {
      // Close a previous <li> in the same list.
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k] === 'li') { closeThrough('li'); break; }
        if (stack[k] === 'ul' || stack[k] === 'ol') break;
      }
    }
    if (tag === 'td' || tag === 'th' || tag === 'tr') {
      // Close an open cell/row in the *same* table (not an outer one).
      const tableIdx = stack.lastIndexOf('table');
      const inSameTable = (t: string) => stack.lastIndexOf(t) > tableIdx;
      if (inSameTable('td')) closeThrough('td');
      if (inSameTable('th')) closeThrough('th');
      if (tag === 'tr' && inSameTable('tr')) closeThrough('tr');
    }
    if (tag === 'a') closeThrough('a'); // anchors cannot nest

    out += `<${tag}${renderAttrs(tag, parseAttrs(attrSource))}>`;
    if (!VOID_TAGS.has(tag)) stack.push(tag);
  }

  while (stack.length) out += `</${stack.pop()}>`;
  return out;
}

/**
 * Save-side variant for fields that may hold plain text instead of markup
 * (product overview: the storefront renders tag-free values as plain text,
 * so escaping them here would show literal `&amp;` to shoppers). Values
 * that look like HTML get the full allowlist treatment; plain text is
 * stored as-is and escaped by React at render time.
 */
export function sanitizeHtmlIfMarkup(input: unknown): string {
  if (typeof input !== 'string' || !input) return '';
  return /<[a-z][\s\S]*>/i.test(input) ? sanitizeHtml(input) : input;
}
