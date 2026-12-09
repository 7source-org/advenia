import type { Prisma } from "@prisma/client";
import type { Locale } from "@/i18n/config";
import { db } from "@/lib/db";
import { readMetaSettings } from "./meta-settings";
import { META_LANGUAGES, META_TEMPLATES, metaPublicOrigin, type MetaTemplateName } from "./meta-templates";
import type { MetaTemplateVariant } from "./schemas";

type Tx = Prisma.TransactionClient;

export const variantSelect = {
    businessAccountId: true,
    metaName: true,
    metaLanguage: true,
    origin: true,
    metaTemplateId: true,
    status: true,
    category: true,
    providerReason: true,
    statusEventAt: true,
    categoryEventAt: true,
    submittedAt: true,
} satisfies Prisma.MetaTemplateSelect;
type VariantRow = Prisma.MetaTemplateGetPayload<{ select: typeof variantSelect }>;

/** Meta's template statuses, from its API and its status events; anything else leaves the recorded status. */
export const metaStatuses: Record<string, Exclude<MetaTemplateVariant["status"], "notSubmitted">> = {
    APPROVED: "approved",
    REINSTATED: "approved",
    PENDING: "pending",
    IN_APPEAL: "pending",
    REJECTED: "rejected",
    PAUSED: "paused",
    LIMIT_EXCEEDED: "paused",
    DISABLED: "disabled",
    PENDING_DELETION: "disabled",
    DELETED: "disabled",
    ARCHIVED: "disabled",
};

export function variantView(
    name: MetaTemplateName,
    locale: Locale,
    row: VariantRow | null,
    { origin, account, canSubmit }: { origin: string | null; account: string | null; canSubmit: boolean },
): MetaTemplateVariant {
    const { link } = META_TEMPLATES[name];
    // A submission to another business account was never reviewed by the current one
    if (row && row.businessAccountId !== account) row = null;
    const originChanged = !!row && link && row.origin !== origin;
    const reason: MetaTemplateVariant["reason"] = !row
        ? "notSubmitted"
        : originChanged
          ? "originChanged"
          : row.status !== "approved"
            ? (row.status as Exclude<MetaTemplateVariant["status"], "notSubmitted" | "approved">)
            : row.category !== "UTILITY"
              ? "marketing"
              : null;
    const resubmittable = reason === "notSubmitted" || reason === "originChanged" || reason === "rejected" || reason === "marketing";
    return {
        name,
        locale,
        metaLanguage: META_LANGUAGES[locale],
        link,
        status: (row?.status as MetaTemplateVariant["status"]) ?? "notSubmitted",
        category: row?.category ?? null,
        sendable: reason === null,
        reason,
        providerReason: row?.providerReason ?? null,
        submittable: canSubmit && resubmittable && (!link || !!origin),
        submittedAt: row?.submittedAt.toISOString() ?? null,
    };
}

/**
 * Whether new sends may use this variant now: approved, classified Utility and, with a link, approved for the current
 * public origin. Otherwise the reason the WhatsApp send is skipped.
 */
export async function metaTemplateAvailability(name: MetaTemplateName, locale: Locale, client: Tx = db) {
    const [row, { businessAccountId }] = await Promise.all([
        client.metaTemplate.findUnique({ where: { name_locale: { name, locale } }, select: variantSelect }),
        readMetaSettings(client),
    ]);
    const view = variantView(name, locale, row, { origin: metaPublicOrigin(), account: businessAccountId, canSubmit: false });
    return view.sendable && row
        ? { sendable: true as const, metaName: row.metaName, metaLanguage: row.metaLanguage, origin: row.origin }
        : { sendable: false as const, reason: view.reason! };
}
