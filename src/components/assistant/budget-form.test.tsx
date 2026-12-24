import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import portuguese from "../../../messages/pt-BR.json";
import { renderWithIntl } from "@test/helpers/render";
import { BudgetForm, type BudgetSettings } from "./budget-form";

const limits = { tokens: null, amount: null, alerts: [], suspend: false };

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: vi.fn() }) }));

const version = "2028-01-01T10:00:00.000Z";
const saving = () => vi.fn(async (values: BudgetSettings) => ({ ok: true as const, data: { values, version } }));

function open(rates: Record<string, number>) {
    const onSave = saving();
    renderWithIntl(<BudgetForm id="instance-ai" version={version} values={{ limits, currency: "BRL", rates }} onSave={onSave} />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Exchange rates into the reporting currency" });
    const rows = () => within(group).queryAllByRole("listitem");
    return {
        user,
        onSave,
        rows,
        code: (row: number) => within(rows()[row]!).getByLabelText("Currency code"),
        rate: (row: number) => within(rows()[row]!).getByLabelText("Rate"),
        add: () => user.click(within(group).getByRole("button", { name: "Add a currency" })),
        submit: () => user.click(screen.getByRole("button", { name: "Save monthly limits" })),
    };
}

it.each(["5,10", "5.10"])("saves %s as 5.10", async (typed) => {
    const form = open({ USD: 4 });
    await form.user.clear(form.rate(0));
    await form.user.type(form.rate(0), typed);
    await form.submit();
    expect(form.onSave).toHaveBeenCalledExactlyOnceWith({ limits, currency: "BRL", rates: { USD: 5.1 } }, version);
});

it("adds and removes currencies, one per row, keeping the keyboard in place", async () => {
    const form = open({ USD: 5.1, EUR: 5.9 });
    await form.add();
    expect(form.code(2)).toHaveFocus();
    await form.user.keyboard("ars");
    await form.user.type(form.rate(2), "0,004");
    await form.user.click(screen.getByRole("button", { name: "Remove EUR" }));
    expect(screen.getByRole("button", { name: "Add a currency" })).toHaveFocus();
    expect(form.rows()).toHaveLength(2);
    await form.submit();
    expect(form.onSave).toHaveBeenCalledExactlyOnceWith({ limits, currency: "BRL", rates: { USD: 5.1, ARS: 0.004 } }, version);
});

it.each(["5,10,3", "abc", "", "0", "0,00", "-5", "1e3", "1.234,56", "1000001"])(
    "refuses the rate %j beside its field and saves nothing",
    async (typed) => {
        const form = open({ EUR: 6, USD: 4 });
        await form.user.clear(form.rate(1));
        if (typed) await form.user.type(form.rate(1), typed);
        await form.submit();
        expect(form.onSave).not.toHaveBeenCalled();
        expect(form.rate(1)).toHaveFocus();
        expect(form.rate(1)).toBeInvalid();
        expect(form.rate(1)).toHaveAccessibleDescription(/greater than zero/);
        expect(form.rate(0)).toBeValid();
    },
);

it("refuses the same currency twice, whatever its case, and saves once it is corrected", async () => {
    const form = open({ USD: 5.1 });
    await form.add();
    await form.user.type(form.code(1), "usd");
    await form.user.type(form.rate(1), "6");
    await form.submit();
    expect(form.onSave).not.toHaveBeenCalled();
    expect(form.code(1)).toHaveFocus();
    expect(form.code(1)).toHaveAccessibleDescription("This currency already has a rate");
    await form.user.clear(form.code(1));
    await form.user.type(form.code(1), "eur");
    expect(form.code(1)).toBeValid();
    await form.submit();
    expect(form.onSave).toHaveBeenCalledExactlyOnceWith({ limits, currency: "BRL", rates: { USD: 5.1, EUR: 6 } }, version);
});

it.each(["U$", "USDT"])("refuses the code %s, which is not three letters", async (typed) => {
    const form = open({});
    await form.add();
    await form.user.type(form.code(0), typed);
    await form.user.type(form.rate(0), "6");
    await form.submit();
    expect(form.onSave).not.toHaveBeenCalled();
    expect(form.code(0)).toHaveAccessibleDescription(/three letters/);
});

it("shows saved rates in the person's language and saves them unchanged", async () => {
    const onSave = saving();
    const rates = { USD: 5.1, IDR: 0.0000003, BTC: 612345.67 };
    renderWithIntl(
        <NextIntlClientProvider locale="pt-BR" messages={portuguese}>
            <BudgetForm id="instance-ai" version={version} values={{ limits, currency: "BRL", rates }} onSave={onSave} />
        </NextIntlClientProvider>,
    );
    expect(screen.getAllByLabelText("Câmbio").map((input) => (input as HTMLInputElement).value)).toEqual(["5,1", "0,0000003", "612345,67"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Salvar limites mensais" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ limits, currency: "BRL", rates }, version);
});
