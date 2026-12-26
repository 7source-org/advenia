import { beforeEach, describe, expect, it, vi } from "vitest";
import { cookies } from "next/headers";
import { delegatedChurches, listAssistantAccess } from "@/features/assistant/service";
import { listMyChurchContexts } from "@/features/churches/service";
import { countUnreadNotifications, listMyNotifications } from "@/features/notifications/service";
import { requireActor, requireSession } from "@/lib/auth";
import AppLayout from "./layout";

vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSession: vi.fn(), requireActor: vi.fn() }));
vi.mock("@/features/churches/service", () => ({ listMyChurchContexts: vi.fn() }));
vi.mock("@/features/assistant/service", () => ({ listAssistantAccess: vi.fn(), delegatedChurches: vi.fn() }));
vi.mock("@/features/notifications/service", () => ({ countUnreadNotifications: vi.fn(), listMyNotifications: vi.fn() }));
vi.mock("@/i18n/area-messages", () => ({ withMessages: (_area: string, component: unknown) => component }));

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe("AppLayout", () => {
    it("triggers none of the layout reads when signed out", async () => {
        vi.mocked(requireSession).mockRejectedValueOnce(new Error("NEXT_REDIRECT"));

        await expect(AppLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT");

        expect(requireActor).not.toHaveBeenCalled();
        expect(listMyChurchContexts).not.toHaveBeenCalled();
        expect(listAssistantAccess).not.toHaveBeenCalled();
        expect(delegatedChurches).not.toHaveBeenCalled();
        expect(countUnreadNotifications).not.toHaveBeenCalled();
        expect(listMyNotifications).not.toHaveBeenCalled();
        expect(cookies).not.toHaveBeenCalled();
    });

    it("starts all layout reads together after checking who is signed in", async () => {
        vi.mocked(requireSession).mockResolvedValueOnce({
            user: { id: "u1", name: "Ada", email: "ada@example.com", image: null, role: "user", locale: "en" },
        } as never);
        vi.mocked(requireActor).mockResolvedValueOnce({
            userId: "u1",
            role: "user",
            via: "session",
        } as never);

        const contexts = deferred<{ data: [] }>();
        const access = deferred<{ data: [] }>();
        const delegated = deferred<{ data: [] }>();
        const cookieStore = deferred<{ get: () => undefined }>();
        const unread = deferred<{ unread: number }>();
        const latest = deferred<{ data: [] }>();

        vi.mocked(listMyChurchContexts).mockReturnValueOnce(contexts.promise as never);
        vi.mocked(listAssistantAccess).mockReturnValueOnce(access.promise as never);
        vi.mocked(delegatedChurches).mockReturnValueOnce(delegated.promise as never);
        vi.mocked(cookies).mockReturnValueOnce(cookieStore.promise as never);
        vi.mocked(countUnreadNotifications).mockReturnValueOnce(unread.promise as never);
        vi.mocked(listMyNotifications).mockReturnValueOnce(latest.promise as never);

        const pending = AppLayout({ children: null });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(listMyChurchContexts).toHaveBeenCalledTimes(1);
        expect(listAssistantAccess).toHaveBeenCalledTimes(1);
        expect(delegatedChurches).toHaveBeenCalledTimes(1);
        expect(cookies).toHaveBeenCalledTimes(1);
        expect(countUnreadNotifications).toHaveBeenCalledTimes(1);
        expect(listMyNotifications).toHaveBeenCalledTimes(1);

        contexts.resolve({ data: [] });
        access.resolve({ data: [] });
        delegated.resolve({ data: [] });
        cookieStore.resolve({ get: () => undefined });
        unread.resolve({ unread: 0 });
        latest.resolve({ data: [] });

        await pending;
    });
});
