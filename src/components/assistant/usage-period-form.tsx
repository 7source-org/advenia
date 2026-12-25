"use client";

import Form from "next/form";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { UsageQuery } from "@/features/assistant/schemas";
import { usagePeriodProblem } from "@/features/assistant/usage-period";

const ends = ["from", "to"] as const;
type End = (typeof ends)[number];

/**
 * The period of a usage report. It changes the address inside the application, and one no report covers is refused beside its
 * field. Before the page is interactive the browser submits it by itself, as a GET, and the page says what is wrong with it.
 */
export function UsagePeriodForm({ from, to }: UsageQuery) {
    const t = useTranslations("AssistantUsage");
    const errors = useTranslations("Errors.codes");
    const validation = useTranslations("Validation");
    const addressWith = useAddressWith();
    const { replace } = useListAddress();
    const id = useId();
    const form = useRef<HTMLFormElement>(null);
    const [refusal, setRefusal] = useState<{ end: End; text: string }>();
    const field = (end: End) => form.current!.elements.namedItem(end) as HTMLInputElement;
    /** The period these fields show or have just asked for */
    const shown = useRef(`${from} ${to}`);

    // The page changed elsewhere (the menu, Back): the fields follow. What is chosen after one's own period stays
    useEffect(() => {
        if (shown.current === `${from} ${to}`) return;
        shown.current = `${from} ${to}`;
        field("from").value = from;
        field("to").value = to;
        setRefusal(undefined);
    }, [from, to]);

    function refuse(end: End, text: string) {
        setRefusal({ end, text });
        field(end).focus();
    }
    function submit(event: FormEvent) {
        event.preventDefault();
        const asked = { from: field("from").value, to: field("to").value };
        const invalid = ends.find((end) => Number.isNaN(Date.parse(asked[end])));
        if (invalid) return refuse(invalid, validation("dateInvalid"));
        const problem = usagePeriodProblem(asked);
        if (problem) return refuse("to", errors(problem));
        setRefusal(undefined);
        shown.current = `${asked.from} ${asked.to}`;
        replace(addressWith(asked));
    }

    return (
        <Form
            ref={form}
            action=""
            prefetch={false}
            noValidate
            onSubmit={submit}
            aria-label={t("period")}
            className="flex flex-wrap items-start gap-3">
            {ends.map((end) => {
                const refused = refusal?.end === end;
                return (
                    <Field key={end} className="w-auto max-w-60" data-invalid={refused}>
                        <FieldLabel htmlFor={`${id}-${end}`}>{t(end)}</FieldLabel>
                        <Input
                            id={`${id}-${end}`}
                            name={end}
                            type="date"
                            required
                            defaultValue={end === "from" ? from : to}
                            aria-invalid={refused}
                        />
                        {refused && <FieldError>{refusal.text}</FieldError>}
                    </Field>
                );
            })}
            {/* On the line of the fields, whatever the height of an error under them */}
            <Button type="submit" variant="outline" className="mt-7">
                {t("show")}
            </Button>
        </Form>
    );
}
