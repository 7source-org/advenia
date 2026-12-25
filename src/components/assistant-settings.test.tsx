import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { AccessTable, ChurchBudget, IdentityForm } from "./assistant-settings";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/settings/assistant",
    useSearchParams: () => new URLSearchParams(),
}));
const { sendVerificationEmail, toast } = vi.hoisted(() => ({
    sendVerificationEmail: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { sendVerificationEmail } }));
vi.mock("sonner", () => ({ toast }));

const network = vi.fn<typeof fetch>();
beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", network.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

const initial = {
    enabled: true,
    knowledge: false,
    name: "Ellen",
    greeting: "Hello",
    tone: "Kind",
    instructions: "",
    information: "",
    support: "",
} as React.ComponentProps<typeof IdentityForm>["initial"];
const version = "2028-01-01T10:00:00.000Z";
const showIdentity = (locale: "en" | "pt-BR" | "es-419" = "en") =>
    renderWithIntl(<IdentityForm churchId="c1" initial={initial} version={version} knowledgeStatus="ready" instanceEnabled />, locale);

describe("the Church's assistant settings", () => {
    it("save what is typed and checked, against the version on screen", async () => {
        network.mockResolvedValue(Response.json({ ...initial, name: "Miriam", knowledge: true, updatedAt: "2028-01-01T10:01:00.000Z" }));
        showIdentity();
        await userEvent.click(screen.getByRole("checkbox", { name: "Enable Church knowledge" }));
        const name = screen.getByRole("textbox", { name: "Display name" });
        await userEvent.clear(name);
        await userEvent.type(name, "Miriam");
        await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Changes saved"));
        const [path, init] = network.mock.calls[0]!;
        expect(path).toBe("/api/v1/churches/c1/assistant");
        expect(new Headers(init!.headers).get("if-match")).toBe('"1830333600000"');
        expect(JSON.parse(String(init!.body))).toEqual({ ...initial, name: "Miriam", knowledge: true });
    });

    it.each([
        ["en", "Display name", "Save changes", "This field is required"],
        ["pt-BR", "Nome de exibição", "Salvar alterações", "Campo obrigatório"],
        ["es-419", "Nombre visible", "Guardar cambios", "Este campo es obligatorio"],
    ] as const)("show in %s what a field needs, beside it, and send nothing", async (locale, label, save, error) => {
        showIdentity(locale);
        const name = screen.getByRole("textbox", { name: label });
        await userEvent.clear(name);
        await userEvent.click(screen.getByRole("button", { name: save }));

        await waitFor(() => expect(name).toHaveAccessibleDescription(error));
        expect(name).toBeInvalid();
        expect(name).toHaveFocus();
        expect(network).not.toHaveBeenCalled();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it("show the server's refusal on its field, with the focus in it", async () => {
        const details = { formErrors: [], fieldErrors: { tone: ["Too big"] } };
        network.mockResolvedValue(Response.json({ error: { code: "VALIDATION_ERROR", message: "Invalid", details } }, { status: 400 }));
        showIdentity();
        await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

        const tone = screen.getByRole("textbox", { name: "Tone" });
        await waitFor(() => expect(tone).toHaveAccessibleDescription("Check this value"));
        expect(tone).toHaveFocus();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it("show a refusal of the whole form above its button, and keep what was typed", async () => {
        network.mockResolvedValue(Response.json({ error: { code: "STALE_RESOURCE", message: "Stale" } }, { status: 412 }));
        showIdentity();
        await userEvent.type(screen.getByRole("textbox", { name: "Tone" }), "er");
        await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("changed");
        expect(screen.getByRole("textbox", { name: "Tone" })).toHaveValue("Kinder");
        expect(toast.error).not.toHaveBeenCalled();
    });
});

describe("the cards of the Church's assistant page", () => {
    const limits = { tokens: null, amount: null, alerts: [], suspend: false };
    const Page = ({ record, updatedAt = version }: { record: typeof initial & { budget: { tokens?: number } }; updatedAt?: string }) => (
        <>
            <IdentityForm churchId="c1" initial={record} version={updatedAt} knowledgeStatus="ready" instanceEnabled />
            <ChurchBudget churchId="c1" values={record.budget} instance={limits} version={updatedAt} />
        </>
    );
    const instructions = () => screen.getByRole("textbox", { name: "Instructions" });

    it("keep instructions being written while the monthly limits are saved, then save them over the version that left", async () => {
        const later = "2028-01-01T10:01:00.000Z";
        const saved = { ...initial, budget: { tokens: 5000 }, updatedAt: later };
        network.mockResolvedValueOnce(Response.json(saved));
        const { rerender } = renderWithIntl(<Page record={{ ...initial, budget: {} }} />);
        await userEvent.type(instructions(), "Be brief");
        const [identity, budget] = screen.getAllByRole("button", { name: /^Save/ });
        await userEvent.type(screen.getByRole("textbox", { name: "Monthly token limit" }), "5000");
        await userEvent.click(budget!);
        await waitFor(() => expect(network).toHaveBeenCalledTimes(1));
        expect(JSON.parse(String(network.mock.calls[0]![1]!.body))).toMatchObject({ budget: { tokens: 5000 } });
        rerender(<Page record={saved} updatedAt={later} />);
        expect(instructions()).toHaveValue("Be brief");

        network.mockResolvedValueOnce(Response.json({ ...saved, instructions: "Be brief", updatedAt: "2028-01-01T10:02:00.000Z" }));
        await userEvent.click(identity!);
        await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
        expect(new Headers(network.mock.calls[1]![1]!.headers).get("if-match")).toBe(`"${Date.parse(later)}"`);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});

describe("the verification e-mail", () => {
    const show = () =>
        renderWithIntl(
            <AccessTable links={{ data: [], pagination: { page: 1, pageSize: 20, total: 0 } } as never} unverified="ana@example.com" />,
        );

    it("is sent once by a double click", async () => {
        let answer = (_: object) => {};
        sendVerificationEmail.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        show();
        const button = screen.getByRole("button", { name: "Verify my email" });
        await userEvent.dblClick(button);

        expect(sendVerificationEmail).toHaveBeenCalledTimes(1);
        expect(button).toHaveAttribute("aria-busy", "true");
        answer({ error: null });
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Check your inbox for a verification link."));
        expect(button).not.toHaveAttribute("aria-busy");
    });

    it("says why it was not sent, never in the server's words", async () => {
        sendVerificationEmail.mockResolvedValue({ error: { code: "BRAND_NEW_CODE", message: "English text", status: 400 } });
        show();
        await userEvent.click(screen.getByRole("button", { name: "Verify my email" }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Internal error, please try again later"));
    });
});
