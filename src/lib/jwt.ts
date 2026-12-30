import { decodeJwt } from "jose";

export interface TokenClaims {
  sub: string;
  kind: "access" | "refresh";
  exp: number;
  iat: number;
}

/** Local decode, no signature check — good enough for "is there a token and
 *  has it obviously expired" UI decisions; every real data request still
 *  gets cryptographically verified server-side by the API itself. */
export function decodeTokenUnsafe(token: string): TokenClaims | null {
  try {
    return decodeJwt(token) as unknown as TokenClaims;
  } catch {
    return null;
  }
}

export function isExpired(claims: TokenClaims, skewSeconds = 10): boolean {
  return claims.exp * 1000 <= Date.now() + skewSeconds * 1000;
}
