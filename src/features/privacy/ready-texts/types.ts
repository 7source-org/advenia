import type { Locale } from "@/i18n/config";

/** A ready text as shipped: an HTML template within the notice's allowlist, with its placeholders. */
export type ReadyTextSource = {
    /** Which text it is (`brazil-lgpd`, `generic`): one per (country, locale) together with `locale` */
    id: string;
    /** ISO 3166-1 alpha-2 country it is written for (null: every other country) */
    country: string | null;
    locale: Locale;
    /** Bumped on every change to the text */
    version: number;
    /** `{{churchName}}` (HTML-escaped) and `{{retentionPeriod}}` (this phrase, for months or null: never) */
    template: string;
    retentionPeriod: (months: number | null) => string;
};
