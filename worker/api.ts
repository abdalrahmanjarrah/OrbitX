import {
  callRpc,
  deleteDocument,
  getDocumentData,
  getUserFromToken,
  listDocuments,
  sendDailyReminder,
  updateUserActivity,
  upsertDocumentData,
  type AuthenticatedUser,
  type WorkerEnv,
} from "./lib/supabase";
import { isPushConfigured, sendPushNotification } from "./lib/push";
import { sweepStalePresence } from "./lib/presenceSweep";

const CORS_ALLOWED_ORIGINS = new Set([
  "https://orbitx.study",
  "https://www.orbitx.study",
  "tauri://localhost",
  "http://tauri.localhost",
]);

function corsHeaders(origin: string | null): Record<string, string> | null {
  if (!origin || !CORS_ALLOWED_ORIGINS.has(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function isAllowed(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= max) return false;
  bucket.count += 1;
  return true;
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(), payment=(), accelerometer=(), gyroscope=(), magnetometer=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://api.dicebear.com https://images.unsplash.com https://www.transparenttextures.com https://grainy-gradients.vercel.app https://raw.githubusercontent.com https://unpkg.com https://*.googleusercontent.com",
    "media-src 'self' blob: https://*.mp3quran.net https://archive.org https://assets.mixkit.co",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
    "worker-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}

async function readBody(request: Request): Promise<Record<string, any>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

async function authenticate(
  env: WorkerEnv,
  request: Request,
  body: Record<string, any>
): Promise<AuthenticatedUser | null> {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : body.token;
  if (!token) return null;

  const user = await getUserFromToken(env, token);
  if (!user) return null;
  return user;
}

async function leaveRoom(
  env: WorkerEnv,
  request: Request,
  body: Record<string, any>
): Promise<Response> {
  const { userId, roomId, userName } = body;
  if (!userId || !roomId) return jsonResponse({ error: "Missing userId or roomId" }, 400);

  const user = await authenticate(env, request, body);
  if (!user || user.uid !== userId) {
    return jsonResponse({ error: "Unauthorized: can only leave on your own behalf" }, 403);
  }

  // Membership lives in the relational rooms table, not the legacy
  // documents store: one trusted RPC removes it under a row lock, hands
  // the lead over, and writes the exit message itself.
  const leave = await callRpc<{ success?: boolean; empty?: boolean }>(env, "leave_room", {
    p_room_id: roomId,
    p_uid: userId,
    p_message: `🚀 غادر المحرك (${userName || userId}) المحطة (إغلاق التبويب/المتصفح).`,
  }).catch(() => null);

  await updateUserActivity(env, userId, "في لوحة التحكم");
  await deleteDocument(env, `rooms/${roomId}/typing/${userId}`);
  return jsonResponse({ success: true, leave });
}

async function createDailyRoom(
  env: WorkerEnv,
  request: Request,
  body: Record<string, any>
): Promise<Response> {
  const apiKey = env.DAILY_API_KEY;
  if (!apiKey) return jsonResponse({ error: "Daily.co API key is missing" }, 500);

  const user = await authenticate(env, request, body);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);
  if (!isAllowed(`daily:${user.uid}`, 10, 60 * 60 * 1000)) {
    return jsonResponse({ error: "Rate limit exceeded. Try again later." }, 429);
  }

  const response = await fetch("https://api.daily.co/v1/rooms", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      properties: { enable_chat: true, start_video_off: true, start_audio_off: false },
    }),
  });
  if (!response.ok) return jsonResponse({ error: "Failed to create voice room" }, 500);
  const data = (await response.json()) as { url: string };
  return jsonResponse({ url: data.url });
}

async function subscribeToPush(
  env: WorkerEnv,
  request: Request,
  body: Record<string, any>
): Promise<Response> {
  const user = await authenticate(env, request, body);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);
  const { uid, subscription } = body;
  if (user.uid !== uid) {
    return jsonResponse({ error: "Can only subscribe your own uid" }, 403);
  }
  if (!subscription?.endpoint || !subscription?.keys) {
    return jsonResponse({ error: "subscription is required" }, 400);
  }

  const path = `push_subscriptions/${uid}`;
  const current = (await getDocumentData(env, path)) || {};
  const existing = Array.isArray(current.subscriptions) ? current.subscriptions : [];
  const filtered = existing.filter((item: any) => item?.endpoint !== subscription.endpoint);
  await upsertDocumentData(env, path, { ...current, subscriptions: [...filtered, subscription] });
  return jsonResponse({ success: true });
}

async function unsubscribeFromPush(
  env: WorkerEnv,
  request: Request,
  body: Record<string, any>
): Promise<Response> {
  const user = await authenticate(env, request, body);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);
  const { uid, endpoint } = body;
  if (user.uid !== uid) {
    return jsonResponse({ error: "Can only unsubscribe your own uid" }, 403);
  }
  if (!endpoint) return jsonResponse({ error: "endpoint is required" }, 400);

  const path = `push_subscriptions/${uid}`;
  const current = (await getDocumentData(env, path)) || {};
  const existing = Array.isArray(current.subscriptions) ? current.subscriptions : [];
  await upsertDocumentData(env, path, {
    ...current,
    subscriptions: existing.filter((item: any) => item?.endpoint !== endpoint),
  });
  return jsonResponse({ success: true });
}

async function hasChallengeRelation(
  env: WorkerEnv,
  firstUid: string,
  secondUid: string
): Promise<boolean> {
  const challenges = await listDocuments(env, "challenges/%");
  return challenges.some(({ data }) => {
    if (data.status !== "active" && data.status !== "pending") return false;
    const involved = [data.challengerId, data.challengedId];
    return involved.includes(firstUid) && involved.includes(secondUid);
  });
}

