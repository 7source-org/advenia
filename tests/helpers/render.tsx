import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import type { Locale } from "@/i18n/config";
import { formats } from "@/i18n/formats";
import en from "../../messages/en.json";
import es from "../../messages/es-419.json";
import pt from "../../messages/pt-BR.json";

const messages = { en, "pt-BR": pt, "es-419": es };

/** Renders a component with the translation provider (English and UTC by default), as it runs inside the app; `rerender` keeps the provider. */
export function renderWithIntl(ui: ReactElement, locale: Locale = "en", timeZone = "UTC") {
    return render(ui, {
        wrapper: ({ children }: { children: ReactNode }) => (
            <NextIntlClientProvider locale={locale} timeZone={timeZone} formats={formats} messages={messages[locale]}>
                {children}
            </NextIntlClientProvider>
        ),
    });
}
