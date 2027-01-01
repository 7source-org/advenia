# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2027-01-01

### Changed

- Text and controls are larger, as in the Advenia design system: 16 px for what people read, tap or type, 14 px for
  supporting text and never under 13 px. Buttons and fields are 48 px tall (40 px on the rows of a list), and the menu,
  tabs, checkboxes, tables, cards and dialogs follow.
- Badges tell their state by colour as well as words: green for confirmed, published or given, amber for what waits for
  someone and red for declined, cancelled or in conflict.
- Lists, tables and the calendar have the same surface as the cards, in light and dark themes.

### Fixed

- A wide table scrolls in its own box instead of widening the whole page.
- The lines of a long field name no longer overlap, and the colour names in a Ministry's form no longer break in the
  middle of a word.
- A new local installation is named Advenia instead of `<app-name>`, and its e-mails come from Advenia instead of `My App`.
  An existing `.env` keeps its values: change `NEXT_PUBLIC_APP_NAME` and `EMAIL_FROM` there.

## [0.1.0] - 2026-12-30

### Added

- Each release is on Docker Hub as `7source/advenia`, for Intel/AMD and ARM servers, with a second image
  (`7source/advenia:<version>-migrate`) that applies the database migrations. One image serves any domain and name: every
  setting is read when it starts.

- People can reply on WhatsApp by quoting a Notification. "I confirm" confirms its single pending Assignment in that
  Church's own conversation. The reply is accepted only when the quote matches the original delivery to their number,
  and their access and acceptance are current.

- People can continue their Church assistant conversations privately over WhatsApp through Meta or EvolutionAPI.
  Voice messages, task controls and approvals share the web chat's permissions. Long replies support `continue`,
  and delayed Meta results can use an authorized Utility notice.

- People can chat with their Church's AI assistant from a button on every Church screen, from its own page in the menu
  and from "Ask" shortcuts on Service, Schedule and Ministry screens. Replies appear as they are written and can be
  stopped, retried, copied and rated; conversations can be searched, renamed, pinned and deleted. Clients use
  `/api/v1/me/assistant/{id}/conversations`.

- The Church's assistant keeps to the Church and Advenia the same way on every channel: clearly unrelated requests get a
  fixed refusal without any AI call, repeated ones pause the assistant for that person for a while (with a private
  warning first), and per-person limits on messages, voice transcriptions, message length and voice note size protect
  the Instance. Instance administrators set the ceilings and Church administrators may lower them. People can also
  dictate a voice note in the web chat and review its transcript before sending it; the audio is never stored.

- Instance administrators can select the Resend HTTP API for e-mail. Notifications show Resend's delivery
  confirmation in the Delivery log and the versioned API. Account e-mail outcomes are available in operational logs.

- Almost every screen ends with a Welcome phrase: a short phrase, an emoji and a Bible verse that suit what the person
  does there and the moment, in their language. Clients read them at `GET /api/v1/welcome-phrases`. Reminders with every
  Assignment confirmed, accepted Swaps and Handovers, and notice-board sheets with room for it carry a verse.

- Instance administrators can configure EvolutionAPI, and Church administrators can pair their WhatsApp number by QR
  code. People can choose their notification channels in Settings. A signed link lets them turn off WhatsApp without
  signing in.

- Church Home gives Ministry leaders and Church administrators a four-week view of planning, vacancies, declines and
  live follow-up for the Schedules they manage. Each Service links directly to its Schedule. The same information is
  available at `GET /api/v1/churches/{id}/home`.

- People declare when they can't serve (Unavailability), and leaders record it for them. Declaring over
  published Assignments offers to decline them at once. Those kept are reported to the Ministry's leaders, or the
  Church administrators, after the same quiet window as declines, never with the reason. Deleting or narrowing it
  within the window tells nobody.

- Schedules warn about Conflicts without blocking anyone. A person may be unavailable then, or already serving in
  another Service at the same time. The people picker lists the available first. The Schedule editor marks those
  Assignments and lists them in one place. Publication previews and the month view count them. Each person sees
  their own on their Home. The Schedules API returns them.

- People are notified of their Assignments by e-mail and in a bell across their Churches: publications, changes,
  cancellations and removals, grouped after a quiet window, with Response links to confirm or decline without
  signing in. Ministry leaders hear of declines. A minor's Notifications are copied to their Guardian, who can answer
  for them; a Person awaiting Consent hears only the Consent request, then one message with what still applies once
  they consent. Consent requests, confirmations and Privacy notice changes are Notifications too.

- Changing the announced date or hours of a published Service keeps its Assignments and reopens confirmation with the
  current Church deadline. Time zone rule updates preserve responses whenever the announced hours stay the same.
  Published Schedules warn when hours need review and suspend responses until the hours are resolved.

- Ministry leaders and Church administrators can edit or remove published Schedules before a Service begins.
  Cancelling a Service suspends responses. Reopening it recovers private Drafts, which ask for fresh responses when
  republished. Declined Assignments keep their original Position name. The API and Church webhooks expose published
  Schedule changes.

