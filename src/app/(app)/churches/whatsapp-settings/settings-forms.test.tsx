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
    await user.type(secret, "secret-value-long-enough");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    expect(sent(0)).toMatchObject({ [name]: "secret-value-long-enough" });
    await waitFor(() => expect(screen.getByLabelText(label)).toHaveValue(""));

    await user.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
    expect(sent(1)).not.toHaveProperty(name);
});
