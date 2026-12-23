import { configure, fireEvent, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { Suspense, useEffect } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import { Sidebar, SidebarProvider, SidebarTrigger } from "./sidebar";

// React works as in a browser here, in steps: `act` would finish the whole page before the button is pressed
const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | undefined;
beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    configure({ eventWrapper: (dispatch) => dispatch() });
});
afterEach(() => {
    root?.unmount();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

/** Tells when React has started on the page and left what is inside `Suspense` for later. */
function Started({ onStart }: { onStart: () => void }) {
    useEffect(onStart, [onStart]);
    return null;
}

it("opens the menu on a phone when the button is pressed before the page finished loading", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    // The press makes React finish the button at once and answer
    const press = vi.fn(() => queueMicrotask(() => fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }))));
    const page = (
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
            <Started onStart={press} />
            <Suspense>
                <SidebarProvider>
                    <Sidebar />
                    <SidebarTrigger />
                </SidebarProvider>
            </Suspense>
        </NextIntlClientProvider>
    );
    const container = document.body.appendChild(document.createElement("div"));
    // The server cannot know the screen: it sends the desktop menu
    container.innerHTML = renderToString(page);
    root = hydrateRoot(container, page);

    expect(await screen.findByRole("dialog", { name: "Menu" })).toBeInTheDocument();
    expect(press).toHaveBeenCalledTimes(1);
    expect(document.cookie).not.toContain("sidebar_state=false");
});
