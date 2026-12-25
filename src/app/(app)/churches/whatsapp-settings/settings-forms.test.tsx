import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { EvolutionSettingsForm } from "./evolution-settings-form";
import { MetaSettingsForm } from "./meta-settings-form";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const network = vi.fn<typeof fetch>();
beforeEach(() => void vi.stubGlobal("fetch", network.mockReset()));
afterEach(() => vi.unstubAllGlobals());
const sent = (call: number) => JSON.parse(String(network.mock.calls[call]![1]!.body));

const evolution = { enabled: false, serverUrl: "https://old.example.org", hasApiKey: false, updatedAt: "2028-01-01T10:00:00.000Z" };
const meta = {
    enabled: false,
    businessAccountId: "11111",
    phoneNumberId: "22222",
    displayPhoneNumber: null,
    hasAccessToken: false,
    hasAppSecret: false,
    hasVerifyToken: false,
    webhookUrl: "https://advenia.example.org/api/webhooks/meta",
    incidentAt: null,
    updatedAt: "2028-01-01T10:00:00.000Z",
};

it.each([
    ["EvolutionAPI", <EvolutionSettingsForm key="e" initial={evolution} />, { ...evolution, hasApiKey: true }, "API key", "apiKey"],
    ["Meta", <MetaSettingsForm key="m" initial={meta} />, { ...meta, hasAccessToken: true }, "Access token", "accessToken"],
])("%s: a saved secret leaves its field and is not sent again", async (_name, form, saved, label, name) => {
    const user = userEvent.setup();
    network.mockImplementation(async () => Response.json({ ...saved, updatedAt: "2028-01-01T10:01:00.000Z" }));
    renderWithIntl(form);
    const secret = screen.getByLabelText(label);
    await user.click(secret);
    await user.paste("secret-value-long-enough");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    expect(sent(0)).toMatchObject({ [name]: "secret-value-long-enough" });
    await waitFor(() => expect(screen.getByLabelText(label)).toHaveValue(""));

    await user.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
    expect(sent(1)).not.toHaveProperty(name);
});

it.each([
    ["EvolutionAPI", (change = {}) => <EvolutionSettingsForm initial={{ ...evolution, ...change }} />, "Server URL", "serverUrl"],
    ["Meta", (change = {}) => <MetaSettingsForm initial={{ ...meta, ...change }} />, "Phone number ID", "phoneNumberId"],
] as const)("%s: follows a page read again, and saves over its version", async (name, form, label, field) => {
    const user = userEvent.setup();
    const value = name === "Meta" ? "33333" : "https://new.example.org";
    const updatedAt = "2028-01-01T10:05:00.000Z";
    const { rerender } = renderWithIntl(form());
    rerender(form({ [field]: value, updatedAt }));
    expect(screen.getByLabelText(label)).toHaveValue(value);
    network.mockResolvedValue(Response.json({ ...(name === "Meta" ? meta : evolution), updatedAt }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(network).toHaveBeenCalledOnce());
    expect(new Headers(network.mock.calls[0]![1]!.headers).get("if-match")).toBe(`"${Date.parse(updatedAt)}"`);
});

it("EvolutionAPI: says beside each field what enabling it needs, a new key for a new address too", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(<EvolutionSettingsForm initial={{ ...evolution, serverUrl: null }} />);
    const field = (name: string) => screen.getByLabelText(name);
    const save = () => user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(screen.getByRole("checkbox"));
    await save();
    await waitFor(() => expect(field("Server URL")).toHaveFocus());
    expect(field("Server URL")).toHaveAccessibleDescription("This field is required");
    expect(field("API key")).toHaveAccessibleDescription(/^This field is required/);

    rerender(<EvolutionSettingsForm initial={{ ...evolution, hasApiKey: true, updatedAt: "2028-01-01T10:05:00.000Z" }} />);
    await user.clear(field("Server URL"));
    await user.paste("https://other.example.org");
    await save();
    await waitFor(() => expect(field("API key")).toHaveAccessibleDescription(/^Enter the server’s API key to enable EvolutionAPI\./));
    expect(network).not.toHaveBeenCalled();
});

it("Meta: says what is wrong with a secret and an ID", async () => {
    const user = userEvent.setup();
    renderWithIntl(<MetaSettingsForm initial={{ ...meta, hasAccessToken: true, hasAppSecret: true }} />);
    const field = (name: string) => screen.getByLabelText(name);
    await user.clear(field("Phone number ID"));
    await user.paste("12a");
    await user.click(field("App secret"));
    await user.paste("x".repeat(4097));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(field("Phone number ID")).toHaveFocus());
    expect(field("Phone number ID")).toHaveAccessibleDescription(/^Enter the numeric ID/);
    expect(field("App secret")).toHaveAccessibleDescription(/^Use at most 4096 characters/);
    expect(field("Webhook verify token")).toHaveAccessibleDescription(/^This field is required/);
    expect(field("Access token")).toBeValid();
    expect(network).not.toHaveBeenCalled();
});
