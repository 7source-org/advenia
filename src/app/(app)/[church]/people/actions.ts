"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type RegisterPersonInput, registerPersonSchema } from "@/features/persons/schemas";
import { registerPerson } from "@/features/persons/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

/** Registers a Person; a refusal keeps its code and details (`EMAIL_TAKEN`, `POSSIBLE_DUPLICATE`) for the form. */
export async function registerPersonAction(churchId: string, input: RegisterPersonInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const person = await registerPerson(context, registerPersonSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/people`);
        return { id: person.id, name: person.name };
    });
}
