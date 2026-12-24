import type messages from "../../messages/en.json";
import type { Locale } from "./config";
import type { formats } from "./formats";

// Type-safe translations: an unknown key in t("...") becomes a TypeScript error.
// A date format that is not one of the three in ./formats.ts is one too.
// en.json is the source of truth; the other locales are checked by messages.test.ts.
declare module "next-intl" {
    interface AppConfig {
        Locale: Locale;
        Messages: typeof messages;
        Formats: typeof formats;
    }
}
