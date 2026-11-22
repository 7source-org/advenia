import type messages from "../../messages/en.json";
import type { Locale } from "./config";

// Type-safe translations: an unknown key in t("...") becomes a TypeScript error.
// en.json is the source of truth; the other locales are checked by messages.test.ts.
declare module "next-intl" {
    interface AppConfig {
        Locale: Locale;
        Messages: typeof messages;
    }
}
