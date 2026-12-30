# Advenia

Advenia is an open source system by 7Source for the local administration of Seventh-day Adventist churches. It covers
the life of the local church that ACMS (treasury, secretariat and inventory) does not: ministry schedules first, and
later the follow-up of visitors and Bible studies. There is no technical integration with ACMS and no
official link with the denomination: the church's official emblem is never used.

The name comes from Latin _advenire_, "to arrive": the visitor who arrives and is welcomed, and Christ, who comes
(Revelation 22:20). Matthew 25 is its foundation: being prepared (organization), serving with one's gifts (schedules and
ministries) and welcoming the stranger (verse 35: visitors and Bible studies).

## Distribution

Open source and self-hosted: each church or organization runs its own instance on the domain it chooses. The product
page and documentation will live at `advenia.7source.org`. It is meant for use in several countries.

## Scope

**Now:** multi-church tenancy, users and permissions, members, ministries, schedules with conflict detection,
unavailability, swaps, notifications (e-mail and WhatsApp) and reports. There is no public view of schedules, nor a
Church logo or theme.

**Later:** visitors, Bible studies and other capabilities not mapped yet. They stay out of specs and tickets until
they are mapped.

## Planning Services

Open **Services** in a Church to browse its monthly calendar and agenda. Church administrators can create a dated
Service, mark that it ends the next day, and review any skipped or repeated local hour. The calendar starts its
weeks on Sunday and places an overnight Service on its local start date. Weekly series are optional and create future occurrences when you open
a month. Church administrators can edit, cancel, reopen or delete a future Service. An edit to a single occurrence
applies to that date, and deleting the occurrence prevents the calendar from recreating it.

Open a Ministry to manage its **Positions** and the usual number of people needed for each. Church administrators and
the Ministry's own leaders can add, edit and archive them. The Ministry offers **General** whenever it has no active
explicit Position.

## Published Schedules

Before a Service begins, Church administrators and the Ministry's own leaders can add, move and remove Assignments
in a published Schedule. Moving someone keeps their response. A Schedule with vacancies remains visible until a
manager removes it explicitly. Remove its published Schedule before taking the Ministry out of the Service plan.

Cancelling a Service keeps its published Schedules visible and closes responses. Reopening the Service recovers those
Schedules as private Drafts. On republication the retained Assignments ask for a new confirmation. Declined Assignments
keep their history and stay out of the active roster.

If the announced local date or hours change, the Schedule stays published with the same people. Anyone who was
pending or confirmed can respond again, using the Church's current deadline setting. Renaming the Service leaves
responses and the announced deadline in place.

A time zone rule update can move the actual start or end while keeping the announced local hours. Existing
responses and the announced deadline are preserved. When hours need review, the Schedule shows a warning and
suspends responses. Resolving the same hours restores responses under the usual cutoff. Choosing a replacement
local hour asks affected people to respond again.

API clients use the `publishedAt` from the Schedule or **My Assignments** when sending a response. A
republication or a change to the announced local date or hours requires the current value. An earlier publication
returns `409 SCHEDULE_PUBLICATION_CHANGED`. Church webhooks can track publication, removal, rescheduling and
changes to published Assignments by their resource IDs.

## Unified Schedule and the notice board

The **Unified Schedule** of a Service shows every published Schedule of it side by side, with names and vacancies and
never how each person responded. Whoever may see the Church's Schedules opens it from the Service's name on the
Schedules page or from Church Home.

The **Monthly Schedule** of a Ministry is its published Schedules for the Services of a month, read together.

Both are also **notice-board sheets**: A4 PDFs to print and pin at the church, in the Church's language, with the date
and time they were generated.

| Sheet                        | Who generates it                                       | Where                                 |
| ---------------------------- | ------------------------------------------------------ | ------------------------------------- |
| Unified, of a Service        | Church administrators and the leaders of any Ministry  | The Service's Unified Schedule page   |
| Monthly, of a Ministry       | Church administrators and that Ministry's leaders      | "Notice board", on the Schedules page |
| Every Ministry's, of a month | Church administrators, in one file, each on a new page | "Notice board", on the Schedules page |
| Every Service's, of a month  | Church administrators, in one file, each on a new page | "Notice board", on the Schedules page |

A card per Ministry fills the unified sheet; the monthly one is an agenda, a row per Service, in the largest type that
keeps the month on one page. Either runs onto more pages when it must. Each ends with a Bible verse, the same whenever it
is printed again, when the sheet has room for it: a verse never adds a page or makes a name smaller.

Before printing, the app lists what is not published yet and the Services whose hours are under review; neither stops
it. On paper, a vacancy, a person awaiting a Consent the Church requires and a removed person are each a blank line to
write on. Cancelled Services are on no sheet. Every PDF is in the audit log, without names, and each login may generate
20 a minute. `/api/v1` serves all of them, and the content of a single sheet also as JSON.

## Church Home

Church Home shows personal assignments and requests, the next Service, and the attention items each person can act on.
Church administrators see Church-wide setup and Consent items. Active leaders see planning and coverage for the next
four weeks in the Ministries they manage. Live follow-up stays visible until the Service ends, including Services in
progress after midnight. Each item is grouped by Service and links to the relevant Schedule. The versioned API serves
the same sections at `GET /api/v1/churches/{id}/home`. The page shows them as each is ready: the greeting, the
person's own part, then the rest. One that fails says so in its place, with "Try again".

With sample users enabled, the demo seed gives the seeded administrator upcoming Assignments in Demo Central and Demo
Vila Nova. Demo Central also shows both Ministry tiers and the operational attention categories.

## Welcome phrases

Almost every screen ends with one Welcome phrase: a short phrase in Advenia's voice, an emoji and a Bible verse that
suits it, with its reference. It speaks of what the person does on that screen and may suit the part of the day, Friday or
the Sabbath. In the same part of the same day everyone sees the same one, each in their language. Nothing that asks for an
answer, brings bad news or is about Consent, My Churches or an export of personal data shows one: Church Home hides it while
it asks for Consent.

The access pages have it under the card. Of the pages opened from a link, a Response link has it with the thanks, right
after confirming, and the page of a WhatsApp button only for a reminder whose Assignments were all confirmed when it was
written or for an accepted Swap or Handover.

Those two messages, by e-mail and through EvolutionAPI, and the [notice-board sheets](#unified-schedule-and-the-notice-board)
carry only a verse, after their content. Templates sent through Meta, Reports and exports have none.

`GET /api/v1/welcome-phrases` is public and serves the phrases of the moment, with the subject of each screen and the
screens without a phrase in its documentation. The texts and the rules for changing them are in
[`src/features/welcome-phrases/`](../../src/features/welcome-phrases/README.md).

## Visual identity

Advenia has one visual language, kept in this repository:

| What       | Where                                                                                |
| ---------- | ------------------------------------------------------------------------------------ |
| Tokens     | `src/app/theme.css` and `src/app/globals.css`, light and dark                        |
| Typography | Outfit, in `src/app/fonts.ts`                                                        |
| Logos      | `src/components/logo.tsx` and `src/components/brand-marks.ts`                        |
| Components | `src/components/`                                                                    |
| Voice      | The [i18n rules](../../.claude/rules/i18n.md) and the texts in `messages/pt-BR.json` |

Components may be changed, added or removed to follow the product. What stays fixed is the visual language: tokens,
typography, logos and voice. An Instance never replaces the Advenia logo.
