"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { MetaTemplateVariant } from "@/features/whatsapp/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { localeNames } from "@/i18n/config";
import { submitTemplateVariantAction } from "./actions";

type Catalogue = { origin: string | null; variants: MetaTemplateVariant[] };

function SubmitButton({ variant, onSubmitted }: { variant: MetaTemplateVariant; onSubmitted: (next: MetaTemplateVariant) => void }) {
    const t = useTranslations("WhatsApp");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();
    if (!variant.submittable) return null;
    return (
        <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
                startTransition(async () => {
                    const result = await call(submitTemplateVariantAction, variant.name, variant.locale);
                    if (!result.ok) {
                        toastFailure(result);
                        return;
                    }
                    onSubmitted(result.data);
                    toast.success(t("submitted"));
                })
            }>
            {t(variant.status === "notSubmitted" ? "submit" : "resubmit")}
            <span className="sr-only">
                {" "}
                {t("templateVariant", { template: t(`templateNames.${variant.name}`), language: localeNames[variant.locale] })}
            </span>
        </Button>
    );
}

export function MetaTemplatesTable({ catalogue, needsCredentials }: { catalogue: Catalogue; needsCredentials: boolean }) {
    const t = useTranslations("WhatsApp");
    const [variants, setVariants] = useState(catalogue.variants);
    const replace = (next: MetaTemplateVariant) =>
        setVariants((current) => current.map((row) => (row.name === next.name && row.locale === next.locale ? next : row)));
    const columns = useMemo<DataTableColumn<MetaTemplateVariant>[]>(
        () => [
            { id: "template", header: t("template"), accessorFn: (row) => t(`templateNames.${row.name}`) },
            { id: "language", header: t("language"), accessorFn: (row) => `${localeNames[row.locale]} (${row.metaLanguage})` },
            {
                id: "status",
                header: t("status"),
                accessorKey: "status",
                cell: ({ row }) => (
                    <Badge variant={row.original.sendable ? "default" : "outline"}>{t(`templateStatus.${row.original.status}`)}</Badge>
                ),
            },
            { id: "category", header: t("category"), accessorFn: (row) => row.category ?? "—" },
            {
                id: "note",
                header: t("note"),
                enableSorting: false,
                cell: ({ row }) => (
                    <div className="max-w-sm text-sm text-muted-foreground">
                        {row.original.reason && <p>{t(`templateReason.${row.original.reason}`)}</p>}
                        {row.original.providerReason && <p>{row.original.providerReason}</p>}
                    </div>
                ),
            },
            {
                id: "actions",
                header: () => <span className="sr-only">{t("submit")}</span>,
                enableSorting: false,
                cell: ({ row }) => <SubmitButton variant={row.original} onSubmitted={replace} />,
            },
        ],
        [t],
    );
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("templatesTitle")}</CardTitle>
                <CardDescription>
                    {t("templatesDescription")}{" "}
                    {catalogue.origin ? t("templatesOrigin", { origin: catalogue.origin }) : t("templatesOriginMissing")}
                    {needsCredentials && ` ${t("templatesNeedCredentials")}`}
                </CardDescription>
            </CardHeader>
            <CardContent>
                <DataTable columns={columns} data={variants} pageSize={20} />
            </CardContent>
        </Card>
    );
}
