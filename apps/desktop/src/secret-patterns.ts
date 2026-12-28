/**
 * What counts as a credential or private key, shared by local History and the
 * backup's pre-push scan so the two cannot drift apart.
 */

export const SECRET_FILE_PATTERNS: readonly RegExp[] = [
  /^\.env(?:\..*)?$/i,
  /^(?:\.npmrc|\.netrc|\.pypirc|\.dockerconfigjson)$/i,
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519|ecdsa_sk|ed25519_sk)|authorized_keys)$/i,
  /\.(?:pem|key|p8|p12|pfx|ppk|jks|kdbx|der|jwk)$/i,
];

/** Data files whose name says they hold credentials (local History refuses these too). */
export const CREDENTIAL_NAME_PATTERN =
  /^(?!.*\.(?:md|markdown)$)(?:credentials?|secrets?|tokens?|auth|service-account)(?:[._-].*)?(?:\.(?:json|ya?ml|toml|ini|cfg|conf|txt))?$/i;

/** Unified filename check shared by working-tree capture, local History, and pre-push scan. */
export function isSecretFileName(fileName: string): boolean {
  return CREDENTIAL_NAME_PATTERN.test(fileName) || SECRET_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

export const SECRET_CONTENT_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/,
  /PuTTY-User-Key-File-\d/,
  /\b(?:ghp|gho|ghs|ghr|ghu|github_pat)_[A-Za-z0-9_]+\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
];

const CHUNK_BYTES = 1024 * 1024;
const OVERLAP_BYTES = 4096;
const utf16leDecoder = new TextDecoder("utf-16le", { ignoreBOM: true });
const utf16beDecoder = new TextDecoder("utf-16be", { ignoreBOM: true });

function matchesAnyPattern(text: string): boolean {
  return SECRET_CONTENT_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Scan all of `bytes` across UTF-8/ASCII, UTF-16LE/BE (both even and odd
 * byte alignments), and a NUL-stripped fallback for UTF-32/interleaved markers.
 * Decoding UTF-16 properly ensures non-ASCII characters (such as Japanese text
 * adjacent to a token) stay non-word characters so `\b` boundaries still hold.
 */
export function containsSecretMarker(bytes: Uint8Array): boolean {
  for (let start = 0; start < bytes.byteLength; start += CHUNK_BYTES - OVERLAP_BYTES) {
    const chunk = Buffer.from(bytes.buffer, bytes.byteOffset + start, Math.min(CHUNK_BYTES, bytes.byteLength - start));
    const latin1 = chunk.toString("latin1");
    if (matchesAnyPattern(latin1)) return true;
    if (chunk.includes(0)) {
      for (const offset of [0, 1] as const) {
        const evenLength = (chunk.byteLength - offset) & ~1;
        if (evenLength < 2) continue;
        const aligned = chunk.subarray(offset, offset + evenLength);
        if (matchesAnyPattern(utf16leDecoder.decode(aligned))) return true;
        if (matchesAnyPattern(utf16beDecoder.decode(aligned))) return true;
      }
      if (matchesAnyPattern(latin1.replaceAll("\0", ""))) return true;
    }
    if (start + CHUNK_BYTES >= bytes.byteLength) break;
  }
  return false;
}
