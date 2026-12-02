import { base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from "./encoding";

export interface SupabaseJwtPayload {
  sub: string;
  email?: string;
  user_metadata?: { full_name?: string; name?: string; avatar_url?: string };
  exp?: number;
}

export async function verifySupabaseJwt(
  token: string,
  anonKey: string
): Promise<SupabaseJwtPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || !anonKey) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    if (header.alg !== "HS256") return null;

    const key = await crypto.subtle.importKey(
      "raw",
      utf8ToBytes(anonKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signature = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(parts[2]),
      utf8ToBytes(`${parts[0]}.${parts[1]}`)
    );
    if (!signature) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(parts[1]))
    ) as SupabaseJwtPayload;
    if (payload.exp && Date.now() / 1000 > payload.exp) return null;
    return payload.sub ? payload : null;
  } catch {
    return null;
  }
}

export function signHmacToken(message: string, secret: string): Promise<string> {
  return crypto.subtle
    .importKey("raw", utf8ToBytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    .then((key) =>
      crypto.subtle.sign("HMAC", key, utf8ToBytes(message)).then((signature) =>
        bytesToBase64Url(signature)
      )
    );
}
