#!/usr/bin/env node
// file-lock.mjs — فلتر منع تضارب الملفات
// منع تعديل ملفين/أداتين لذات الملف في نفس الوقت.
//
// الاستخدام:
//   node scripts/file-lock.mjs lock <path> --owner <name> [--task <desc>]
//   node scripts/file-lock.mjs unlock <path> [--owner <name>] [--force]
//   node scripts/file-lock.mjs status
//   node scripts/file-lock.mjs clean [--older-than <hours>]

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const LOCK_FILE = path.join(PROJECT_ROOT, "file-lock.json");
const STALE_AFTER_HOURS = 4; // قفل بلا نبض منذ 4 ساعات = قفل ميت

function norm(p) {
  // تطبيع: نسبي للجذر، بشرطات مائلة للأمام
  let rel = p.replace(/\\/g, "/");
  if (rel.startsWith(PROJECT_ROOT)) rel = rel.slice(PROJECT_ROOT.length);
  rel = rel.replace(/^\.?\//, "");
  return rel;
}

function readLocks() {
  try {
    if (!fs.existsSync(LOCK_FILE)) return { version: 1, locks: {} };
    return JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
  } catch (e) {
    console.error(`[lock] سجل الأقفال تالف، يُنشأ من جديد: ${e.message}`);
    return { version: 1, locks: {} };
  }
}

function writeLocks(data) {
  fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
  fs.writeFileSync(LOCK_FILE, JSON.stringify(data, null, 2) + "\n");
}

function isStale(lock, now) {
  if (!lock?.lastHeartbeat) return true;
  return now - new Date(lock.lastHeartbeat).getTime() > STALE_AFTER_HOURS * 3600 * 1000;
}

function commandStatus() {
  const data = readLocks();
  const now = Date.now();
  const locks = Object.entries(data.locks || {});
  if (locks.length === 0) {
    console.log("[lock] لا توجد أقفال نشطة");
    return;
  }
  console.log("[lock] الأقفال النشطة:");
  for (const [file, lock] of locks) {
    const stale = isStale(lock, now) ? " [ميت]" : "";
    console.log(`  - ${file}${stale}`);
    console.log(`      المالك: ${lock.owner} | المهمة: ${lock.task || "-"} | منذ: ${new Date(lock.acquiredAt).toLocaleString()}`);
  }
}

function commandLock(args) {
  const file = norm(args[0]);
  if (!file) {
    console.error('[lock] حدد المسار: node scripts/file-lock.mjs lock <path> --owner <name>');
    process.exit(1);
  }
  const ownerIdx = args.indexOf("--owner");
  const owner = ownerIdx >= 0 ? args[ownerIdx + 1] : "assistant";
  const taskIdx = args.indexOf("--task");
  const task = taskIdx >= 0 ? args.slice(taskIdx + 1).join(" ") : "";

  const data = readLocks();
  const existing = data.locks?.[file];
  const now = new Date().toISOString();

  if (existing && existing.owner !== owner && !isStale(existing, Date.now())) {
    console.error(`[lock] الملف مقفول من ${existing.owner}: "${existing.task || "-"}" (منذ ${new Date(existing.acquiredAt).toLocaleString()})`);
    console.error("[lock] لا يمكن التعديل. انتظر حتى يُفتح أو استخدم --force.");
    process.exit(2);
  }

  data.locks = data.locks || {};
  data.locks[file] = {
    owner,
    task,
    acquiredAt: existing?.acquiredAt || now,
    lastHeartbeat: now,
  };
  writeLocks(data);
  console.log(`[lock] أقفلت: ${file} (الموكل: ${owner})`);
}

function commandUnlock(args) {
  const file = norm(args[0]);
  const force = args.includes("--force");
  const ownerIdx = args.indexOf("--owner");
  const owner = ownerIdx >= 0 ? args[ownerIdx + 1] : "assistant";

  const data = readLocks();
  const existing = data.locks?.[file];
  if (!existing) {
    console.log(`[lock] ${file} غير مقفول أصلاً.`);
    return;
  }
  if (!force && existing.owner !== owner) {
    console.error(`[lock] الملف مقفول من ${existing.owner} — لا يُفتح بلا --force.`);
    process.exit(3);
  }
  delete data.locks[file];
  writeLocks(data);
  console.log(`[lock] فتحت: ${file}`);
}

function commandClean(args) {
  const hoursIdx = args.indexOf("--older-than");
  const hours = hoursIdx >= 0 ? parseFloat(args[hoursIdx + 1]) : STALE_AFTER_HOURS;
  const data = readLocks();
  const now = Date.now();
  let removed = 0;
  for (const [file, lock] of Object.entries(data.locks || {})) {
    if (now - new Date(lock.lastHeartbeat).getTime() > hours * 3600 * 1000) {
      delete data.locks[file];
      removed++;
    }
  }
  writeLocks(data);
  console.log(`[lock] نظّفت ${removed} قفلاً ميتاً (أقدم من ${hours} ساعة).`);
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "lock": commandLock(args); break;
  case "unlock": commandUnlock(args); break;
  case "status": commandStatus(); break;
  case "clean": commandClean(args); break;
  default:
    console.log("[lock] الأوامر: lock <path> --owner <name> | unlock <path> | status | clean");
    process.exit(1);
}