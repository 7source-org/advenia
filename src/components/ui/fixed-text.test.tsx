import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import es from "../../../messages/es-419.json";
import ptBR from "../../../messages/pt-BR.json";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./dialog";
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger } from "./sidebar";
import { Toaster } from "./sonner";

let phone = false;
beforeEach(() => {
    phone = false;
    vi.stubGlobal("matchMedia", (media: string) => ({
        matches: phone && media.includes("max-width"),
        media,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
    }));
});
afterEach(() => vi.unstubAllGlobals());

const languages = [
    {
        locale: "en",
        messages: en,
        close: "Close",
        toggle: "Toggle Sidebar",
        toast: "Close toast",
        menu: "Menu",
        description: "The pages you can open.",
    },
    {
        locale: "pt-BR",
        messages: ptBR,
        close: "Fechar",
        toggle: "Mostrar ou ocultar o menu",
        toast: "Fechar aviso",
        menu: "Menu",
        description: "As páginas que você pode abrir.",
    },
    {
        locale: "es-419",
        messages: es,
        close: "Cerrar",
        toggle: "Mostrar u ocultar el menú",
        toast: "Cerrar aviso",
        menu: "Menú",
        description: "Las páginas que puedes abrir.",
    },
] as const;

for (const { locale, messages, ...text } of languages) {
    const show = (ui: ReactNode) =>
        render(
            <NextIntlClientProvider locale={locale} timeZone="UTC" messages={messages}>
                {ui}
            </NextIntlClientProvider>,
        );

    it(`names the buttons that close a dialog in ${locale}`, () => {
        show(
            <Dialog open>
                <DialogContent>
                    <DialogTitle>{locale}</DialogTitle>
                    <DialogFooter showCloseButton />
                </DialogContent>
            </Dialog>,
        );
        expect(screen.getAllByRole("button", { name: text.close })).toHaveLength(2);
    });

    it(`names the menu on a phone, and the buttons that open and close it, in ${locale}`, async () => {
        phone = true;
        show(
            <SidebarProvider>
                <Sidebar />
                <SidebarTrigger />
            </SidebarProvider>,
        );
        await userEvent.click(screen.getByRole("button", { name: text.toggle }));
        const menu = await screen.findByRole("dialog", { name: text.menu, description: text.description });
        expect(within(menu).getByRole("button", { name: text.close })).toBeInTheDocument();
    });

    it(`names the edge that collapses the menu in ${locale}`, () => {
        show(
            <SidebarProvider>
                <SidebarRail />
            </SidebarProvider>,
        );
        expect(screen.getByRole("button", { name: text.toggle })).toHaveAttribute("title", text.toggle);
    });

    it(`names the button that closes a toast in ${locale}`, async () => {
        show(<Toaster closeButton />);
        act(() => void toast("Saved"));
        expect(await screen.findByRole("button", { name: text.toast })).toBeInTheDocument();
        act(() => void toast.dismiss());
    });
}
