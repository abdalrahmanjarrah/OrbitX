import React from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;

vi.mock("../src/components/GalaxyHero", () => ({ default: () => null }));
vi.mock("../src/firebase", () => ({
  signInWithEmail: vi.fn().mockResolvedValue(undefined),
  registerWithEmail: vi.fn().mockResolvedValue(undefined),
}));

import DesktopEntry from "../src/components/DesktopEntry";
import { LanguageProvider } from "../src/context/LanguageContext";

const flush = () => new Promise((r) => setTimeout(r, 0));
const buttonByText = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("DesktopEntry", () => {
  it("shows a top sign-in button that opens the panel and routes Google login", async () => {
    const onLogin = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    createRoot(container).render(
      <LanguageProvider>
        <DesktopEntry onLogin={onLogin} onGuest={() => {}} />
      </LanguageProvider>,
    );
    await flush();

    const signInButton = buttonByText(container, "تسجيل دخول");
    expect(signInButton).toBeTruthy();

    signInButton!.click();
    await flush();

    const googleButton = buttonByText(container, "الدخول عبر Google");
    expect(googleButton).toBeTruthy();
    expect(buttonByText(container, "الدخول كضيف")).toBeTruthy();

    googleButton!.click();
    await flush();
    expect(onLogin).toHaveBeenCalledTimes(1);
  });
});
