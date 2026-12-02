import {
  createDecipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  verify,
  webcrypto,
  type KeyObject,
} from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { base64UrlToBytes } from "../worker/lib/encoding";
import {
  isPushConfigured,
  sendPushNotification,
  type PushConfig,
  type PushSubscriptionRecord,
} from "../worker/lib/push";

interface TestKeyPair {
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicBytes: Uint8Array;
}

function createP256KeyPair(): TestKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicJwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const publicBytes = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(publicJwk.x, "base64url"),
    Buffer.from(publicJwk.y, "base64url"),
  ]);

  return { privateKey, publicKey, publicBytes: new Uint8Array(publicBytes) };
}

function publicKeyFromUncompressed(bytes: Uint8Array): KeyObject {
  const point = Buffer.from(bytes);
  return createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
}

function decodeJsonPart(part: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part))) as Record<string, unknown>;
}

function createSubscription(pair: TestKeyPair, auth: Buffer): PushSubscriptionRecord {
  return {
    endpoint: "https://push.example/subscription/1",
    keys: {
      p256dh: Buffer.from(pair.publicBytes).toString("base64url"),
      auth: auth.toString("base64url"),
    },
  };
}

describe("Web Push في Worker", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("يوقّع VAPID ويشفّر الحمولة بشكل صحيح", async () => {
    const vapid = createP256KeyPair();
    const subscriber = createP256KeyPair();
    const auth = randomBytes(16);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    vi.stubGlobal("fetch", fetchMock);

    const vapidPublicKey = Buffer.from(vapid.publicBytes).toString("base64url");
    const vapidPrivateJwk = vapid.privateKey.export({ format: "jwk" }) as { d: string };
    const config: PushConfig = {
      VAPID_PUBLIC_KEY: vapidPublicKey,
      VAPID_PRIVATE_KEY: vapidPrivateJwk.d,
      VAPID_SUBJECT: "mailto:test@orbitx.study",
    };
    const payload = JSON.stringify({ title: "OrbitX", body: "وقت الرحلة!", url: "/" });

    await sendPushNotification(createSubscription(subscriber, auth), payload, config);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(endpoint).toBe("https://push.example/subscription/1");
    expect(init.method).toBe("POST");

    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers["Content-Type"]).toBe("application/octet-stream");

    const authorization = headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(authorization).not.toBeNull();
    const [, jwt, publicKey] = authorization as RegExpMatchArray;
    expect(publicKey).toBe(vapidPublicKey);

    const [encodedHeader, encodedClaims, encodedSignature] = jwt.split(".");
    expect(decodeJsonPart(encodedHeader)).toEqual({ alg: "ES256", typ: "JWT" });
    const claims = decodeJsonPart(encodedClaims);
    expect(claims.aud).toBe("https://push.example");
    expect(claims.sub).toBe("mailto:test@orbitx.study");

    const signatureIsValid = verify(
      "sha256",
      Buffer.from(`${encodedHeader}.${encodedClaims}`),
      { key: vapid.publicKey, dsaEncoding: "der" },
      Buffer.from(encodedSignature, "base64url")
    );
    expect(signatureIsValid).toBe(true);

    const body = init.body as Uint8Array;
    const salt = body.subarray(0, 16);
    const keyIdLength = body[20];
    const localPublicKey = body.subarray(21, 21 + keyIdLength);
    const ciphertext = body.subarray(21 + keyIdLength);

    const sharedSecret = Buffer.from(
      diffieHellman({
        privateKey: subscriber.privateKey,
        publicKey: publicKeyFromUncompressed(localPublicKey),
      })
    );
    const keyInfo = Buffer.concat([
      Buffer.from("WebPush: info\0"),
      Buffer.from(subscriber.publicBytes),
      Buffer.from(localPublicKey),
    ]);
    const inputKey = Buffer.from(hkdfSync("sha256", sharedSecret, auth, keyInfo, 32));
    const contentEncryptionKey = Buffer.from(
      hkdfSync("sha256", inputKey, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16)
    );
    const nonce = Buffer.from(
      hkdfSync("sha256", inputKey, salt, Buffer.from("Content-Encoding: nonce\0"), 12)
    );

    const decipher = createDecipheriv("aes-128-gcm", contentEncryptionKey, nonce);
    decipher.setAuthTag(Buffer.from(ciphertext.subarray(ciphertext.length - 16)));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertext.subarray(0, ciphertext.length - 16))),
      decipher.final(),
    ]);

    expect(plaintext[0]).toBe(2);
    expect(JSON.parse(plaintext.subarray(1).toString("utf8"))).toEqual(JSON.parse(payload));
  });

  it("يرفض الإرسال إذا ما فيه مفاتيح VAPID", async () => {
    const config: PushConfig = { VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "" };
    const subscription = createSubscription(createP256KeyPair(), randomBytes(16));

    expect(isPushConfigured(config)).toBe(false);
    await expect(sendPushNotification(subscription, "{}", config)).rejects.toThrow(
      "VAPID keys are missing"
    );
  });
});