- Church administrators can create one-off Services, including overnight Services. Ministry leaders can read the monthly
  calendar and agenda, and Church administrators can resolve skipped or repeated local times. The Church-scoped Services
  API exposes the same plan and identifies pending start and end times.
- Church administrators can edit, cancel, reopen and delete future Services in the calendar and through the API.
  Weekly series generate future Services when a month is opened, with optional suggestions for Sabbath, Wednesday
  and Sunday. Moving or deleting a single occurrence preserves its original week and prevents a replacement.
- Church administrators and a Ministry's own leaders can manage its Positions and default coverage. The implicit
  Position is available whenever the Ministry has no active explicit Position.

- Ministries: every person linked to a Church sees its Ministries (name, description, icon and color); its Church
  administrators create, edit and delete them, in the app and through `/api/v1`, with audit entries and webhook events.
- Persons: every login now has a Person, and a Church's Links belong to Persons (the ground for people without a login).
  `GET /api/v1/me` gains `personId`, `phone` and `birthDate`.
- People: a Church's administrators register people with or without a login (a name plus a phone or an e-mail, Guest
  mark, church office, notes) and see the whole Church in one list with filter chips, the Person opening in a dialog;
  the Instance administrator reads it without notes. Also in `/api/v1/churches/{id}/persons`, with the audit entry
  `person.create` and the `person.created` webhook event.
- People: a Church's administrators edit a Person from its dialog: every field of a Person without a login, and only
  church office, notes and the Guest mark of one with a login (name and contacts are the person's own); someone else's
  change in the meantime is reported, not overwritten. Also `PATCH /api/v1/churches/{id}/persons/{personId}` with
  If-Match, the audit entry `person.update` (field names only) and the `person.updated` webhook event.

- Account deletion with Persons: deleting a login erases its Person, Links and serving and leader marks, is refused
  with `409 LAST_CHURCH_ADMINISTRATOR` (naming the Churches) while the person is the last active administrator of a
  Church, and sends the new `person.removed` webhook event (`{ personId, churchId }`) to each of its Churches. The
  account export's Links gain church office, Guest mark and the Ministries served.

- Privacy, managing consent: the e-mail confirming consent links to a private "manage consent" page where the person
  (or their Guardian) reads the notice they agreed to and the current one, sees and downloads what the Church holds,
  revokes consent, or removes their data by typing the Church's name. Also `/api/v1/consent-management/{token}`
  (`GET`, `GET …/data`, `POST …/revoke`, `POST …/remove`), never with an API key.
- Privacy, consent of people with a login: an Invitation shows the Church's Privacy notice and accepting it records
  consent (channel `invitation`); someone already linked answers a prompt on the Church's Home (channel `app`). Consent
  e-mails to logins point to "My Churches".
- My Churches (Settings): every Church the person is linked to, active or not, with what it holds about them, its
  notice and contact, and give, refuse, revoke or leave (typing the Church's name). Also `GET /api/v1/me/churches`,
  `GET …/{churchId}`, `POST …/consent/give`, `/refuse`, `/revoke` and `POST …/leave`, session only.

### Changed

- `/api/v1` searches people with `POST <list>/search`, so that a typed name never lands in an address or a log. The seven
  lists are a Church's Persons and their counts, who serves in a Ministry, its leader candidates and people candidates,
  a Schedule's candidates, and the Instance's users. The body takes the list's query fields. A read-only key is enough
  and `Idempotency-Key` is ignored. The `GET` lists answer `400 SEARCH_IN_ADDRESS` when `search` is still sent.
- Ministry leaders are keyed by Person in `/api/v1` and webhooks: `POST …/leaders` takes `{ personId }`, removal is
  `DELETE …/leaders/{personId}`, and a leader is `{ personId, name, photo }` (was `{ id, name, image }`).
- `GET /api/v1/me/churches` is now the privacy list of every Link (session only); the active-Church selection it
  served moves to `GET /api/v1/me/church-contexts` (`MyChurchContext`), unchanged.
- The account export (`GET /api/v1/me/export`) holds one complete "what a Church holds about me" block per Link,
  active or not, instead of one summary row per Link; the export page gains a print-ready view.

### Fixed

- Editing a Schedule, or removing a person, while their Notifications are being sent no longer fails now and then with an
  internal error.

- An e-mail change link refused because someone took the address always lands on Settings. An altered copy of the link
  could lead to another site.

- A request retried with the same `Idempotency-Key` gets the stored answer with its status and headers, an answer
  without a body (`204`) included. The same key sent to another resource is refused (`422 IDEMPOTENCY_KEY_REUSED`)
  instead of answering for the first one.
- Two Instance administrators who demote, deactivate or delete each other at the same time can no longer leave the
  Instance without an active administrator.
- Accounts are administered only through the app and `/api/v1`: the authentication library's own administration
  endpoints (`/api/auth/admin/*`, which could set passwords and impersonate people) are closed.
