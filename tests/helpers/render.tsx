import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import messages from "../../messages/en.json";

function Intl({ children }: { children: ReactNode }) {
    return (
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
            {children}
        </NextIntlClientProvider>
    );
}

/** Renders a component with the translation provider (English), as it runs inside the app; `rerender` keeps the provider. */
export function renderWithIntl(ui: ReactElement) {
    return render(ui, { wrapper: Intl });
}
