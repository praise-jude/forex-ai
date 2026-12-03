/** The token from an `Authorization: Bearer <token>` header, or null for anything else. The operator's
 * own `Authorization: Basic ...` header is never mistaken for a customer token. A separate file with no
 * database imports so it can be tested (and reused) without a database connection. */
export function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+([0-9a-f]{64})$/i.exec(header.trim());
  return match ? match[1] : null;
}
