"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { TriangleAlertIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ChurchSlugInput, churchSlugSchema } from "@/features/churches/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { changeChurchSlugAction } from "./actions";
import type { ChurchSettingsData } from "./church-settings-form";

/** The Instance administrator's change of a Church's address, confirmed: links to the old one are not redirected. */
export function ChurchSlugForm({ church, appUrl }: { church: ChurchSettingsData; appUrl: string }) {
    const t = useTranslations("ChurchSettings");
    const common = useTranslations("Common");
    const tChurches = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const input = useRef<HTMLInputElement>(null);
    const [confirming, setConfirming] = useState<string | null>(null);
    const schema = useMemo(() => churchSlugSchema(tValidation), [tValidation]);
    const form = useForm<ChurchSlugInput>({ resolver: zodResolver(schema), defaultValues: { slug: church.slug } });
    const slug = useWatch({ control: form.control, name: "slug" });

    const page = usePageForm(
        form,
        { id: church.id, values: { slug: church.slug }, version: church.version },
        { focus: "slug", fieldOfCode: { CHURCH_SLUG_TAKEN: "slug", CHURCH_SLUG_RESERVED: "slug", CHURCH_SLUG_INVALID: "slug" } },
    );

    function onSubmit({ slug: next }: ChurchSlugInput) {
        if (next === church.slug) {
            toast.success(common("unchanged"));
            return;
        }
        setConfirming(next);
    }

    async function change() {
        const result = await page.save(
            (version) => call(changeChurchSlugAction, church.id, { slug: confirming ?? "" }, version),
            ({ slug, version }) => ({ values: { slug }, version }),
        );
        if (!result.ok) {
            // Another address has to be typed, or the current one loaded: back to the form, which says why
            if (form.getFieldState("slug").invalid || result.code === "STALE_RESOURCE") setConfirming(null);
            // Anything else is told in the question
            else form.clearErrors();
            return result;
        }
        toast.success(t("slugChanged", { url: `${appUrl}/${result.data.slug}` }));
        // The page lives at the new address now: the old one is gone
        router.replace(`/${result.data.slug}/settings`);
        return result;
    }

    return (
        <Card className="max-w-xl">
            <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-6">
                <CardHeader>
                    <CardTitle>{t("slugTitle")}</CardTitle>
                    <CardDescription>{t("slugDescription")}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                    <Controller
                        name="slug"
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor="church-settings-slug">{tChurches("slug")}</FieldLabel>
                                <Input
                                    {...field}
                                    ref={(element) => {
                                        field.ref(element);
                                        input.current = element;
                                    }}
                                    id="church-settings-slug"
                                    autoComplete="off"
                                    spellCheck={false}
                                    aria-invalid={fieldState.invalid}
                                />
                                <FieldDescription>{tChurches("slugHint", { url: `${appUrl}/${slug || "…"}` })}</FieldDescription>
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </Field>
                        )}
                    />
                    <p className="text-muted-foreground flex gap-2 text-sm">
                        <TriangleAlertIcon className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
                        {t("slugWarning")}
                    </p>
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                </CardContent>
                <CardFooter>
                    <Button type="submit" variant="outline">
                        {t("changeSlug")}
                    </Button>
                </CardFooter>
            </form>
            <ConfirmDialog
                open={confirming !== null}
                onOpenChange={(open) => !open && setConfirming(null)}
                title={t("slugConfirmTitle", { url: `${appUrl}/${confirming ?? ""}` })}
                description={t("slugConfirmDescription", { url: `${appUrl}/${church.slug}` })}
                confirmLabel={t("changeSlug")}
                destructive
                finalFocus={() => (form.getFieldState("slug").invalid ? input.current : true)}
                onConfirm={change}
            />
            {page.question}
        </Card>
    );
}
