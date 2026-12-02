import { base64UrlToBytes, bytesToBase64Url, concatBytes, utf8ToBytes } from "./encoding";

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: PushSubscriptionKeys;
}

export interface PushConfig {
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT?: string;
}

async function deriveHkdfKeyBits(
  inputKeyMaterial: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  lengthBytes: number
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", inputKeyMaterial, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

function encodeDerInteger(unsigned: Uint8Array): Uint8Array {
  let start = 0;
  while (start < unsigned.length - 1 && unsigned[start] === 0) start += 1;
  let value = unsigned.slice(start);
  if (value[0] & 0x80) value = concatBytes(new Uint8Array([0x00]), value);
  return concatBytes(new Uint8Array([0x02, value.length]), value);
}

function ecdsaSignatureToDer(rawSignature: Uint8Array): Uint8Array {
  if (rawSignature.length !== 64) throw new Error("Unexpected ECDSA signature length");
  const body = concatBytes(
    encodeDerInteger(rawSignature.slice(0, 32)),
    encodeDerInteger(rawSignature.slice(32))
  );
  return concatBytes(new Uint8Array([0x30, body.length]), body);
}

async function createVapidAuthorization(
  audience: string,
  config: PushConfig
): Promise<string> {
  if (!config.VAPID_PRIVATE_KEY || !config.VAPID_PUBLIC_KEY) {
    throw new Error("VAPID keys are missing");
  }

  const header = bytesToBase64Url(
    utf8ToBytes(JSON.stringify({ alg: "ES256", typ: "JWT" }))
  );
  const payload = bytesToBase64Url(
    utf8ToBytes(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: config.VAPID_SUBJECT || "mailto:orbitx@example.com",
      })
    )
  );
  const unsignedToken = `${header}.${payload}`;

  const publicKeyBytes = base64UrlToBytes(config.VAPID_PUBLIC_KEY);
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: bytesToBase64Url(publicKeyBytes.slice(1, 33)),
      y: bytesToBase64Url(publicKeyBytes.slice(33, 65)),
      d: config.VAPID_PRIVATE_KEY,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const rawSignature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      utf8ToBytes(unsignedToken)
    )
  );
  const token = `${unsignedToken}.${bytesToBase64Url(ecdsaSignatureToDer(rawSignature))}`;
  return `vapid t=${token}, k=${config.VAPID_PUBLIC_KEY}`;
}

async function encryptPushPayload(
  payload: string,
  keys: PushSubscriptionKeys
): Promise<Uint8Array> {
  const userPublicKey = base64UrlToBytes(keys.p256dh);
  const authSecret = base64UrlToBytes(keys.auth);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const localKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"]
  );
  const localPublicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", localKeyPair.publicKey)
  );
  const importedUserKey = await crypto.subtle.importKey(
    "raw",
    userPublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: importedUserKey },
      localKeyPair.privateKey,
      256
    )
  );

  const keyInfo = concatBytes(
    utf8ToBytes("WebPush: info\0"),
    userPublicKey,
    localPublicKey
  );
  const inputKey = await deriveHkdfKeyBits(sharedSecret, authSecret, keyInfo, 32);
  const contentEncryptionKey = await deriveHkdfKeyBits(
    inputKey,
    salt,
    utf8ToBytes("Content-Encoding: aes128gcm\0"),
    16
  );
  const baseNonce = await deriveHkdfKeyBits(
    inputKey,
    salt,
    utf8ToBytes("Content-Encoding: nonce\0"),
    12
  );

  const aesKey = await crypto.subtle.importKey(
    "raw",
    contentEncryptionKey,
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );
  const plaintext = concatBytes(new Uint8Array([0x02]), utf8ToBytes(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: baseNonce }, aesKey, plaintext)
  );

  const recordHeader = concatBytes(
    salt,
    new Uint8Array([0x00, 0x00, 0x10, 0x00]),
    new Uint8Array([localPublicKey.length]),
    localPublicKey
  );
  return concatBytes(recordHeader, ciphertext);
}

export async function sendPushNotification(
  subscription: PushSubscriptionRecord,
  payload: string,
  config: PushConfig
): Promise<number> {
  const endpoint = new URL(subscription.endpoint);
  const authorization = await createVapidAuthorization(
    `${endpoint.protocol}//${endpoint.host}`,
    config
  );
  const body = await encryptPushPayload(payload, subscription.keys);
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/octet-stream",
      "Content-Encoding": "aes128gcm",
      TTL: "86400",
      Urgency: "normal",
    },
    body,
  });

  if (!response.ok) {
    const error = new Error(`Web Push failed with status ${response.status}`) as Error & {
      statusCode: number;
    };
    error.statusCode = response.status;
    throw error;
  }
  return response.status;
}

export function isPushConfigured(config: PushConfig): boolean {
  return Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
}
