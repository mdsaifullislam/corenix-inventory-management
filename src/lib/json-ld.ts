/**
 * Serialize a JSON-LD object for inline <script type="application/ld+json">.
 *
 * Plain JSON.stringify does not escape `<`, so a stored name/description
 * containing `</script><script>…` would break out of the ld+json block and
 * execute. Escaping <, > and & as \uXXXX keeps the JSON semantically
 * identical (parsers decode them) while making `</script>` impossible.
 * U+2028/U+2029 are escaped too for older JS-string contexts.
 */
export function safeJsonLdStringify(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
