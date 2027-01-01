import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBase, apiUrl } from "../src/lib/apiBase";

describe("apiUrl", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("stays relative when no base is set (web behavior unchanged)", () => {
    expect(apiBase()).toBe("");
    expect(apiUrl("/api/x")).toBe("/api/x");
    expect(apiUrl("/")).toBe("/");
  });
  it("prefixes the desktop API base and normalizes slashes", () => {
    vi.stubEnv("VITE_API_BASE", "https://orbitx.study/");
    expect(apiUrl("/api/x")).toBe("https://orbitx.study/api/x");
    expect(apiUrl("/")).toBe("https://orbitx.study/");
    expect(apiUrl("api/x")).toBe("https://orbitx.study/api/x");
  });
});
