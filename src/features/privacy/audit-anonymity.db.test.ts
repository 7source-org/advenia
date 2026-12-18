import { closeAssistant, phoneChanged, updateChurchAssistant, updateAssistantAccess } from "@/features/assistant/service";
import { assistantRows } from "@test/db/assistant";
import { describe, expect, it, vi } from "vitest";
import { getChurchImport, runChurchImport, startChurchImport } from "@/features/church-transfer/church-import";
import { downloadChurchExport, requestChurchExport, runChurchExport } from "@/features/church-transfer/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader, updateMinistryPersonPositions } from "@/features/ministries/service";
import { cancelInvitation, registerPerson, sendInvitation, updateMyProfile, updatePerson } from "@/features/persons/service";
import { createPosition } from "@/features/positions/service";
import { runUnsentInvitations, sendUnsentInvitations } from "@/features/persons/unsent-invitations";
import { participationQuery } from "@/features/reports/schemas";
import { participationReport } from "@/features/reports/service";
import { singleAutoFillPreviewQuery } from "@/features/schedules/schemas";
import {
    addAssignment,
    applySingleScheduleAutoFill,
    previewSingleScheduleAutoFill,
    publishSchedule,
    removeAssignment,
    respondToAssignment,
} from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService } from "@/features/services/service";
import { acceptSwap, createSwap, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { createUpload } from "@/features/uploads/service";
import { createMyUnavailability, deleteMyUnavailability, updateMyUnavailability } from "@/features/unavailability/service";
import { updateUser } from "@/features/users/service";
import { db } from "@/lib/db";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import { publishNotice, removePerson, resendPendingConsent } from "./service";

// Audit anonymity: the audit log outlives the data it describes, so its metadata carries field
// names, ids, enums, counts and dates, never a personal value. Running the person and removal scenarios with
// recognisable personal values, none may appear in any entry.

vi.mock("@/lib/storage", () => import("@test/helpers/memory-storage"));

/** Personal values of the fixtures, as typed and as stored. */
const PERSONAL = {
    name: "Zélia Quintanilha",
    newName: "Zélia Q. Barros",
    email: "zelia.quintanilha@example.com",
    newEmail: "zelia.barros@example.com",
    phone: "(11) 97321-4455",
    storedPhone: "+5511973214455",
    newPhone: "+5511962227788",
    birthDate: "1984-03-09",
    notes: "Alergia a amendoim",
    churchOffice: "Diaconisa",
    guestFrom: "IASD Jardim Esperança",
    loginName: "Otávio Mendonça",
    loginNewName: "Otávio M. Lacerda",
    loginPhone: "+5511955443322",
    loginBirthDate: "1979-11-23",
    contactName: "Lucimar Fagundes",
    contactEmail: "lucimar.fagundes@example.com",
    contactPhone: "+5511944332211",
    unavailabilityReason: "Sessão de quimioterapia",
    unavailabilityNewReason: "Consulta no oncologista",
    unavailabilityStart: "2099-05-14",
    unavailabilityEnd: "2099-05-21",
    unavailabilityFrom: "18:45",
    unavailabilityUntil: "20:15",
    swapCounterpartName: "Beatriz Alencar",
    swapCounterpartEmail: "beatriz.alencar@example.com",
    swapReasonAccept: "Internação da minha mãe no sábado",
    swapReasonRefuse: "Cirurgia odontológica marcada",
    swapReasonWithdraw: "Viagem urgente para Curitiba",
    swapReasonVoid: "Exame cardiológico inadiável",
    exportPassword: "frase secreta da exportação",
};

describe("audit metadata", () => {
    it("never carries a personal value through registering, editing, inviting, deactivating and removing people, nor the contact", async () => {
        const church = await createChurchRow();
        const admin = await regularLogin({ name: "Ana Admin" });
        await linkLogin(admin.login, church, { churchAdministrator: true });
        const context = await resolveChurchContext(admin.actor, { id: church.id });
        await updateChurchAssistant(context, { support: PERSONAL.contactEmail, instructions: PERSONAL.notes });
        await updateAssistantAccess(admin.actor, context.link!.id, { optOut: true });
        // The assistant's memory and lifecycle: cleared memory, a changed phone, a closed Link
        const assistantLink = { id: context.link!.id, churchId: church.id };
        await assistantRows(assistantLink, admin.actor.userId, { channel: "whatsapp" });
        await updateAssistantAccess(admin.actor, assistantLink.id, { clearMemory: true });
        await db.$transaction((tx) => phoneChanged(tx, context.link!.personId));
        await db.$transaction((tx) => closeAssistant(tx, [assistantLink.id], church.id));
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });

        // A Person without a login, every field filled, invited, edited, deactivated and removed
        const zelia = await registerPerson(context, {
            name: PERSONAL.name,
            email: PERSONAL.email,
            phone: PERSONAL.phone,
            birthDate: PERSONAL.birthDate,
            guardian: { name: PERSONAL.contactName, email: PERSONAL.contactEmail, phone: PERSONAL.contactPhone },
            notes: PERSONAL.notes,
            churchOffice: PERSONAL.churchOffice,
            guest: true,
            guestFrom: PERSONAL.guestFrom,
            ministryIds: [sound.id],
            invite: true,
        });
        await updatePerson(context, zelia.id, {
            name: PERSONAL.newName,
            phone: PERSONAL.newPhone,
            notes: `${PERSONAL.notes}!`,
            guardian: { name: PERSONAL.loginName, email: PERSONAL.newEmail },
        });
        await sendInvitation(context, zelia.id, {});
        await updatePerson(context, zelia.id, { email: PERSONAL.newEmail });
        await sendInvitation(context, zelia.id, {});
        await cancelInvitation(context, zelia.id);
        await updatePerson(context, zelia.id, { active: false });
        await updatePerson(context, zelia.id, { active: true });
        await removePerson(context, zelia.id, { confirmation: PERSONAL.newName });

        // A login: its own profile, its role and leadership in the Church, its Instance account, then removed
        const otavio = await regularLogin({ name: PERSONAL.loginName });
        await linkLogin(otavio.login, church);
        await updateMyProfile(otavio.actor, {
            name: PERSONAL.loginNewName,
            phone: PERSONAL.loginPhone,
            birthDate: PERSONAL.loginBirthDate,
        });
        await updatePerson(context, otavio.login.personId, { churchOffice: PERSONAL.churchOffice, notes: PERSONAL.notes });
        await updatePerson(context, otavio.login.personId, { churchAdministrator: true });
        await nameMinistryLeader(context, sound.id, { personId: otavio.login.personId });
        await addMinistryPerson(context, sound.id, { personId: otavio.login.personId });
        const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "violet" });
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
        await addMinistryPerson(context, music.id, { personId: otavio.login.personId });
        await updateMinistryPersonPositions(context, music.id, otavio.login.personId, {
            allPositions: false,
            positionIds: [keyboard.id],
        });
        await updateMinistryPersonPositions(context, music.id, otavio.login.personId, { allPositions: true });

        // Scheduling, publishing, confirming and declining Assignments for Otávio before removal
        await updateChurch(admin.actor, church.id, { confirmationDeadlineDays: 2, requireConsent: false });
        const soundPos = implicitPositionId(sound.id);
        const service = await createService(context, {
            name: "Sabbath Worship",
            localDate: "2028-11-04",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: soundPos }] }],
        });
        const scheduleKey = { serviceId: service.id, ministryId: sound.id };
        const staffed = await addAssignment(context, scheduleKey, { personId: otavio.login.personId, positionId: soundPos });
        const assignmentId = staffed.positions[0]!.assignments[0]!.id;
        await publishSchedule(context, scheduleKey);
        const otavioContext = await resolveChurchContext(otavio.actor, { id: church.id });
        await respondToAssignment(otavioContext, scheduleKey, assignmentId, { response: "confirm" });
        await respondToAssignment(otavioContext, scheduleKey, assignmentId, { response: "decline" });

        // Swaps and Handovers: every audited action (create, refuse, withdraw, accept, void) with populated reasons
        const beatriz = await regularLogin({ name: PERSONAL.swapCounterpartName, email: PERSONAL.swapCounterpartEmail });
        await linkLogin(beatriz.login, church);
        await addMinistryPerson(context, sound.id, { personId: beatriz.login.personId });
        const beatrizContext = await resolveChurchContext(beatriz.actor, { id: church.id });

        const swapService1 = await createService(context, {
            name: "Sabbath Swap 1",
            localDate: "2028-11-11",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: soundPos }] }],
        });
        const swapService2 = await createService(context, {
            name: "Sabbath Swap 2",
            localDate: "2028-11-18",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: soundPos }] }],
        });
        const swapKey1 = { serviceId: swapService1.id, ministryId: sound.id };
        const swapKey2 = { serviceId: swapService2.id, ministryId: sound.id };
        await addAssignment(context, swapKey1, { personId: otavio.login.personId, positionId: soundPos });
        const swapPub1 = await publishSchedule(context, swapKey1);
        await addAssignment(context, swapKey2, { personId: beatriz.login.personId, positionId: soundPos });
        const swapPub2 = await publishSchedule(context, swapKey2);
        const otavioSwapAssign = swapPub1.positions[0]!.assignments[0]!;
        const beatrizSwapAssign = swapPub2.positions[0]!.assignments[0]!;

        const toRefuse = await createSwap(otavioContext, {
            kind: "handover",
            requesterAssignmentId: otavioSwapAssign.id,
            requesterSchedulePublishedAt: swapPub1.publishedAt!.toISOString(),
            recipientPersonId: beatriz.login.personId,
            reason: PERSONAL.swapReasonRefuse,
        });
        await refuseSwap(beatrizContext, toRefuse.id);

        const toWithdraw = await createSwap(otavioContext, {
            kind: "handover",
            requesterAssignmentId: otavioSwapAssign.id,
            requesterSchedulePublishedAt: swapPub1.publishedAt!.toISOString(),
            recipientPersonId: beatriz.login.personId,
            reason: PERSONAL.swapReasonWithdraw,
        });
        await withdrawSwap(otavioContext, toWithdraw.id);

        const toAccept = await createSwap(otavioContext, {
            kind: "swap",
            requesterAssignmentId: otavioSwapAssign.id,
            requesterSchedulePublishedAt: swapPub1.publishedAt!.toISOString(),
            targetAssignmentId: beatrizSwapAssign.id,
            targetSchedulePublishedAt: swapPub2.publishedAt!.toISOString(),
            reason: PERSONAL.swapReasonAccept,
        });
        const acceptedSwap = await acceptSwap(beatrizContext, toAccept.id);

        await createSwap(otavioContext, {
            kind: "handover",
            requesterAssignmentId: acceptedSwap.resultRequesterAssignmentId!,
            requesterSchedulePublishedAt: swapPub2.publishedAt!.toISOString(),
            recipientPersonId: beatriz.login.personId,
            reason: PERSONAL.swapReasonVoid,
        });
        await removeAssignment(context, swapKey2, acceptedSwap.resultRequesterAssignmentId!);

        // Auto-filling a single Draft Schedule records an anonymized summary
        const autoFillService = await createService(context, {
            name: "Auto-fill Sabbath",
            localDate: "2099-06-13",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitPositionId(sound.id), coverageOverride: 1 }] }],
        });
        const autoFillKey = { serviceId: autoFillService.id, ministryId: sound.id };
        const autoFillPreview = await previewSingleScheduleAutoFill(context, autoFillKey, singleAutoFillPreviewQuery.parse({}));
        await applySingleScheduleAutoFill(context, autoFillKey, { variant: 0, fingerprint: autoFillPreview.fingerprint });

        // Their own Unavailability, declared, changed and deleted
        const away = await createMyUnavailability(otavio.actor, {
            kind: "dates",
            startDate: PERSONAL.unavailabilityStart,
            reason: PERSONAL.unavailabilityReason,
        });
        await updateMyUnavailability(otavio.actor, away.id, {
            endDate: PERSONAL.unavailabilityEnd,
            startTime: PERSONAL.unavailabilityFrom,
            endTime: PERSONAL.unavailabilityUntil,
            reason: PERSONAL.unavailabilityNewReason,
        });
        await deleteMyUnavailability(otavio.actor, away.id);

        // A Report about these people, as a file
        const today = new Date().toISOString().slice(0, 10);
        await participationReport(
            context,
            participationQuery.parse({ from: today, to: `${Number(today.slice(0, 4)) + 1}${today.slice(4, 8)}01` }),
            "csv",
        );

        // An export of the Church that holds them, requested and downloaded
        const exported = await requestChurchExport(context, { acknowledged: true, password: PERSONAL.exportPassword });
        await runChurchExport({ exportId: exported.id });
        const { body } = await downloadChurchExport(context, exported.id);

        // That export, imported as another Church: its own act, and the source's entries brought along
        const importer = await instanceAdministrator();
        const { id: uploadId } = await createUpload(importer.actor, {
            purpose: "churchImport",
            fileName: "church.advenia",
            contentType: "application/octet-stream",
            declaredSize: null,
            body,
        });
        const imported = await startChurchImport(importer.actor, { uploadId, password: PERSONAL.exportPassword, slug: "imported" });
        await runChurchImport({ importId: imported.id });

        // Activated, its administrators invited; one of them then invites the others and asks for pending Consent again
        const { churchId: movedId } = await getChurchImport(importer.actor, imported.id);
        await updateChurch(importer.actor, movedId!, { active: true });
        await linkLogin(importer.login, { id: movedId! }, { churchAdministrator: true });
        const moved = await resolveChurchContext(importer.actor, { id: movedId! });
        const guest = await registerPerson(moved, { name: PERSONAL.name, email: PERSONAL.email });
        await db.invitation.create({ data: { personId: guest.id, churchId: movedId! } });
        await sendUnsentInvitations(moved);
        await runUnsentInvitations({ churchId: movedId!, userId: importer.login.id });
        await updateChurch(importer.actor, movedId!, {
            dataProtectionContact: { name: PERSONAL.contactName, email: PERSONAL.contactEmail },
        });
        await publishNotice(moved, {});
        await db.link.updateMany({ where: { personId: guest.id }, data: { consentState: "pending", consentNonce: null } });
        await resendPendingConsent(moved);

        await updateUser((await instanceAdministrator()).actor, otavio.login.id, { role: "admin", active: false });
        await removePerson(context, otavio.login.personId, { confirmation: PERSONAL.loginNewName });

        // The Church's Data protection contact, set and changed
        await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: PERSONAL.contactName, email: PERSONAL.contactEmail } });
        await updateChurch(admin.actor, church.id, {
            dataProtectionContact: { name: PERSONAL.contactName, email: PERSONAL.contactEmail, phone: PERSONAL.contactPhone },
        });

        const entries = await db.auditLog.findMany({ select: { action: true, metadata: true } });
        expect(entries.map(({ action }) => action)).toEqual(
            expect.arrayContaining([
                "person.create",
                "user.update",
                "link.remove",
                "church.dataProtectionContact.update",
                "unavailability.create",
                "unavailability.update",
                "unavailability.delete",
                "swap.create",
                "swap.accept",
                "swap.refuse",
                "swap.withdraw",
                "swap.void",
                "report.generated",
                "church.export.requested",
                "church.export.downloaded",
                "church.imported",
                "person.invite",
                "person.invite-unsent",
                "consent.resend-pending",
                "ministry.personPositionsUpdated",
                "schedule.autoFilled",
                "assistant.access-updated",
                "assistant.confirmation-invalidated",
                "assistant.access-closed",
                "assistant.task-cancel",
            ]),
        );
        const leaks = entries.flatMap(({ action, metadata }) => {
            const text = JSON.stringify(metadata ?? null).toLowerCase();
            return Object.values(PERSONAL)
                .filter((value) => text.includes(value.toLowerCase()))
                .map((value) => ({ action, value }));
        });
        expect(leaks).toEqual([]);
    });
});
