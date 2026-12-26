/**
 * What counts as a credential or private key, shared by local History and the
 * backup's pre-push scan so the two cannot drift apart.
 */

export const SECRET_FILE_PATTERNS: readonly RegExp[] = [
  /^\.env(?:\..*)?$/i,
  /^(?:\.npmrc|\.netrc|\.pypirc|\.dockerconfigjson)$/i,
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|authorized_keys)$/i,
  /\.(?:pem|key|p8|p12|pfx|ppk|jks|kdbx|der)$/i,
];

/** Data files whose name says they hold credentials (local History refuses these too). */
export const CREDENTIAL_NAME_PATTERN =
  /^(?:credentials?|secrets?|tokens?|auth|service-account)(?:[._-].*)?(?:\.(?:json|ya?ml|toml|ini|cfg|conf|txt))?$/i;

export const SECRET_CONTENT_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/,
  /PuTTY-User-Key-File-\d/,
  /\b(?:ghp|gho|ghs|ghr|ghu|github_pat)_[A-Za-z0-9_]+\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
];

const CHUNK_BYTES = 1024 * 1024;
const OVERLAP_BYTES = 4096;

/**
 * Scan all of `bytes`. NUL bytes are dropped first, so ASCII markers saved as
 * UTF-16 (the Windows Notepad / PowerShell "Unicode" forms) are found too.
 */
export function containsSecretMarker(bytes: Uint8Array): boolean {
  for (let start = 0; start < bytes.byteLength; start += CHUNK_BYTES - OVERLAP_BYTES) {
    const chunk = Buffer.from(bytes.buffer, bytes.byteOffset + start, Math.min(CHUNK_BYTES, bytes.byteLength - start));
    const text = chunk.toString("latin1").replaceAll("\0", "");
    if (SECRET_CONTENT_PATTERNS.some((pattern) => pattern.test(text))) return true;
    if (start + CHUNK_BYTES >= bytes.byteLength) break;
  }
  return false;
}
