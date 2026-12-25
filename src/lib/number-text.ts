import type { useFormatter, useTranslations } from "next-intl";
import { z } from "zod";

type Validation = ReturnType<typeof useTranslations<"Validation">>;
type Limits = {
    min: number;
    max: number;
    /** Whole numbers only */
    whole?: boolean;
};

/** A number as typed, with a decimal comma or point and no thousands separator; undefined when it is anything else. */
export const parseNumber = (typed: string) => {
    const text = typed.trim();
    return /^\d+([.,]\d+)?$/.test(text) ? Number(text.replace(",", ".")) : undefined;
};

/** Formats a number as the person writes it in a field: neither grouped nor rounded, so saving it back changes nothing. */
export const numberAsTyped = (value: number | null | undefined, format: Pick<ReturnType<typeof useFormatter>, "number">) =>
    typeof value === "number" ? format.number(value, { useGrouping: false, maximumFractionDigits: 20 }) : "";

function read(typed: string, { min, max, whole = false }: Limits, t: Validation, context: z.RefinementCtx) {
    const value = parseNumber(typed);
    if (value !== undefined && value >= min && value <= max && (!whole || Number.isInteger(value))) return value;
    context.addIssue({ code: "custom", message: t(whole ? "wholeNumber" : "numberBetween", { min, max }) });
    return z.NEVER;
}

/**
 * The field of a number typed as text (`<Input inputMode="numeric">`): a native number field gives an empty text for what it
 * can't understand, which would pass for "no limit". Its error says the limits.
 */
export const numberText = (t: Validation, limits: Limits) => z.string().transform((typed, context) => read(typed, limits, t, context));

/** The same, where an empty field means none (null). */
export const optionalNumberText = (t: Validation, limits: Limits) =>
    z.string().transform((typed, context) => (typed.trim() ? read(typed, limits, t, context) : null));
