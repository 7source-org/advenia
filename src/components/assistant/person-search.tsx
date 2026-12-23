"use client";

import { useTranslations } from "next-intl";
import { searchKnowledgePeopleAction } from "@/app/(app)/[church]/knowledge/actions";
import { PersonCombobox } from "@/components/person-combobox";

type PersonSearchProps = { id: string; churchId: string; onChoose: (person: { id: string; name: string }) => void };

/** Finds a person of the Church for a Knowledge screen, which keeps those chosen itself: the field starts again. */
export function PersonSearch({ id, churchId, onChoose }: PersonSearchProps) {
    const t = useTranslations("Knowledge");
    return (
        <PersonCombobox
            id={id}
            placeholder={t("searchPeople")}
            search={(text) => searchKnowledgePeopleAction(churchId, text)}
            value={null}
            onChoose={(person) => person && onChoose(person)}
            emptyMessage={t("noPeople")}
        />
    );
}
