import { sendPushNotification, isPushConfigured, type PushSubscriptionRecord } from "./push";

export interface WorkerEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  VITE_SUPABASE_ANON_KEY: string;
  DAILY_API_KEY?: string;
  DAILY_REMINDER_SECRET?: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT?: string;
  DAILY_REMINDER_HOUR?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface DocumentRow {
  path: string;
  collection: string;
  id: string;
  data: Record<string, unknown>;
  updated_at?: string;
}

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  name: string;
  picture: string;
}

function restUrl(env: WorkerEnv, path: string): string {
  return `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`;
}

function adminHeaders(env: WorkerEnv): HeadersInit {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
  };
}

export async function supabaseFetch(
  env: WorkerEnv,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const response = await fetch(restUrl(env, path), {
    ...init,
    headers: { ...adminHeaders(env), ...(init.headers || {}) },
  });
  if (!response.ok) {
    throw new Error(`Supabase request failed: ${response.status} ${await response.text()}`);
  }
  return response;
}

export async function getUserFromToken(
  env: WorkerEnv,
  token: string
): Promise<AuthenticatedUser | null> {
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
    headers: {
      apikey: env.VITE_SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) return null;
  const user = (await response.json()) as {
    id: string;
    email?: string;
    user_metadata?: { full_name?: string; name?: string; avatar_url?: string };
  };
  if (!user.id) return null;
  return {
    uid: user.id,
    email: user.email,
    name: user.user_metadata?.full_name || user.user_metadata?.name || "رائد فضاء",
    picture: user.user_metadata?.avatar_url || "",
  };
}

export async function getDocumentData(
  env: WorkerEnv,
  path: string
): Promise<Record<string, unknown> | null> {
  const response = await supabaseFetch(
    env,
    `documents?select=data&path=eq.${encodeURIComponent(path)}&limit=1`
  );
  const rows = (await response.json()) as Array<{ data: Record<string, unknown> }>;
  return rows[0]?.data || null;
}

export async function upsertDocumentData(
  env: WorkerEnv,
  path: string,
  data: Record<string, unknown>
): Promise<void> {
  const parts = path.split("/");
  const row: DocumentRow = {
    path,
    collection: parts[parts.length - 2] || "system",
    id: parts[parts.length - 1],
    data,
    updated_at: new Date().toISOString(),
  };
  await supabaseFetch(env, "documents?on_conflict=path", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(row),
  });
}

export async function insertDocument(
  env: WorkerEnv,
  collection: string,
  data: Record<string, unknown>
): Promise<void> {
  const id = crypto.randomUUID();
  const collectionName = collection.split("/").pop() || collection;
  const docPath = `${collection}/${id}`;
  const row: DocumentRow = {
    path: docPath,
    collection: collectionName,
    id,
    data,
    updated_at: new Date().toISOString(),
  };
  await supabaseFetch(env, "documents", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(row),
  });
}

export async function deleteDocument(env: WorkerEnv, path: string): Promise<void> {
  await supabaseFetch(env, `documents?path=eq.${encodeURIComponent(path)}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
}

export async function listDocuments(
  env: WorkerEnv,
  pathPattern: string
): Promise<Array<{ path: string; data: Record<string, unknown> }>> {
  const response = await supabaseFetch(
    env,
    `documents?select=path,data&path=like.${encodeURIComponent(pathPattern)}`
  );
  return (await response.json()) as Array<{ path: string; data: Record<string, unknown> }>;
}

export function listSubscriptionsFromRows(
  rows: Array<{ data: Record<string, unknown> }>
): PushSubscriptionRecord[] {
  const subscriptions: PushSubscriptionRecord[] = [];
  for (const row of rows) {
    const candidates = row.data?.subscriptions;
    if (!Array.isArray(candidates)) continue;
    for (const candidate of candidates) {
      const subscription = candidate as PushSubscriptionRecord;
      if (subscription?.endpoint && subscription?.keys?.p256dh && subscription?.keys?.auth) {
        subscriptions.push(subscription);
      }
    }
  }
  return subscriptions;
}

export async function getAllPushSubscriptions(
  env: WorkerEnv
): Promise<PushSubscriptionRecord[]> {
  return listSubscriptionsFromRows(await listDocuments(env, "push_subscriptions/%"));
}

function pushConfig(env: WorkerEnv) {
  return {
    VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: env.VAPID_SUBJECT,
  };
}

export async function sendDailyReminder(
  env: WorkerEnv
): Promise<{ sent: number; skipped: boolean }> {
  if (!isPushConfigured(pushConfig(env))) return { sent: 0, skipped: true };

  const today = new Date().toISOString().split("T")[0];
  const state = await getDocumentData(env, "system/daily_reminder");
  if (state?.lastSentDate === today) return { sent: 0, skipped: true };

  const subscriptions = await getAllPushSubscriptions(env);
  if (subscriptions.length === 0) return { sent: 0, skipped: true };

  const payload = JSON.stringify({
    title: "🚀 OrbitX — وقت الرحلة اليومية!",
    body: "زملاؤك عم يبدؤوا جلسات تركيز. افتح الموقع ولا تخسر سلسلتك 🔥",
    url: "/",
  });
  const results = await Promise.allSettled(
    subscriptions.map((subscription) =>
      sendPushNotification(subscription, payload, pushConfig(env))
    )
  );
  const sent = results.filter((result) => result.status === "fulfilled").length;
  await upsertDocumentData(env, "system/daily_reminder", {
    lastSentDate: today,
    sentAt: new Date().toISOString(),
    sent,
  });
  return { sent, skipped: false };
}

/** Call a Postgres RPC with the service role (server-side only). */
export async function callRpc<T = unknown>(
  env: WorkerEnv,
  fn: string,
  args: Record<string, unknown>
): Promise<T | null> {
  const response = await supabaseFetch(env, `rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  return (await response.json().catch(() => null)) as T | null;
}

/** Best-effort activity label update on the relational users row. */
export async function updateUserActivity(
  env: WorkerEnv,
  uid: string,
  activity: string
): Promise<void> {
  await supabaseFetch(env, `users?uid=eq.${encodeURIComponent(uid)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ currentactivity: activity }),
  }).catch(() => {});
}
