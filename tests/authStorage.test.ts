import { describe, it, expect } from "vitest";
import {
  readAuthSession,
  shouldIgnoreStoredSession,
  isAnonymousStoredSession,
  legacyAuthStorageKeyForUrl,
  accessTokenProjectRef,
  projectRefFromSupabaseUrl,
} from "../src/lib/authStorage";

const CURRENT_KEY = "supabase.auth.token";
const LEGACY_KEY = "sb-abcdefghijklmnop-auth-token";
const OTHER_PROJECT_KEY = "sb-zyxwvutsrqponmlk-auth-token";

const storageFrom = (entries: Record<string, string>) => ({
  getItem: (key: string) => entries[key] ?? null,
});

const storedSession = (id: string, anonymous: boolean) =>
  JSON.stringify({
    access_token: "header.payload.signature",
    refresh_token: "refresh-token",
    user: {
      id,
      is_anonymous: anonymous,
      app_metadata: { provider: anonymous ? "anonymous" : "google" },
    },
  });

const base64Url = (value: string) =>
  Buffer.from(value, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const jwtWithRef = (ref: string) =>
  `${base64Url(JSON.stringify({ alg: "HS256" }))}.${base64Url(
    JSON.stringify({ ref, sub: "real-user", role: "authenticated" }),
  )}.${base64Url("signature")}`;

// Older GoTrue tokens have no ref claim, only an issuer URL.
const jwtWithIss = (ref: string) =>
  `${base64Url(JSON.stringify({ alg: "HS256" }))}.${base64Url(
    JSON.stringify({ iss: `https://${ref}.supabase.co/auth/v1`, sub: "real-user", role: "authenticated" }),
  )}.${base64Url("signature")}`;

const storedSessionForProject = (id: string, ref: string) =>
  JSON.stringify({
    access_token: jwtWithRef(ref),
    refresh_token: "refresh-token",
    user: { id, is_anonymous: false, app_metadata: { provider: "google" } },
  });

describe("readAuthSession", () => {
  it("reads the session from the key the auth client actually writes", () => {
    const storage = storageFrom({ [CURRENT_KEY]: storedSession("real-user", false) });

    const session = readAuthSession({ currentKey: CURRENT_KEY, storage });

    expect(session?.user?.id).toBe("real-user");
  });

  it("returns null when no session is stored", () => {
    const session = readAuthSession({ currentKey: CURRENT_KEY, storage: storageFrom({}) });

    expect(session).toBeNull();
  });

  it("no longer resurrects an anonymous session left in the legacy key", () => {
    const storage = storageFrom({ [LEGACY_KEY]: storedSession("old-guest", true) });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      legacyKey: LEGACY_KEY,
      storage,
    });

    expect(session).toBeNull();
  });

  it("migrates a real session from the legacy key when the current key is empty", () => {
    const storage = storageFrom({ [LEGACY_KEY]: storedSession("real-user", false) });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      legacyKey: LEGACY_KEY,
      storage,
    });

    expect(session?.user?.id).toBe("real-user");
  });

  it("ignores a legacy key that belongs to another Supabase project", () => {
    const storage = storageFrom({ [OTHER_PROJECT_KEY]: storedSession("other-user", false) });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      legacyKey: LEGACY_KEY,
      storage,
    });

    expect(session).toBeNull();
  });

  it("prefers the current key over the legacy one", () => {
    const storage = storageFrom({
      [CURRENT_KEY]: storedSession("current-user", false),
      [LEGACY_KEY]: storedSession("legacy-user", false),
    });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      legacyKey: LEGACY_KEY,
      storage,
    });

    expect(session?.user?.id).toBe("current-user");
  });

  it("rejects corrupt JSON and incomplete sessions", () => {
    expect(
      readAuthSession({ currentKey: CURRENT_KEY, storage: storageFrom({ [CURRENT_KEY]: "{oops" }) }),
    ).toBeNull();
    expect(
      readAuthSession({
        currentKey: CURRENT_KEY,
        storage: storageFrom({
          [CURRENT_KEY]: JSON.stringify({ access_token: "a", user: { id: "x" } }),
        }),
      }),
    ).toBeNull();
  });
});

describe("isAnonymousStoredSession", () => {
  it("detects the anonymous flag and the anonymous provider", () => {
    expect(
      isAnonymousStoredSession({
        access_token: "a",
        refresh_token: "r",
        user: { id: "u", is_anonymous: true },
      }),
    ).toBe(true);
    expect(
      isAnonymousStoredSession({
        access_token: "a",
        refresh_token: "r",
        user: { id: "u", app_metadata: { provider: "anonymous" } },
      }),
    ).toBe(true);
    expect(
      isAnonymousStoredSession({
        access_token: "a",
        refresh_token: "r",
        user: { id: "u", is_anonymous: false, app_metadata: { provider: "google" } },
      }),
    ).toBe(false);
  });
});

describe("shouldIgnoreStoredSession", () => {
  const guest = {
    access_token: "a",
    refresh_token: "r",
    user: { id: "guest", is_anonymous: true },
  };
  const real = {
    access_token: "a",
    refresh_token: "r",
    user: { id: "real", is_anonymous: false },
  };

  it("blocks a stored guest from replacing a signed-in user", () => {
    expect(shouldIgnoreStoredSession(guest, { uid: "real", isAnonymous: false })).toBe(true);
  });

  it("allows a guest session when the current user is already a guest or signed out", () => {
    expect(shouldIgnoreStoredSession(guest, { uid: "guest", isAnonymous: true })).toBe(false);
    expect(shouldIgnoreStoredSession(guest, null)).toBe(false);
  });

  it("never blocks a real stored session", () => {
    expect(shouldIgnoreStoredSession(real, { uid: "real", isAnonymous: false })).toBe(false);
  });
});

describe("legacyAuthStorageKeyForUrl", () => {
  it("builds the sb-<project-ref>-auth-token key", () => {
    expect(legacyAuthStorageKeyForUrl("https://abcdefghijklmnop.supabase.co")).toBe(
      "sb-abcdefghijklmnop-auth-token",
    );
  });

  it("returns null for missing or invalid URLs", () => {
    expect(legacyAuthStorageKeyForUrl("")).toBeNull();
    expect(legacyAuthStorageKeyForUrl("not a url")).toBeNull();
  });
});

describe("project ref guard", () => {
  const CURRENT_REF = "uqlamxmivxkrbduajghp";
  const OLD_REF = "oqkwqsivajswzjvwnnvn";

  it("rejects a current-key session issued by another project", () => {
    const storage = storageFrom({
      [CURRENT_KEY]: storedSessionForProject("real-user", OLD_REF),
    });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      storage,
      expectedProjectRef: CURRENT_REF,
    });

    expect(session).toBeNull();
  });

  it("accepts a current-key session issued by this project", () => {
    const storage = storageFrom({
      [CURRENT_KEY]: storedSessionForProject("real-user", CURRENT_REF),
    });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      storage,
      expectedProjectRef: CURRENT_REF,
    });

    expect(session?.user?.id).toBe("real-user");
  });

  it("accepts a token without a ref claim instead of inventing a mismatch", () => {
    const storage = storageFrom({ [CURRENT_KEY]: storedSession("real-user", false) });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      storage,
      expectedProjectRef: CURRENT_REF,
    });

    expect(session?.user?.id).toBe("real-user");
  });

  it("rejects a session whose issuer names another project (no ref claim)", () => {
    const storage = storageFrom({
      [CURRENT_KEY]: JSON.stringify({
        access_token: jwtWithIss(OLD_REF),
        refresh_token: "refresh-token",
        user: { id: "real-user", is_anonymous: false, app_metadata: { provider: "google" } },
      }),
    });

    const session = readAuthSession({
      currentKey: CURRENT_KEY,
      storage,
      expectedProjectRef: CURRENT_REF,
    });

    expect(session).toBeNull();
  });

  it("decodes the ref claim and tolerates garbage tokens", () => {
    expect(accessTokenProjectRef(jwtWithRef(OLD_REF))).toBe(OLD_REF);
    expect(accessTokenProjectRef(jwtWithIss(OLD_REF))).toBe(OLD_REF);
    expect(accessTokenProjectRef("header.payload.signature")).toBeNull();
    expect(accessTokenProjectRef("")).toBeNull();
    expect(accessTokenProjectRef("onlyonesegment")).toBeNull();
  });

  it("extracts the project ref from a Supabase URL", () => {
    expect(projectRefFromSupabaseUrl(`https://${CURRENT_REF}.supabase.co`)).toBe(CURRENT_REF);
    expect(projectRefFromSupabaseUrl("")).toBeNull();
    expect(projectRefFromSupabaseUrl("not a url")).toBeNull();
  });
});
