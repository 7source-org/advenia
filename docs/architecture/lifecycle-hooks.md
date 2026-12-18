# Cross-feature lifecycle hooks

Canonical hook points for any new feature that references Links, Persons, Ministries, Services, Schedules, Assignments,
or Church privacy data. Read this before searching `src/features/` for every call site.

## Lock order

A transaction that needs several of these takes them in this order; any other order can make two of them wait for each
other (`40P01: deadlock detected`, a 500):

1. `lockServicePlanning` (the Church's calendar and plans);
2. `lockChurch` (the Church's row; several Churches in id order);
3. `lockNotificationRecipient` (what a Person is told in a Church; several Persons in id order). It takes the Church's
   row itself, so a dispatcher that never calls `lockChurch` keeps the order;
4. `pendingNotification` and the other rows.

## Link deactivation and Consent changes

Every transition runs inside a transaction under `lockChurch(tx, churchId)`:

| Trigger                                                     | Canonical entry point                                                                  |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Administrator deactivates Link, marks minor, edits Guardian | `updatePerson` in `src/features/persons/service.ts`                                    |
| Consent refused or revoked (token or in-app)                | `deactivateLinkForConsentChange` in `src/features/privacy/service.ts`                  |
| `Require consent` turned back on (`false -> true`)          | `updateChurch` in `src/features/churches/service.ts` (reads `previous.requireConsent`) |
| Shared `isAwaitingConsent` predicate                        | `isAwaitingConsent` in `src/features/schedules/drafts.ts`                              |

A Guardian change or removal also clears the minor's WhatsApp destinations (the former Guardian's choice) in
`prepareConsentAfterEdit`; queued WhatsApp deliveries recheck them, with the current numbers, when sent
(`whatsAppRecipients` in `src/features/notifications/whatsapp-recipient.ts`).

Each of these entry points also calls `closeAssistant` (`src/features/assistant/lifecycle.ts`): the Link's active
assistant tasks are cancelled and its pending confirmations invalidated (`reason: "access"`), and a Guardian change
withdraws the assistant authorization. Its history stays, out of reach until the Link is active again, while retention
keeps running. A registered phone change (`updatePerson`, `updateMyProfile`) calls `phoneChanged`, which re-proposes
WhatsApp-initiated confirmations under their original deadline. Revoking assistant acceptance
(`updateAssistantAccess`) calls `eraseAssistantMemory`. A lost Ministry leadership needs no hook: replies, summaries
and task journals record the standing they were read under (`src/features/assistant/standing.ts`) and are hidden or
stopped when it no longer holds.

## Removal (all 5 privacy paths)

Every Removal path — administrator removal (`removePerson`), person leaving (`leaveChurch`), retention
(`runRetentionCleanup`), login deletion (`removeLoginPerson`), and Church deletion (`removeChurchLinks`, `notify: false`)
— converges on **`removeLinks`** in `src/features/privacy/service.ts`:

- Attach transactional cleanup (voiding pending state, erasing personal free-text fields, detaching FKs) inside
  `removeLinks` before `tx.link.deleteMany`.
- The assistant's Link-scoped rows (conversations, summaries, tasks, confirmations, strikes) go in
  `eraseRemovedAssistant`; its usage records carry no Person and stay.
- Attach Notification payload anonymisation inside `eraseRemovedFromNotifications` in
  `src/features/notifications/service.ts`.
- Verify every new audited mutation in `src/features/privacy/audit-anonymity.db.test.ts`.

## Schedules, Assignments, Services and Ministries

| Trigger                                             | Canonical entry point                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Assignment removed, moved, added or declined (app)  | `src/features/schedules/service.ts` (under `lockChurch`)                                                |
| Assignment declined via Response link               | `src/features/response-links/service.ts`                                                                |
| Schedule removed or reopened as Draft               | `src/features/schedules/service.ts` and `src/features/schedules/drafts.ts`                              |
| Service cancelled or rescheduled (announced hours)  | `src/features/services/service.ts` (`sameAnnouncedHours` in `schedules/service-reschedule.ts`)          |
| Ministry deleted or `MinistryPerson` removed / left | `src/features/ministries/service.ts`                                                                    |
| Schedule ETag / `updatedAt` computation             | `toSchedule` in `src/features/schedules/service.ts` (`Math.max(service.updatedAt, schedule.updatedAt)`) |

## Privacy exports (`ChurchDataBlock`)

Data belonging to a Person inside a Church goes on `ChurchDataBlock` (`src/features/privacy/schemas.ts`), never at the
top level of `AccountExport`. All four surfaces share the same builder and renderer:

- `exportPersonData`, `getMyChurch`, `getManagedData` in `src/features/privacy/service.ts` (delegate feature-owned
  queries to `…ForPrivacy` helpers in the owning feature's service rather than querying its tables directly here)
- `exportAccountData` in `src/features/account/service.ts` (`GET /api/v1/me/export`)
- `src/components/privacy-data-block.tsx` (UI rendering across all web views)
- Ready Privacy notice texts live under `src/features/privacy/ready-texts/` (bump all four variants together when
  processing scope changes)

## Keeping services navigable

Split large feature services into cohesive subdomain modules beside `service.ts` (as `src/features/swaps/` splits
`eligibility.ts`, `notifications.ts`, `void.ts`, `export.ts`) rather than growing monolithic `service.ts` files.
