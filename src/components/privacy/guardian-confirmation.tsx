"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

/**
 * The box where whoever answers for a minor confirms being their Guardian, which the service asks for too. The button stays
 * enabled: `given()`, when it is pressed, says whether to go on and otherwise shows the error on the box and takes the focus there.
 *
 * @example
 * const guardian = useGuardianConfirmation(minor);
 * const save = () => guardian.given() && start(…, { guardianConfirmed: guardian.confirmed });
 *
 * {minor && <GuardianConfirmation {...guardian.box} />}
 */
export function useGuardianConfirmation(needed: boolean) {
    const [confirmed, setConfirmed] = useState(false);
    const [missing, setMissing] = useState(false);
    const box = useRef<HTMLElement>(null);
    return {
        confirmed,
        given() {
            if (!needed || confirmed) return true;
            setMissing(true);
            box.current?.focus();
            return false;
        },
        box: {
            boxRef: box,
            confirmed,
            missing,
            onChange(checked: boolean) {
                setConfirmed(checked);
                setMissing(false);
            },
        },
    };
}

export function GuardianConfirmation({ boxRef, confirmed, missing, onChange }: ReturnType<typeof useGuardianConfirmation>["box"]) {
    const t = useTranslations("Consent");
    const errors = useTranslations("Errors.codes");
    const id = useId();
    return (
        <Field data-invalid={missing}>
            <div className="flex items-center gap-2">
                <Checkbox
                    id={id}
                    ref={boxRef}
                    aria-labelledby={`${id}-label`}
                    aria-invalid={missing}
                    checked={confirmed}
                    onCheckedChange={(checked) => onChange(checked === true)}
                />
                <FieldLabel id={`${id}-label`} htmlFor={id}>
                    {t("guardianConfirmation")}
                </FieldLabel>
            </div>
            {missing && <FieldError>{errors("GUARDIAN_CONFIRMATION_REQUIRED")}</FieldError>}
        </Field>
    );
}
