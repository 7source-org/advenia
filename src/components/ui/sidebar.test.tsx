import { act, configure, fireEvent, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { Suspense, useEffect } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import messages from "../../../messages/en.json";
import { Sidebar, SidebarProvider, SidebarTrigger } from "./sidebar";

/** Tells when React has started on the page and left what is inside `Suspense` for later. */
function Started({ onStart }: { onStart: () => void }) {
    useEffect(onStart, [onStart]);
    return null;
}

describe("hydration", () => {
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
        environment.IS_REACT_ACT_ENVIRONMENT = true;
        configure({ eventWrapper: (cb) => void act(cb) });
        vi.unstubAllGlobals();
    });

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

    it("renders collapsed in the first HTML when defaultOpen is false", () => {
        vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
        const page = (
            <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
                <SidebarProvider defaultOpen={false}>
                    <Sidebar collapsible="icon" />
                </SidebarProvider>
            </NextIntlClientProvider>
        );
        const html = renderToString(page);
        expect(html).toContain('data-state="collapsed"');
    });
});

describe("keyboard shortcut", () => {
    beforeEach(() => {
        vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("toggles the sidebar on Ctrl+B outside a text field and ignores it inside editable targets or when already handled", () => {
        const cookieWrites: string[] = [];
        const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
        const spy = vi.spyOn(document, "cookie", "set").mockImplementation((value) => {
            cookieWrites.push(value);
            descriptor?.set?.call(document, value);
        });

        try {
            const labels = { text: "Text", notes: "Notes", sample: "Hello" };
            const { container } = renderWithIntl(
                <SidebarProvider>
                    <Sidebar collapsible="icon" />
                    <input aria-label={labels.text} />
                    <textarea aria-label={labels.notes} />
                    <div contentEditable suppressContentEditableWarning data-testid="editor">
                        <span>{labels.sample}</span>
                    </div>
                </SidebarProvider>,
            );
            const sidebar = () => container.querySelector('[data-slot="sidebar"]');
            expect(sidebar()).toHaveAttribute("data-state", "expanded");

            // Inside an input, textarea, or contenteditable: stays expanded
            fireEvent.keyDown(screen.getByRole("textbox", { name: labels.text }), { key: "b", ctrlKey: true });
            expect(sidebar()).toHaveAttribute("data-state", "expanded");

            fireEvent.keyDown(screen.getByRole("textbox", { name: labels.notes }), { key: "b", metaKey: true });
            expect(sidebar()).toHaveAttribute("data-state", "expanded");

            const editorChild = screen.getByTestId("editor").firstElementChild!;
            fireEvent.keyDown(editorChild, { key: "b", ctrlKey: true });
            expect(sidebar()).toHaveAttribute("data-state", "expanded");

            // Already prevented by another handler (e.g. TipTap/ProseMirror): stays expanded
            const handled = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true });
            handled.preventDefault();
            window.dispatchEvent(handled);
            expect(sidebar()).toHaveAttribute("data-state", "expanded");

            // Outside any text field: toggles and writes SameSite=Lax
            fireEvent.keyDown(document.body, { key: "b", ctrlKey: true });
            expect(sidebar()).toHaveAttribute("data-state", "collapsed");
            expect(cookieWrites.at(-1)).toContain("sidebar_state=false");
            expect(cookieWrites.at(-1)).toContain("SameSite=Lax");
        } finally {
            spy.mockRestore();
        }
    });
});
