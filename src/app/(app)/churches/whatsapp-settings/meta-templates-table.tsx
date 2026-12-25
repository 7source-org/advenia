"use client";

import { useTranslations } from "next-intl";
import { type Dispatch, type SetStateAction, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ClientDataTable, type DataTableColumn, ProseCell } from "@/components/data-table";
import { RowVerb } from "@/components/row-verb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { MetaTemplateVariant } from "@/features/whatsapp/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { localeNames } from "@/i18n/config";
import { submitTemplateVariantAction } from "./actions";

type Catalogue = { origin: string | null; variants: MetaTemplateVariant[] };

type SetVariants = Dispatch<SetStateAction<MetaTemplateVariant[]>>;
type Row = MetaTemplateVariant & { templateName: string };

function SubmitButton({ variant, setVariants }: { variant: MetaTemplateVariant; setVariants: SetVariants }) {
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
                    const next = result.data;
                    setVariants((current) => current.map((row) => (row.name === next.name && row.locale === next.locale ? next : row)));
                    toast.success(t("submitted"));
                })
            }>
            <RowVerb of={t("templateVariant", { template: t(`templateNames.${variant.name}`), language: localeNames[variant.locale] })}>
                {t(variant.status === "notSubmitted" ? "submit" : "resubmit")}
            </RowVerb>
        </Button>
    );
}

function Header({ column }: { column: "template" | "language" | "status" | "category" | "note" | "submit" }) {
    const t = useTranslations("WhatsApp");
    return t(column);
}

function Status({ variant }: { variant: MetaTemplateVariant }) {
    const t = useTranslations("WhatsApp");
    return <Badge variant={variant.sendable ? "default" : "outline"}>{t(`templateStatus.${variant.status}`)}</Badge>;
}

function Note({ variant }: { variant: MetaTemplateVariant }) {
    const t = useTranslations("WhatsApp");
    return (
        <ProseCell className="max-w-sm text-sm text-muted-foreground">
            {variant.reason && <p>{t(`templateReason.${variant.reason}`)}</p>}
            {variant.providerReason && <p>{variant.providerReason}</p>}
        </ProseCell>
    );
}

const columnsFor = (setVariants: SetVariants): DataTableColumn<Row>[] => [
    { accessorKey: "templateName", header: () => <Header column="template" /> },
    { id: "language", header: () => <Header column="language" />, accessorFn: (row) => `${localeNames[row.locale]} (${row.metaLanguage})` },
    { accessorKey: "status", header: () => <Header column="status" />, cell: ({ row }) => <Status variant={row.original} /> },
    { id: "category", header: () => <Header column="category" />, accessorFn: (row) => row.category ?? "—" },
    { id: "note", header: () => <Header column="note" />, enableSorting: false, cell: ({ row }) => <Note variant={row.original} /> },
    {
        id: "actions",
        header: () => (
            <span className="sr-only">
                <Header column="submit" />
            </span>
        ),
        enableSorting: false,
        cell: ({ row }) => <SubmitButton variant={row.original} setVariants={setVariants} />,
    },
];

export function MetaTemplatesTable({ catalogue, needsCredentials }: { catalogue: Catalogue; needsCredentials: boolean }) {
    const t = useTranslations("WhatsApp");
    const [variants, setVariants] = useState(catalogue.variants);
    // The translated name is in the data: the table sorts by it
    const rows = useMemo(
        () => variants.map((variant): Row => ({ ...variant, templateName: t(`templateNames.${variant.name}`) })),
        [variants, t],
    );
    const columns = useMemo(() => columnsFor(setVariants), []);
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
                <ClientDataTable columns={columns} data={rows} pageSize={20} />
            </CardContent>
        </Card>
    );
}
