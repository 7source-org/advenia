import { beforeEach, expect, it, vi } from "vitest";
import * as service from "@/features/services/service";
import { currentChurch } from "../current-church";
import ServicesPage from "./page";

// When each read of the page starts, which no browser can tell

vi.mock("@/features/services/service", () => ({
    listOccurrenceCoverageOverrides: vi.fn(),
    listSelectableServiceMinistries: vi.fn(),
    listServices: vi.fn(),
    listServiceSeries: vi.fn(),
}));
vi.mock("../current-church", () => ({ currentChurch: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: vi.fn(), getFormatter: vi.fn() }));
// The page itself, without the messages of its area around it
vi.mock("@/i18n/area-messages", () => ({ withMessages: (_area: string, Screen: unknown) => Screen }));
vi.mock("next/navigation", () => ({
    notFound: () => {
        throw new Error("404");
    },
    useRouter: vi.fn(),
    usePathname: vi.fn(),
    useSearchParams: vi.fn(),
}));
vi.mock("./actions", () => ({}));
vi.mock("@/components/welcome-phrase", () => ({ WelcomePhrase: () => null }));

const never = new Promise<never>(() => {});
const data = [{ id: "service" }];
const open = (churchRoles: string[]) => {
    vi.mocked(currentChurch).mockResolvedValue({ church: { id: "church", slug: "central" }, churchRoles } as never);
    return ServicesPage({ params: Promise.resolve({ church: "central" }), searchParams: Promise.resolve({}) });
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(service.listServices).mockResolvedValue({ data, pagination: { page: 1, pageSize: 20, total: 1 } } as never);
    vi.mocked(service.listServiceSeries).mockReturnValue(never);
    vi.mocked(service.listSelectableServiceMinistries).mockReturnValue(never);
});

it("reads the targets of the Services without waiting for the series and the Ministries", async () => {
    void open(["churchAdministrator"]);
    await vi.waitFor(() => expect(service.listOccurrenceCoverageOverrides).toHaveBeenCalledWith(expect.anything(), data));
});

it("reads nothing before it knows that the person may see the page", async () => {
    await expect(open([])).rejects.toThrow("404");
    for (const read of Object.values(service)) expect(read).not.toHaveBeenCalled();
});
