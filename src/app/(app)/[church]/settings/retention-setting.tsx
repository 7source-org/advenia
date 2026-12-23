"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { RETENTION_MONTHS, retentionMonthsSchema } from "@/features/privacy/schemas";
import type { Church } from "@/features/churches/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { previewRetentionAction, updateRetentionAction } from "./actions";

export function RetentionSetting({
    churchId,
    version,
    initial,
    canEdit,
}: {
    churchId: string;
    version: string;
    initial: Church["retentionMonths"];
    canEdit: boolean;
}) {
    const t = useTranslations("Privacy");
    const call = useServerAction();
    const format = useFormatter();
    const router = useRouter();
    const [value, setValue] = useState<Church["retentionMonths"]>(initial);
    const [preview, setPreview] = useState<{ count: number; removalDate: string | null } | null>(null);
    const [pending, start] = useTransition();
    const shortening = value !== null && (initial === null || value < initial);
    const items = RETENTION_MONTHS.map((months) => ({ value: String(months), label: t("retentionMonths", { months }) }));
    items.push({ value: "never", label: t("retentionNever") });
    return (
        <div className="flex flex-col items-start gap-3 border-b pb-4">
            <Field>
                <FieldLabel id="retention-label">{t("retentionTitle")}</FieldLabel>
                <Select
                    items={items}
                    value={value === null ? "never" : String(value)}
                    disabled={pending || !canEdit}
                    onValueChange={(next) => {
                        if (next === null) return;
                        setValue(retentionMonthsSchema.parse(next === "never" ? null : Number(next)));
                        setPreview(null);
                    }}>
                    <SelectTrigger aria-labelledby="retention-label">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {items.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                                {item.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </Field>
            {value === null && <p className="text-sm text-muted-foreground">{t("retentionNeverReminder")}</p>}
            {preview && (
                <p role="status">
                    {preview.removalDate
                        ? t("retentionPreviewCount", {
                              count: preview.count,
                              date: format.dateTime(new Date(preview.removalDate), { dateStyle: "long" }),
                          })
                        : t("retentionPreviewEmpty")}
                </p>
            )}
            {canEdit && (
                <Button
                    variant="outline"
                    disabled={pending || value === initial}
                    onClick={() =>
                        start(async () => {
                            if (shortening && !preview) {
                                const result = await call(previewRetentionAction, churchId, value);
                                if (!result.ok) toastFailure(result);
                                else setPreview({ count: result.data.count, removalDate: result.data.removalDate?.toISOString() ?? null });
                                return;
                            }
                            const result = await call(updateRetentionAction, churchId, value, version);
                            if (!result.ok) toastFailure(result);
                            else {
                                toast.success(t("retentionSaved"));
                                setPreview(null);
                                router.refresh();
                            }
                        })
                    }>
                    {shortening && !preview ? t("retentionPreview") : t("retentionSave")}
                </Button>
            )}
        </div>
    );
}
