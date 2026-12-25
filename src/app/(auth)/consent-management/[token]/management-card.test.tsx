import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, createElement } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { ManagementCard } from "./management-card";

vi.mock("./actions", () => ({}));
const network = vi.fn<typeof fetch>();
const card = (
    <ManagementCard
        {...({
            token: "a-token",
            data: { church: "Central", person: { name: "Maria" }, consent: { state: "given" }, whatsAppDestinations: null },
            notices: createElement("p", null, "The whole notice"),
            authorization: { required: false, destinations: [] },
        } as unknown as ComponentProps<typeof ManagementCard>)}
    />
);
const refused = (status: number, code: string, headers?: HeadersInit) =>
    new Response(JSON.stringify({ error: { code, message: "In English" } }), { status, headers });

beforeEach(() => {
    network.mockReset();
    vi.stubGlobal("fetch", network);
});
afterEach(() => {
    vi.unstubAllGlobals();
    toast.dismiss();
});

it("offers every choice before the notices", () => {
    renderWithIntl(card);
    const notices = screen.getByText("The whole notice");
    for (const choice of [
        screen.getByRole("link", { name: "See my data" }),
        ...["Download (JSON)", "Revoke consent", "Remove my data from this Church"].map((name) => screen.getByRole("button", { name })),
    ])
        expect(choice.compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it.each([
    ["after too many", refused(429, "TOO_MANY_REQUESTS", { "Retry-After": "1741" }), /too many times\. Try again in 30 minutes\./],
    ["with an old link", refused(404, "CONSENT_LINK_NOT_FOUND"), "This consent link is no longer valid. Ask the church for a new one."],
    ["by a failure of the server", refused(500, "INTERNAL_ERROR"), /^Your data could not be downloaded/],
])("a download refused %s says why, in the page's language, and opens nothing", async (_name, answer, text) => {
    network.mockResolvedValue(answer);
    renderWithIntl(
        <>
            {card}
            <Toaster theme="light" />
        </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Download (JSON)" }));

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(network).toHaveBeenCalledExactlyOnceWith("/api/v1/consent-management/a-token/data", {
        headers: { Accept: "application/json" },
        signal: undefined,
    });
});
