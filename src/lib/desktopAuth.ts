// Desktop (Tauri) auth helpers. Loaded statically only for the tiny
// isTauri() check; the Tauri plugins themselves are dynamic-imported so
// the web bundle never pulls desktop code.

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const DESKTOP_REDIRECT_URL = "http://127.0.0.1:17890/callback";

// Temporary diagnostics for the desktop OAuth flow: milestone lines shown
// on the entry screen (localStorage `orbitx-oauth-debug`). Remove after
// the login bug is fixed.
export function logOAuthDebug(step: string, detail = ""): void {
  try {
    const key = "orbitx-oauth-debug";
    const lines: string[] = JSON.parse(localStorage.getItem(key) || "[]");
    lines.push(`${new Date().toISOString().slice(11, 19)} ${step} ${detail}`);
    localStorage.setItem(key, JSON.stringify(lines.slice(-20)));
  } catch { /* diagnostics only */ }
}

const DESKTOP_OAUTH_PORT = 17890;
const OAUTH_TIMEOUT_MS = 120_000;

export async function runDesktopOAuthFlow(
  authorizeUrl: string,
  exchange: (code: string) => Promise<unknown>,
): Promise<void> {
  const [{ start, onUrl, cancel }, { openUrl }] = await Promise.all([
    import("@fabianlars/tauri-plugin-oauth"),
    import("@tauri-apps/plugin-opener"),
  ]);

  logOAuthDebug("flow:start");
  const port = await start({ ports: [DESKTOP_OAUTH_PORT] });
  logOAuthDebug("flow:server-started", `port=${port}`);

  let resolveCode: (code: string) => void = () => {};
  let rejectCode: (error: Error) => void = () => {};
  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  const timeout = setTimeout(
    () => rejectCode(new Error("انتهت مهلة تسجيل الدخول — أعد المحاولة")),
    OAUTH_TIMEOUT_MS,
  );

  let unlisten: (() => void) | undefined;
  try {
    unlisten = await onUrl((url) => {
      logOAuthDebug("flow:callback", String(url).slice(0, 90));
      try {
        const params = new URL(url).searchParams;
        const error = params.get("error");
        const code = params.get("code");
        if (error) rejectCode(new Error(error));
        else if (code) resolveCode(code);
      } catch (err) {
        rejectCode(err instanceof Error ? err : new Error(String(err)));
      }
    });
    logOAuthDebug("flow:listener-ready");
    await openUrl(authorizeUrl);
    logOAuthDebug("flow:browser-opened");
    const code = await codePromise;
    logOAuthDebug("flow:code-received", `len=${code.length}`);
    await exchange(code);
    logOAuthDebug("flow:exchange-ok");
  } catch (err) {
    logOAuthDebug("flow:error", err instanceof Error ? err.message : String(err));
    throw err;
  } finally {
    clearTimeout(timeout);
    unlisten?.();
    await cancel(port).catch(() => {});
  }
}
