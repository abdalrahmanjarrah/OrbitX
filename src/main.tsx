/// <reference types="vite/client" />
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Old OAuth popup closer removed - handled gracefully in the render pipeline below

import { LanguageProvider } from "./context/LanguageContext.tsx";
import { ThemeProvider } from "./context/ThemeContext.tsx";
import { authClient, isTrustedAuthOrigin } from "./supabaseAuth";
import { installGlobalErrorCapture } from "./lib/errorReporter";
import UpdatePrompt from "./components/UpdatePrompt";
import { isTauri } from "./lib/desktopAuth";

// Determine if we are inside an OAuth popup window. A normal tab that lands
// with ?code= (password recovery, email link) is NOT a popup: it must render
// the app instead of a self-closing loading screen.
const oauthParamsPresent =
  window.location.hash.includes("access_token=") ||
  window.location.search.includes("code=") ||
  window.location.search.includes("error=");
const isPopup =
  typeof window !== "undefined" &&
  !!window.opener &&
  (window.name === "supabase-oauth" || oauthParamsPresent);

if (isPopup) {
  // Handshake before any secret moves: the popup announces itself, the
  // opener replies, and tokens are only sent to the opener origin the
  // browser itself reports (event.origin) — never to "*".
  let trustedOpenerOrigin: string | null = null;
  let pendingSession: any;
  let hasSession = false;

  const postToOpener = () => {
    if (!window.opener || !trustedOpenerOrigin || !hasSession) return;
    try {
      window.opener.postMessage(
        {
          type: "supabase-oauth-success",
          access_token: pendingSession?.access_token || null,
          refresh_token: pendingSession?.refresh_token || null,
        },
        trustedOpenerOrigin,
      );
    } catch (e) {
      console.error("Failed to postMessage to opener:", e);
    }
  };

  const notifyParent = (session: any) => {
    pendingSession = session;
    hasSession = true;
    postToOpener();

    // Same-origin tabs/iframes only (BroadcastChannel never crosses origins).
    try {
      const channel = new BroadcastChannel("supabase-auth-channel");
      channel.postMessage({
        type: "OAUTH_SUCCESS",
        access_token: session?.access_token || null,
        refresh_token: session?.refresh_token || null,
      });
      channel.close();
    } catch (e) {
      console.error("Failed to broadcast oauth success:", e);
    }

    // Close the popup window after a short delay to allow state write
    setTimeout(() => {
      try {
        window.close();
      } catch (e) {
        console.error("Failed to close popup window:", e);
      }
      // window.close() is refused for tabs not opened by script: never
      // leave the user stranded on the loading screen.
      if (!window.closed) window.location.replace("/");
    }, 800);
  };

  if (window.opener) {
    window.addEventListener("message", (event) => {
      if (event.source !== window.opener) return;
      if (event.data?.type !== "supabase-oauth-origin-ack") return;
      if (!isTrustedAuthOrigin(event.origin)) return;
      trustedOpenerOrigin = event.origin;
      postToOpener();
    });
    window.opener.postMessage({ type: "supabase-oauth-ready" }, "*");
  }

  const readSession = () =>
    authClient.getSession().then(({ data: { session } }) => session);

  // Poll until the code exchange yields a session (or ~10s pass): a single
  // read after 500ms used to abort slow OAuth exchanges.
  let waited = 0;
  const waitForSession = () => {
    readSession()
      .then((session) => {
        if (session?.access_token || waited >= 10000) {
          notifyParent(session);
          return;
        }
        waited += 500;
        setTimeout(waitForSession, 500);
      })
      .catch((err) => {
        console.error("Error retrieving session in popup:", err);
        notifyParent(null);
      });
  };
  waitForSession();

  // Render a minimal, clean Arabic loading message as the user requested
  createRoot(document.getElementById('root')!).render(
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'center',
      height: '100vh',
      backgroundColor: '#0a0b16',
      color: '#ffffff',
      fontFamily: 'system-ui, sans-serif',
      textAlign: 'center'
    }}>
      <h2 style={{ fontSize: '20px', fontWeight: '600', marginBottom: '8px' }}>جاري تسجيل الدخول...</h2>
      <p style={{ fontSize: '14px', color: '#8b8fba' }}>سيتم إغلاق هذه النافذة تلقائياً</p>
    </div>
  );
} else {
  installGlobalErrorCapture();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <LanguageProvider>
        <ThemeProvider>
          <App />
          <UpdatePrompt />
        </ThemeProvider>
      </LanguageProvider>
    </StrictMode>,
  );
  if (isTauri()) void import("./lib/desktopShell").then((m) => m.initDesktopShell());
}
