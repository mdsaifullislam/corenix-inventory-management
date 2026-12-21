/**
 * Edge-compatible JWT verification (HS256) using WebCrypto.
 *
 * Tokens are issued server-side by `signToken` in src/lib/auth.ts via
 * `jsonwebtoken` (HS256, `exp` always set). Middleware runs on the edge
 * runtime where `jsonwebtoken` (Node crypto) is unavailable, and `jose`
 * is not a dependency — so verification is done manually here.
 *
 * This module must stay dependency-free and use only Web APIs
 * (crypto.subtle, atob, TextEncoder) so it works in middleware.
 *
 * Returns the payload only if ALL of these hold, otherwise null:
 *  - three base64url segments, header alg is exactly "HS256"
 *    (rejects alg=none and algorithm-confusion tokens)
 *  - HMAC-SHA256 signature over "<header>.<payload>" verifies against
 *    the secret (crypto.subtle.verify, constant-time)
 *  - `exp` is present and in the future; `nbf`, if present, has passed
 */

function base64UrlToBytes(segment: string): Uint8Array | null {
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function base64UrlToJson(segment: string): Record<string, unknown> | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// Cache the imported key per secret so middleware doesn't re-import on
// every request. In practice there is exactly one secret.
let cachedKey: { secret: string; key: Promise<CryptoKey> } | null = null;

function importKey(secret: string): Promise<CryptoKey> {
  if (!cachedKey || cachedKey.secret !== secret) {
    cachedKey = {
      secret,
      key: crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify']
      ),
    };
  }
  return cachedKey.key;
}

export async function verifyJwtHs256<T extends Record<string, unknown>>(
  token: string,
  secret: string
): Promise<T | null> {
  // Fail closed: no secret configured means nothing verifies.
  if (!token || !secret) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, signatureSeg] = parts;
  if (!headerSeg || !payloadSeg || !signatureSeg) return null;

  const header = base64UrlToJson(headerSeg);
  if (!header) return null;
  if (header.alg !== 'HS256') return null;
  if (header.typ !== undefined && header.typ !== 'JWT') return null;
  // We implement no JOSE extensions; reject tokens that require any.
  if (header.crit !== undefined) return null;

  const signature = base64UrlToBytes(signatureSeg);
  if (!signature || signature.length === 0) return null;

  let signatureValid = false;
  try {
    const key = await importKey(secret);
    signatureValid = await crypto.subtle.verify(
      'HMAC',
      key,
      signature as BufferSource,
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`)
    );
  } catch {
    return null;
  }
  if (!signatureValid) return null;

  // Only trust the payload after the signature checks out.
  const payload = base64UrlToJson(payloadSeg);
  if (!payload) return null;

  const nowSeconds = Math.floor(Date.now() / 1000);
  // signToken always sets exp; a token without one is not one of ours.
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > nowSeconds) return null;

  return payload as T;
}
