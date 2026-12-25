"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { MinistryCatalogKey, MinistryColor, MinistryIcon } from "@/features/ministries/schemas";
import { MinistryTile } from "./ministry-appearance";

export type MinistryCatalogOption = { key: MinistryCatalogKey; name: string; icon: MinistryIcon; color: MinistryColor };

type MinistryCatalogChecklistProps = {
    options: MinistryCatalogOption[];
    /** The keys ticked */
    value: MinistryCatalogKey[];
    onChange: (keys: MinistryCatalogKey[]) => void;
    /** Prefix of the checkboxes' ids (unique in the page) */
    idPrefix: string;
};

/** Default Ministries to tick, each with its icon tile in its colour and its name (create-Church and "Add from catalogue"). */
export function MinistryCatalogChecklist({ options, value, onChange, idPrefix }: MinistryCatalogChecklistProps) {
    // In the catalogue's order: one unticked and ticked again is no change
    const tick = (ticked: MinistryCatalogKey, checked: boolean) =>
        options.map(({ key }) => key).filter((key) => (key === ticked ? checked : value.includes(key)));

    return (
        <div className="grid gap-2 sm:grid-cols-2">
            {options.map(({ key, name, icon, color }) => {
                const id = `${idPrefix}-${key}`;
                return (
                    <Field key={key} orientation="horizontal" className="items-center">
                        {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                        <Checkbox
                            id={id}
                            aria-labelledby={`${id}-label`}
                            checked={value.includes(key)}
                            onCheckedChange={(checked) => onChange(tick(key, checked))}
                        />
                        <FieldLabel id={`${id}-label`} htmlFor={id} className="flex items-center gap-2 font-normal">
                            <MinistryTile icon={icon} color={color} size="sm" />
                            {name}
                        </FieldLabel>
                    </Field>
                );
            })}
        </div>
    );
}
