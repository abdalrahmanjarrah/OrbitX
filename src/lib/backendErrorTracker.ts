// backendErrorTracker.ts — نظام تعقب أخطاء الباك ايند (server-side errors)
//
// يلتقط أي خطأ يقع داخل السيرفر (routes, Supabase/Firebase, Daily, Push, ...)
// ويكتبه في ملف دائم: errors/backend.jsonl + errors/latest-backend.json
// حتى يتمكن مساعد الكود من قراءته في بداية كل جلسة — مثل errors/errors.jsonl للمتصفح.
//
// الاستخدام:
//   import { trackBackendError, initBackendErrorTracker } from "./backendErrorTracker";
//   trackBackendError("/api/validate-xp", error);
//
// لا يكسر السيرفر أبداً: كل الأخطاء الداخلية مقبوضة.

import fs from "fs";
import path from "path";
import crypto from "crypto";

const ERROR_DIR = path.join(process.cwd(), "errors");
const BACKEND_LOG = path.join(ERROR_DIR, "backend.jsonl");
const BACKEND_LATEST = path.join(ERROR_DIR, "latest-backend.json");

const MAX_LINES = 5000;      // حد أقصى لسجل الباك ايند
const MAX_LATEST = 20;       // آخر 20 خطأ للتشخيص السريع
const LOG_MAX_BYTES = 1024 * 1024; // 1MB

// ارتفاع حدي لتوحيد التكرارات: نفس source+message خلال نافذة = يُجمَّع في واحد
const dedupe = new Map<string, { count: number; lastAt: number }>();
const DEDUPE_WINDOW_MS = 10 * 60 * 1000; // 10 دقائق

// حد زمني لكل مصدر — يمنع إغراق الملف بنفس الخطأ آلاف المرات
const rateLimits = new Map<string, { windowStart: number; count: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // دقيقة واحدة
const RATE_LIMIT_PER_WINDOW = 20;       // 20 خطأ كحد أقصى لكل مصدر بالدقيقة

function ensureDir() {
  try {
    if (!fs.existsSync(ERROR_DIR)) fs.mkdirSync(ERROR_DIR, { recursive: true });
  } catch {
    /* تجاهل */
  }
}

function isRateLimited(source: string): boolean {
  const now = Date.now();
  const cur = rateLimits.get(source) || { windowStart: now, count: 0 };
  if (now - cur.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimits.set(source, { windowStart: now, count: 1 });
    return false;
  }
  if (cur.count >= RATE_LIMIT_PER_WINDOW) return true;
  cur.count++;
  rateLimits.set(source, cur);
  return false;
}

function getId(source: string, message: string): string {
  return crypto.createHash("md5").update(`${source}|${message}`).digest("hex").slice(0, 12);
}

function appendLine(line: string) {
  try {
    ensureDir();
    fs.appendFileSync(BACKEND_LOG, line + "\n");
    const stat = fs.statSync(BACKEND_LOG);
    if (stat.size > LOG_MAX_BYTES) {
      const lines = fs.readFileSync(BACKEND_LOG, "utf8").split("\n").filter(Boolean);
      if (lines.length > MAX_LINES) fs.writeFileSync(BACKEND_LOG, lines.slice(-MAX_LINES).join("\n") + "\n");
    }
  } catch {
    /* تجاهل */
  }
}

function writeLatest(entries: unknown[]) {
  try {
    ensureDir();
    fs.writeFileSync(
      BACKEND_LATEST,
      JSON.stringify({ generatedAt: new Date().toISOString(), total: entries.length, errors: entries.slice(0, MAX_LATEST) }, null, 2) + "\n"
    );
  } catch {
    /* تجاهل */
  }
}

/**
 * تسجيل خطأ باك ايند — يُستدعى من أي catch في server.ts
 * @param source مصدر الخطأ (route أو اسم العملية)
 * @param error كائن الخطأ
 * @param ctx سياق إضافي اختياري (method, route, ...)
 */
export function trackBackendError(source: string, error: unknown, ctx: Record<string, unknown> = {}): void {
  try {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? (error.stack || "no stack").split("\n").slice(0, 6).join("\n") : undefined;

    const key = `${source}|${message}`;
    const now = Date.now();
    const existing = dedupe.get(key);
    if (existing && now - existing.lastAt < DEDUPE_WINDOW_MS) {
      existing.count++;
      existing.lastAt = now;
      return; // لا نكتب كل تكرار — نكتفي بالتجميع
    }
    if (existing) dedupe.delete(key);

    if (isRateLimited(source)) return;

    const entry = {
      id: getId(source, message),
      ts: new Date().toISOString(),
      source,
      message,
      stack,
      ctx,
    };

    appendLine(JSON.stringify(entry));

    // آخر الأخطاء: نحتفظ بالحد الأقصى
    try {
      const current = JSON.parse(fs.readFileSync(BACKEND_LATEST, "utf8"));
      const errors = (current.errors || []) as unknown[];
      errors.unshift(entry);
      writeLatest(errors);
    } catch {
      writeLatest([entry]);
    }

    console.error(`[backend-error] ${source}: ${message}`);
  } catch {
    // لا نكسر السيرفر أبداً — حتى فشل التسجيل نفسه يُتجاهل
  }
}

/**
 * تهيئة: التقاط الأخطاء غير المعالجة (uncaughtException + unhandledRejection)
 * يُستدعى مرة واحدة عند بدء السيرفر.
 */
export function initBackendErrorTracker(): void {
  process.on("uncaughtException", (err) => {
    trackBackendError("uncaughtException", err);
  });
  process.on("unhandledRejection", (reason) => {
    trackBackendError("unhandledRejection", reason);
  });
}