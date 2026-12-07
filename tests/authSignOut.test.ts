import { describe, it, expect, beforeEach } from "vitest";
import { clearSupabaseAuthStorage } from "../src/supabaseAuth";

describe("clearSupabaseAuthStorage (guaranteed logout fallback)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("removes supabase auth session keys but keeps unrelated data", () => {
    localStorage.setItem("sb-abcdefghij-auth-token", JSON.stringify({ access_token: "x" }));
    localStorage.setItem("supabase.auth.token", JSON.stringify({ access_token: "y" }));
    localStorage.setItem("orbitx_quran_position_v1", "42");
    localStorage.setItem("readGlobalNotifs", "[]");

    clearSupabaseAuthStorage();

    expect(localStorage.getItem("sb-abcdefghij-auth-token")).toBeNull();
    expect(localStorage.getItem("supabase.auth.token")).toBeNull();
    expect(localStorage.getItem("orbitx_quran_position_v1")).toBe("42");
    expect(localStorage.getItem("readGlobalNotifs")).toBe("[]");
  });

  it("is a no-op when no auth keys exist", () => {
    localStorage.setItem("keep-me", "1");
    expect(() => clearSupabaseAuthStorage()).not.toThrow();
    expect(localStorage.getItem("keep-me")).toBe("1");
  });
});
