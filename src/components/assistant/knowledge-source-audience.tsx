"use client";

import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Named, SourceValues } from "./knowledge-api";
import { PersonSearch } from "./person-search";

const visibilities = ["church", "leaders", "administrators", "ministries", "persons"] as const;

type AudienceProps = {
    churchId: string;
    ministries: Named[];
    /** Whether "Specific people" is offered */
    choosesPeople: boolean;
    /** The people the source already has as readers */
    readers: Named[];
};

/** Who may read a source: everyone, an office, some Ministries or, for who may list the Church's people, some of them. */
export function SourceAudienceFields({ churchId, ministries, choosesPeople, readers }: AudienceProps) {
    const t = useTranslations("Knowledge");
    const id = useId();
    const { control, setValue } = useFormContext<SourceValues>();
    const [people, setPeople] = useState(readers);
    const visibility = useWatch({ control, name: "visibility" });
    const offered = visibilities.filter((value) => value !== "persons" || choosesPeople);
    const visibilityItems = Object.fromEntries(offered.map((value) => [value, t(value)]));
    return (
        <>
            <Controller
                name="visibility"
                control={control}
                render={({ field }) => (
                    <Field>
                        <FieldLabel htmlFor={`${id}-visibility`}>{t("visibility")}</FieldLabel>
                        <Select
                            items={visibilityItems}
                            value={field.value}
                            onValueChange={(value) => {
                                field.onChange(value);
                                setValue("targets", [], { shouldDirty: true });
                                setPeople([]);
                            }}>
                            <SelectTrigger id={`${id}-visibility`} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {offered.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {t(value)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                )}
            />
            {visibility === "ministries" && (
                <Controller
                    name="targets"
                    control={control}
                    render={({ field, fieldState }) => (
                        <FieldSet data-invalid={fieldState.invalid}>
                            <FieldLegend variant="label">{t("chooseMinistries")}</FieldLegend>
                            <div className="grid max-h-48 gap-2 overflow-auto sm:grid-cols-2">
                                {ministries.map((ministry) => (
                                    <Field key={ministry.id} orientation="horizontal">
                                        <Checkbox
                                            id={`${id}-ministry-${ministry.id}`}
                                            aria-labelledby={`${id}-ministry-${ministry.id}-label`}
                                            checked={field.value.includes(ministry.id)}
                                            onCheckedChange={(checked) =>
                                                field.onChange(
                                                    checked
                                                        ? [...field.value, ministry.id]
                                                        : field.value.filter((target) => target !== ministry.id),
                                                )
                                            }
                                        />
                                        <FieldLabel id={`${id}-ministry-${ministry.id}-label`} htmlFor={`${id}-ministry-${ministry.id}`}>
                                            {ministry.name}
                                        </FieldLabel>
                                    </Field>
                                ))}
                            </div>
                            <FieldError errors={[fieldState.error]} />
                        </FieldSet>
                    )}
                />
            )}
            {visibility === "persons" && (
                <Controller
                    name="targets"
                    control={control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-people`}>{t("choosePeople")}</FieldLabel>
                            <PersonSearch
                                id={`${id}-people`}
                                churchId={churchId}
                                onChoose={(person) => {
                                    if (field.value.includes(person.id)) return;
                                    setPeople((chosen) => [...chosen, person]);
                                    field.onChange([...field.value, person.id]);
                                }}
                            />
                            <ul className="flex flex-wrap gap-2" aria-label={t("chosenPeople")}>
                                {people
                                    .filter((person) => field.value.includes(person.id))
                                    .map((person) => (
                                        <li key={person.id}>
                                            <Badge variant="secondary" className="h-7 gap-1 overflow-visible">
                                                {person.name}
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon-xs"
                                                    className="-mr-1.5"
                                                    aria-label={t("removePerson", { name: person.name })}
                                                    onClick={() => {
                                                        field.onChange(field.value.filter((target) => target !== person.id));
                                                        // The button goes away: the search is where another person is chosen
                                                        document.getElementById(`${id}-people`)?.focus();
                                                    }}>
                                                    <XIcon aria-hidden="true" />
                                                </Button>
                                            </Badge>
                                        </li>
                                    ))}
                            </ul>
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
            )}
        </>
    );
}

/** The readers of a source for specific people, for an editor who may not choose people: saving leaves them as they are. */
export function KeptReaders({ readers }: { readers: Named[] }) {
    const t = useTranslations("Knowledge");
    return (
        <FieldSet className="gap-2">
            <FieldLegend variant="label">{t("visibility")}</FieldLegend>
            <p>{t("persons")}</p>
            <ul className="flex flex-wrap gap-2" aria-label={t("chosenPeople")}>
                {readers.map(({ id, name }) => (
                    <li key={id}>
                        <Badge variant="secondary">{name}</Badge>
                    </li>
                ))}
            </ul>
            <FieldDescription>{t("readersKept")}</FieldDescription>
        </FieldSet>
    );
}
