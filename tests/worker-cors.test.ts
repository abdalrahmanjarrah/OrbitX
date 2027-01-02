import { describe, expect, it } from "vitest";
import worker from "../worker/api";
import type { WorkerEnv } from "../worker/lib/supabase";

const env = {} as WorkerEnv;
const ORIGINS = ["https://orbitx.study", "https://www.orbitx.study", "tauri://localhost", "http://tauri.localhost"];

describe("API CORS", () => {
  it.each(ORIGINS)("preflight OPTIONS answers 204 for %s", async (origin) => {
    const res = await worker.fetch(
      new Request("https://orbitx.study/api/errors/ingest", {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
      }),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Content-Type");
  });

  it("refuses preflight for an unknown origin", async () => {
    const res = await worker.fetch(
      new Request("https://orbitx.study/api/x", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }),
      env,
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("carries CORS on error-path responses", async () => {
    const res = await worker.fetch(
      new Request("https://orbitx.study/api/errors/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "tauri://localhost" },
        body: "not-json",
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("tauri://localhost");
  });

  it("adds ACAO to real API responses only for allowed origins", async () => {
    const post = (origin: string | null) =>
      worker.fetch(
        new Request("https://orbitx.study/api/errors/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
          body: JSON.stringify({ errors: [{ id: "e1", message: "boom" }] }),
        }),
        env,
      );
    const allowed = await post("tauri://localhost");
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("tauri://localhost");
    const denied = await post("https://evil.example");
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const web = await post("https://orbitx.study");
    expect(web.headers.get("Access-Control-Allow-Origin")).toBe("https://orbitx.study");
  });

  it("serves /api/time with CORS and a Date header for the clock probe", async () => {
    const res = await worker.fetch(
      new Request("https://orbitx.study/api/time", {
        method: "GET",
        headers: { Origin: "tauri://localhost" },
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("tauri://localhost");
    expect(res.headers.get("Date")).toBeTruthy();
  });
});