async function sendPush(
  env: WorkerEnv,
  request: Request,
  body: Record<string, any>
): Promise<Response> {
  if (!isPushConfigured(env)) {
    return jsonResponse({ error: "Web Push not configured" }, 503);
  }
  const user = await authenticate(env, request, body);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);
  const { uid, title, url } = body;
  const messageBody = body.body || body.message || "";
  if (!uid || !title) return jsonResponse({ error: "uid and title are required" }, 400);
  if (uid !== user.uid && !(await hasChallengeRelation(env, user.uid, uid))) {
    return jsonResponse({ error: "Can only notify yourself or a challenge opponent" }, 403);
  }
  if (!isAllowed(`push:${user.uid}`, 20, 60 * 1000)) {
    return jsonResponse({ error: "Rate limit exceeded. Try again later." }, 429);
  }

  const path = `push_subscriptions/${uid}`;
  const current = (await getDocumentData(env, path)) || {};
  const subscriptions = Array.isArray(current.subscriptions) ? current.subscriptions : [];
  if (subscriptions.length === 0) return jsonResponse({ success: true, sent: 0 });

  const payload = JSON.stringify({ title, body: messageBody, url: url || "/" });
  const results = await Promise.allSettled(
    subscriptions.map(async (subscription: any) => {
      try {
        await sendPushNotification(subscription, payload, env);
      } catch (error: any) {
        if (error?.statusCode === 404 || error?.statusCode === 410) {
          await upsertDocumentData(env, path, {
            ...current,
            subscriptions: subscriptions.filter(
              (item: any) => item?.endpoint !== subscription?.endpoint
            ),
          });
        }
        throw error;
      }
    })
  );
  const sent = results.filter((result) => result.status === "fulfilled").length;
  return jsonResponse({ success: true, sent });
}

async function handleApiRoute(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if ((method === "GET" || method === "HEAD") && path === "/api/time") {
    const response = jsonResponse({ ok: true });
    // Platforms add Date automatically; set it explicitly so the clock probe
    // can read it everywhere (incl. the Node test runtime).
    response.headers.set("Date", new Date().toUTCString());
    return response;
  }
  if (method === "POST" && path === "/api/leave-room") {
    return leaveRoom(env, request, await readBody(request));
  }
  if (method === "POST" && path === "/api/create-daily-room") {
    return createDailyRoom(env, request, await readBody(request));
  }
  if (method === "POST" && path === "/api/push/subscribe") {
    return subscribeToPush(env, request, await readBody(request));
  }
  if (method === "POST" && path === "/api/push/unsubscribe") {
    return unsubscribeFromPush(env, request, await readBody(request));
  }
  if (method === "POST" && path === "/api/push/send") {
    return sendPush(env, request, await readBody(request));
  }
  if (method === "POST" && path === "/api/errors/ingest") {
    const clientIp =
      request.headers.get("CF-Connecting-IP") ||
      (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
      "unknown";
    if (!isAllowed(`errors-ingest:${clientIp}`, 120, 60 * 1000)) {
      return jsonResponse({ error: "Rate limit exceeded. Try again later." }, 429);
    }
    const raw = await request.text();
    if (raw.length > 512_000) return jsonResponse({ error: "Payload too large" }, 413);
    let body: Record<string, any> = {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") body = parsed;
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }
    if (!Array.isArray(body.errors)) return jsonResponse({ error: "errors array is required" }, 400);
    const fieldCaps: Record<string, number> = { stack: 4000, context: 2000 };
    const errors = body.errors
      .slice(0, 50)
      .filter((e: any) => e && typeof e === "object" && typeof e.id === "string" && e.id && typeof e.message === "string" && e.message)
      .map((e: any) => {
        const clean: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(e)) {
          if (typeof value === "string") clean[key] = value.slice(0, fieldCaps[key] ?? 500);
          else if (value === null || typeof value === "number" || typeof value === "boolean") clean[key] = value;
          else clean[key] = JSON.stringify(value)?.slice(0, fieldCaps[key] ?? 1000);
        }
        (clean as any).id = String(e.id).slice(0, 128);
        return clean;
      });
    if (errors.length === 0) return jsonResponse({ error: "No valid errors" }, 400);
    for (const error of errors) console.log("[OrbitX errors]", JSON.stringify(error));
    return jsonResponse({ success: true, added: errors.length });
  }
  if (method === "POST" && path === "/api/push/daily-reminder") {
    const provided = url.searchParams.get("secret") || request.headers.get("X-Cron-Secret");
    const expected = env.DAILY_REMINDER_SECRET;
    if (!expected || provided !== expected) return jsonResponse({ error: "Forbidden" }, 403);
    return jsonResponse(await sendDailyReminder(env));
  }
  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const cors = corsHeaders(request.headers.get("Origin"));
      const withCors = (response: Response): Response => {
        if (!cors) return response;
        const headers = new Headers(response.headers);
        for (const [key, value] of Object.entries(cors)) headers.set(key, value);
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      };
      if (request.method.toUpperCase() === "OPTIONS" && cors) {
        return new Response(null, { status: 204, headers: cors });
      }
      try {
        return withCors(await handleApiRoute(request, env));
      } catch (error: any) {
        console.error("[OrbitX API]", error);
        return withCors(jsonResponse({ error: error?.message || "Internal server error" }, 500));
      }
    }
    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
    return new Response(assetResponse.body, { status: assetResponse.status, headers });
  },

  async scheduled(controller: { cron?: string }, env: WorkerEnv, context: { waitUntil(promise: Promise<unknown>): void }) {
    // One handler, two schedules (see wrangler.jsonc crons).
    if (controller?.cron === "*/5 * * * *") {
      context.waitUntil(sweepStalePresence(env));
      return;
    }
    context.waitUntil(sendDailyReminder(env));
  },
};
