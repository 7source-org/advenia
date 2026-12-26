import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { ChurchSettingsInput } from "@/features/churches/schemas";
import { listCountriesAction } from "./actions";
import { ChurchSettingsFields } from "./church-settings-fields";

vi.mock("./actions", () => ({ listCountriesAction: vi.fn() }));
const read = vi.mocked(listCountriesAction);
const countries = [
    { code: "BR", name: "Brazil", timeZones: ["America/Manaus", "America/Sao_Paulo"] },
    { code: "KE", name: "Kenya", timeZones: ["Africa/Nairobi"] },
];

function Settings({ country = "", timeZone = "", name }: { country?: string; timeZone?: string; name?: string }) {
    const form = useForm<ChurchSettingsInput>({ defaultValues: { name: "Central", country, timeZone, defaultLanguage: "en" } });
    return (
        <ChurchSettingsFields
            form={form}
            current={name ? { code: country, name } : undefined}
            detectedTimeZone="America/Sao_Paulo"
            idPrefix="church"
        />
    );
}
const field = (name: string) => screen.getByRole("combobox", { name });

beforeEach(() => {
    read.mockReset();
    read.mockResolvedValue({ ok: true, data: countries });
});

it("shows what the Church has without reading the countries, and reads them once, when a field is reached", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Settings country="BR" timeZone="America/Manaus" name="Brazil" />);
    expect(field("Country")).toHaveValue("Brazil");
    expect(field("Time zone")).toHaveValue("America/Manaus");
    expect(read).not.toHaveBeenCalled();

    await user.click(field("Time zone"));
    await user.click(await screen.findByRole("option", { name: "America/Sao Paulo" }));
    expect(field("Time zone")).toHaveValue("America/Sao Paulo");
    await user.click(field("Country"));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(read).toHaveBeenCalledOnce();
});

it("finds the country typed before the list arrived, and suggests its time zone", async () => {
    let arrive = () => {};
    read.mockReturnValue(new Promise((resolve) => (arrive = () => resolve({ ok: true, data: countries }))));
    const user = userEvent.setup();
    renderWithIntl(<Settings />);

    await user.type(field("Country"), "Ken");
    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    arrive();
    await user.click(await screen.findByRole("option", { name: "Kenya" }));
    expect(field("Country")).toHaveValue("Kenya");
    expect(field("Time zone")).toHaveValue("Africa/Nairobi");

    await user.clear(field("Country"));
    await user.type(field("Country"), "Bra");
    await user.click(await screen.findByRole("option", { name: "Brazil" }));
    expect(field("Time zone")).toHaveValue("America/Sao Paulo");
});

it("says that the countries could not be read, and tries again by keyboard", async () => {
    read.mockResolvedValueOnce({ ok: false, code: "NO_CONNECTION", error: "No connection" });
    const user = userEvent.setup();
    renderWithIntl(<Settings />);
    const country = field("Country");
    await user.click(country);
    expect(await screen.findByText("No connection")).toBeInTheDocument();

    await user.tab();
    expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("option", { name: "Kenya" })).toBeInTheDocument();
    await waitFor(() => expect(country).toHaveFocus());
    expect(read).toHaveBeenCalledTimes(2);
});

it("suggests the time zone from the server's list even when Intl.Locale cannot list time zones", async () => {
    const OriginalLocale = Intl.Locale;
    const LocaleWithoutZones = function (this: unknown, tag: string, options?: Intl.LocaleOptions) {
        const instance = new OriginalLocale(tag, options);
        return new Proxy(instance, {
            get(target, prop, receiver) {
                if (prop === "getTimeZones" || prop === "timeZones") return undefined;
                const value = Reflect.get(target, prop, receiver);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
    } as unknown as typeof Intl.Locale;
    vi.spyOn(Intl, "Locale").mockImplementation(LocaleWithoutZones);

    try {
        const user = userEvent.setup();
        renderWithIntl(<Settings />);

        await user.click(field("Country"));
        await user.click(await screen.findByRole("option", { name: "Kenya" }));
        expect(field("Time zone")).toHaveValue("Africa/Nairobi");

        await user.clear(field("Country"));
        await user.type(field("Country"), "Bra");
        await user.click(await screen.findByRole("option", { name: "Brazil" }));
        expect(field("Time zone")).toHaveValue("America/Sao Paulo");
    } finally {
        vi.restoreAllMocks();
    }
});
