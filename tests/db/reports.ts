import { vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { implicitPositionId } from "@/features/services/plan";
import { administeredChurch, linkLogin, regularLogin } from "./factories";

/**
 * The Church the Reports tests start from, on 2028-06-01 (the clock set, so its Services are still to come): in
 * America/Sao_Paulo, its administrator not requiring Consent, with Sound (one Operator) and Music (its implicit
 * Position). `member` links a person with a login serving in the given Ministries, with their own Church context.
 */
export async function reportsChurch() {
    vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
    const { church, context } = await administeredChurch();
    await updateChurch(context.actor, church.id, { requireConsent: false });
    const admin = await resolveChurchContext(context.actor, { id: church.id });
    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const music = await createMinistry(admin, { name: "Music", icon: "music", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 1 });
    const singer = implicitPositionId(music.id);

    const member = async (name: string, ministryIds: string[]) => {
        const login = await regularLogin({ name });
        await linkLogin(login.login, church);
        for (const ministryId of ministryIds) await addMinistryPerson(admin, ministryId, { personId: login.login.personId });
        return { personId: login.login.personId, actor: login.actor, context: await resolveChurchContext(login.actor, { id: church.id }) };
    };
    return { church, admin, sound, music, operator, singer, member };
}
