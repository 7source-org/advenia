import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellChurch } from "@/components/layout/app-shell";
import { renderWithIntl } from "@test/helpers/render";
import { AssistantShortcut } from "./assistant-shortcut";
import { loadChat } from "./load-chat";
import { ShellAssistant } from "./shell-assistant";

let pathname = "/central";
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), usePathname: () => pathname }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

// The network brings the chat's code when the test says so
vi.mock("./load-chat", () => {
    const loadChat = vi.fn();
    return { loadChat, preloadChat: () => void loadChat().catch(() => undefined) };
});
type Code = Awaited<ReturnType<typeof loadChat>>;
let arrive: () => Promise<void>;
let fail: (error: Error) => Promise<void>;

/** What the server was asked for */
let asked: string[] = [];
let phone = false;

beforeEach(async () => {
    pathname = "/central";
    phone = false;
    asked = [];
    const code = await vi.importActual<Code>("./chat-on-demand");
    vi.mocked(loadChat)
        .mockReset()
        .mockImplementation(
            () =>
                new Promise((resolve, reject) => {
                    arrive = () => act(async () => resolve(code));
                    fail = (error) => act(async () => reject(error));
                }),
        );
    vi.stubGlobal("matchMedia", () => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            asked.push(url.replace("/api/v1/me/assistant/link", ""));
            const total = url.includes("/tasks") ? 2 : url.includes("status=open") ? 1 : 0;
            return Response.json({ data: [], pagination: { page: 1, pageSize: 50, total } });
        }),
    );
});
afterEach(() => vi.unstubAllGlobals());

const church = (assistant: boolean): ShellChurch => ({
    slug: "central",
    name: "Central Church",
    churchRoles: [],
    hasPendingPersonalAction: false,
    assistant: assistant
        ? {
              linkId: "link",
              name: "Daniel",
              support: "",
              voice: false,
              caps: { message: 4000, audio: 60 } as never,
              blockedUntil: null,
          }
        : undefined,
});
const shell = (assistant = true) =>
    renderWithIntl(
        <ShellAssistant churches={[church(assistant)]}>
            <AssistantShortcut name="Daniel" context={{ subject: "ministry", ministryId: "m1" }} />
            <input type="search" />
        </ShellAssistant>,
    );
const launcher = () => screen.getByRole("button", { name: /^Open the Daniel AI assistant/ });
const popup = () => screen.getByRole("dialog", { name: "Daniel AI assistant" });
const composer = () => within(popup()).getByRole("textbox", { name: "Message to Daniel" });

describe("before the chat is wanted", () => {
    it("asks only for what awaits the Person, and shows how many", async () => {
        shell();
        expect(await screen.findByRole("button", { name: "Open the Daniel AI assistant, 3 items await you" })).toBeVisible();
        expect(loadChat).not.toHaveBeenCalled();
        expect(asked.filter((path) => path.startsWith("/conversations"))).toEqual([]);
    });

    it.each([
        { way: "hover", approach: () => userEvent.hover(launcher()) },
        { way: "focus", approach: async () => act(() => launcher().focus()) },
    ])("$way on the launcher loads the code, without reading conversations", async ({ approach }) => {
        shell();
        await approach();
        expect(loadChat).toHaveBeenCalled();
        await arrive();
        expect(asked.filter((path) => path.startsWith("/conversations"))).toEqual([]);
    });

    it("has nothing to load in a Church without an assistant", () => {
        shell(false);
        expect(screen.queryByRole("button", { name: /AI assistant/ })).toBeNull();
        expect(loadChat).not.toHaveBeenCalled();
        expect(asked).toEqual([]);
    });
});

describe.each([{ screen: "desktop" }, { screen: "phone" }])("opening the chat on a slow network, on a $screen", ({ screen: size }) => {
    beforeEach(() => void (phone = size === "phone"));

    it("shows a skeleton at once, then the chat with the focus in the composer", async () => {
        shell();
        await userEvent.click(launcher());
        expect(within(popup()).getByText("Loading…")).toBeInTheDocument();
        expect(within(popup()).getByRole("heading", { name: "Daniel" })).toBeVisible();
        await waitFor(() => expect(popup().contains(document.activeElement)).toBe(true));
        await arrive();
        expect(within(popup()).queryByText("Loading…")).toBeNull();
        await waitFor(() => expect(composer()).toHaveFocus());
    });

    it("Esc closes the skeleton, and the chat that arrives later stays closed", async () => {
        shell();
        await userEvent.click(launcher());
        await waitFor(() => expect(popup().contains(document.activeElement)).toBe(true));
        await userEvent.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await arrive();
        expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("says that there is no connection, closes, and loads again at the next click", async () => {
        shell();
        const { toast } = await import("sonner");
        await userEvent.click(launcher());
        await fail(Object.assign(new Error("Failed to load chunk /_next/static/chunks/1.js from module 2"), { name: "ChunkLoadError" }));
        expect(toast.error).toHaveBeenCalledWith("No connection. Try again.");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await waitFor(() => expect(launcher()).toHaveFocus());
        await userEvent.click(launcher());
        await arrive();
        await waitFor(() => expect(composer()).toHaveFocus());
    });
});

it("leaves the focus where the person went while the chat was loading", async () => {
    shell();
    await userEvent.click(launcher());
    await waitFor(() => expect(popup()).toHaveFocus());
    const field = screen.getByRole("searchbox");
    await userEvent.click(field);
    await arrive();
    expect(composer()).toBeVisible();
    expect(field).toHaveFocus();
});

it("keeps the place of the cursor while typing in the search", async () => {
    shell();
    await userEvent.click(launcher());
    await arrive();
    await userEvent.click(within(popup()).getByRole("button", { name: "Conversations" }));
    const search = within(popup()).getByRole<HTMLInputElement>("searchbox", { name: "Search conversations" });
    await userEvent.type(search, "choir");
    await userEvent.type(search, "my ", { initialSelectionStart: 0, initialSelectionEnd: 0 });
    expect(search).toHaveValue("my choir");
});

it("opens about what is on screen from its shortcut", async () => {
    shell();
    await userEvent.click(screen.getByRole("button", { name: "Ask Daniel" }));
    await arrive();
    expect(await within(popup()).findByText("About this Ministry")).toBeVisible();
});
