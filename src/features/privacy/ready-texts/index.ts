import type { Locale } from "@/i18n/config";
import { brazilLgpdPtBr } from "./brazil-lgpd.pt-BR";
import { genericEn } from "./generic.en";
import { genericEs419 } from "./generic.es-419";
import { genericPtBr } from "./generic.pt-BR";
import type { ReadyTextSource } from "./types";

// The ready texts Advenia ships for a Church's Privacy notice, one per (country, locale). Texts for other countries
// come by reviewed contribution: add the file and its entry here.

const READY_TEXTS: readonly ReadyTextSource[] = [brazilLgpdPtBr, genericEn, genericPtBr, genericEs419];

/** A ready text filled in for one Church. */
export type ReadyText = { id: string; version: number; locale: Locale; html: string };

const escapeHtml = (value: string) =>
    value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/**
 * The ready text for a Church: the one written for its country in its default language (Brazil in pt-BR, for the
 * LGPD), else the generic text in its default language; filled with its name and retention period (months; null:
 * never).
 */
export function readyTextFor(
    church: { name: string; country: string; defaultLanguage: Locale },
    retentionMonths: number | null,
): ReadyText {
    const source =
        READY_TEXTS.find(({ country, locale }) => country === church.country && locale === church.defaultLanguage) ??
        READY_TEXTS.find(({ country, locale }) => country === null && locale === church.defaultLanguage);
    // Every shipped locale has a generic text (ready-texts.test.ts)
    if (!source) throw new Error(`No ready text for ${church.defaultLanguage}`);
    const html = source.template
        .replaceAll("{{churchName}}", escapeHtml(church.name))
        .replaceAll("{{retentionPeriod}}", escapeHtml(source.retentionPeriod(retentionMonths)));
    return { id: source.id, version: source.version, locale: source.locale, html };
}

/** Every shipped ready text, unfilled (for tests). */
export const readyTextSources = READY_TEXTS;
