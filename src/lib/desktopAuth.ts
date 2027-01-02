// Desktop (Tauri) auth helpers. Loaded statically only for the tiny
// isTauri() check; the Tauri plugins themselves are dynamic-imported so
// the web bundle never pulls desktop code.

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const DESKTOP_REDIRECT_URL = "http://127.0.0.1:17890/callback";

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

  const port = await start({ ports: [DESKTOP_OAUTH_PORT] });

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
    await openUrl(authorizeUrl);
    const code = await codePromise;
    await exchange(code);
  } finally {
    clearTimeout(timeout);
    unlisten?.();
    await cancel(port).catch(() => {});
  }
}
