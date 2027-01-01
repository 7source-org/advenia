---
paths:
    - "src/app/**/*.tsx"
    - "src/app/**/*.css"
    - "src/components/**"
---

# UI conventions

- Visual identity is the Advenia design system (`docs/product/README.md`, "Visual identity"): its tokens, Outfit,
  logos and voice are the reference for `src/app/theme.css`, `src/app/fonts.ts`, `src/components/logo.tsx` and every
  screen. Components may be adapted, added or dropped when the product needs it.
- Only semantic theme tokens (`bg-background`, `text-muted-foreground`, `bg-primary`, `border`...) — fixed colors
  (`bg-blue-500`, `text-white`, `bg-[#fff]`) are a lint error.
- Text has three sizes below a title, the design system's: `text-base` (16 px) for what people read, tap or type; `text-sm` (14 px)
  only for supporting text beside it (a hint, an e-mail under a name, an error under its field); `text-xs` (13 px) only for badges,
  counts and short uppercase labels, never a sentence. Nothing is smaller, so no `text-[11px]`. A card's title is `type-card` and a
  field's name `type-label`; tables are 15 px by themselves.
- Controls keep the sizes of `Button`: 48 px, `sm` (40 px) where several stand together or repeat on every row, and `xs` (32 px) only
  inside another control. No `h-7`, `h-8` or `h-9` on a button, field or link that looks like one. A button that carries a name people
  typed wraps (`h-auto min-h-10 whitespace-normal`).
- A list, calendar or panel straight on the page has the card's surface: `rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border`.
- A badge's colour tells its state: `success` done or accepted, `warning` waiting for someone, `destructive` refused, cancelled or in
  conflict, `outline` a plain fact, `secondary` a role. The words always say it too.
- No hardcoded text in JSX, nor in the attributes people see or hear (`aria-label`, `title`, `alt`, `placeholder`...):
  `useTranslations` / `getTranslations`. Lint checks both, in `src/components/ui` too: a primitive that `shadcn add` brings
  with English text ("Close") takes it from `Common`.
- What covers the page on a phone closes when a link in it is followed, the page already open included: `onNavigate` on the
  `Link` (`app-sidebar.tsx`, `user-menu.tsx`; a link in a chat's reply calls `FollowedLink`, `assistant-blocks.tsx`). A
  new link in the menu or in a reply does the same.
- shadcn on **Base UI**: compose with `render` (not `asChild`), e.g. `<DropdownMenuItem render={<Link href="/" />}>`;
  a link that looks like a button is `<Link className={buttonVariants({ variant })}>` (lint forbids
  `<Button render={<Link />}>` and any native `<select>` without a written reason). `Select` and `Combobox` take `items`. Missing a
  component: `npx shadcn@latest add <name>` (answer "no" to overwriting
  `button.tsx`: `yes n | npx shadcn@latest add <name>`). Don't edit `src/components/ui` except for commented fixes.
  `shadcn add` may append CSS variables to `globals.css`: move theme values to `theme.css`.
- A `<form>` submitted by JavaScript (`onSubmit`) declares `method="post"`: submitted before the page hydrates (slow
  network, slow first compile), a form with no method falls back to a native GET that puts every field, passwords
  included, in the URL, the history and the server logs. Enforced by the architecture test.
- Building blocks: forms = react-hook-form + `zodResolver` + `Controller` + `Field`/`FieldLabel`/`FieldError`
  (models: `sign-in-form.tsx`, `create-api-key-form.tsx`); feedback = `toast` (sonner); lists = the three
  tables of `src/components/data-table.tsx` (below); files =
  `FileUpload` (through the app to private storage); icons = `lucide-react`; ready-made screens = shadcn blocks.
- A list is one of three tables, by where its page lives. `AddressDataTable`: in the address, paged and ordered by a feature service
  (`pagination` + `sort`, as in `/users`; `sort` alone for a whole list, a Report). `CallbackDataTable`: a list beside others, whose
  owner reads each page (`onPageChange` returns the promise). `ClientDataTable`: all the rows are here. The pages of the first are
  links with the whole address (`AddressPager`, `src/components/pager.tsx`, also for a list that is not a table), never prefetched.
  A table is busy and dimmed by itself while its page opens; filters show it too when they change the address with
  `useListAddress().replace` (`src/components/layout/link-pending.tsx`). Opening a page adds to the history; order and filters replace.
  A second paged list on one page has its own parameter and opens at its title (`param`, `startsAt`; `[ministryId]/paged-people.tsx`),
  and a filter's link keeps the rest of the address (order too) and replaces it (`NavigationLink` with `replace`). `keepsFirst` writes page 1
  in the address as well, for a list that is read only while its parameter is there (Knowledge's `?historyPage=`). The pager is a `<nav>` named by that title, or "Pages". A page past the end shows the last one: `pageOrLast` (`src/lib/api/pagination.ts`).
- The month of Services and Schedules is `MonthNavigation` (`src/app/(app)/[church]/month-navigation.tsx`), with a way back to the
  current one. A filter that must also work before the page is interactive is `next/form` with `prefetch={false}` whose submission
  goes through `useListAddress().replace` (`schedules/ministry-filter.tsx`).
- A search whose text may be in the address, never one for people, is `AddressSearch` (`src/components/address-search.tsx`): inside the
  application, and by the browser alone before the page is interactive.
- A list whose rows open a dialog has one dialog of each kind, given the row as it was at the click, not one per row
  (`[ministryId]/serving-list.tsx`). In a table, whose cells are stable, a row's dialog may stay when its form loads on demand.
- The columns of a table are stable: defined outside the component or, when they depend on props, made by a function outside
  it and `useMemo` (`columnsFor`, `users-table.tsx`). React takes a new `cell` function for another component, so new columns mount
  every cell again and the button that opened a dialog is gone when it closes. Lint enforces it (`advenia/stable-table-columns`), and
  refuses a `useMemo` that depends on `useTranslations` or `useFormatter`, which give a new function after each refresh: the
  header and the cell render a component that calls them. What lint can't see: an object from the page is new too, so depend on its
  values (`webhooks-table.tsx`). What changes goes in the rows (`people-table.tsx`) or, for functions, in a context
  (`knowledge-sources.tsx`).
- A cell keeps one line. What may be a sentence, or a name someone wrote, goes in `ProseCell` (`data-table.tsx`), which wraps.
- A row whose record has an `id` is that record, not its place in the list. When the row that had the focus goes away, the table
  moves the focus to the title of the `<section aria-labelledby>` around it, or to the page's `h1`: a second table on a page
  sits in such a section.
- Memoize by hand (`useMemo`, `useCallback`, `memo`) only for a reason: table columns and the rows made for them, a form's schema, a
  value an effect depends on, or a cost you measured, with the measure in a comment. Functions that go to a memoized component, or
  outlive a render, come from `useStableActions` (`src/hooks/use-stable-actions.ts`). The React Compiler is not used, and the
  memoizations that already exist stay until their code is replaced.
- A button that starts work is `PendingButton` (`src/components/pending-button.tsx`): `pending` while it runs, with the
  text in `pendingLabel` ("Saving…"), and `disabled` only for the other reasons. It ignores further clicks and Enter and keeps the
  focus, so never disable it with `disabled={pending}` or a `<fieldset disabled>` around it. An icon button (`size="icon-…"`)
  shows the spinner alone and keeps its `aria-label`. A spinner anywhere else is
  `Spinner` (`src/components/ui/spinner.tsx`), still with reduced motion.
  When the work ends by opening another page, it is pending until that page arrives: the call and the `router.replace` in one
  `start(async () => …)` of `useTransition`, never a state of its own nor `formState.isSubmitting`, which end with the answer
  and let a second click act (`src/app/(auth)/busy-until-the-next-page.test.tsx`).
- A control that its own action takes away leaves the focus somewhere useful: what goes calls `useFocusWhenGone(region, next)`
  (`src/hooks/use-focus-when-gone.ts`) with what comes next, such as the card it was in or the button that opened a form. A
  dialog says it with `finalFocus`, `false` when something else takes the focus.
  An answer that leaves the page with its buttons moves it to the title of their section, or of the page when that goes too
  (`sectionTitleOf`, `src/lib/focus-section-title.ts`, as in `swaps/swap-answer-actions.tsx`).
- The button of a row shows only its verb and is named with the row for screen readers: `<RowVerb of={name}>{t("edit")}</RowVerb>`
  (`src/components/row-verb.tsx`).
- A button or link repeated on every card says which one it is about: `aria-describedby` with the ids of the text that tells
  them apart, which keeps its short name.
- What happens later in the chat is told by `announcements.actions.say(text)` (`src/components/assistant/use-announcements.ts`), one
  short sentence for each event, in the one region that the shell keeps on every page (`Announcer`). Never a `role="status"` that
  appears with its text in it, which screen readers often skip.
- An area that grows at its end (the message log) uses `useFollowEnd` (`src/hooks/use-follow-end.ts`): it follows only while the person
  is there. Never `scrollIntoView` for it, which also moves the page.
- A key handled by hand (Enter that sends, Esc that closes) is ignored while an input method composes: `isComposing(event)`
  (`src/lib/composing.ts`).
- Loading has three levels. (1) A clicked link shows at once that it works: `NavigationLink`, with `LinkPendingIcon` around its
  icon (`src/components/layout/link-pending.tsx`); the header shows it and tells screen readers, also when a menu closes. (2) A page's slow parts wait in
  a `<Suspense>` below its permission check, each in an error boundary of its own made with `catchError`, so one that fails leaves the
  others (`[church]/home-sections.tsx`, `home-section-boundary.tsx`). (3) A `loading.tsx` starts the answer with status 200, so a later `notFound()` is no
  longer a 404: only where a layout checks all the access, listed in the architecture test.
- `src/app/(app)/error.tsx` and `not-found.tsx` keep the menu and the header; an address no page has reaches the second through
  `[church]/[...missing]`. An error page tries again with `retry`, which reads from the server, never with `reset`.
- The browser calls a Server Action through `useServerAction` (`src/hooks/use-server-action.ts`):
  `const call = useServerAction()`, then `const result = await call(saveAction, id, values)`. A call that never got an answer
  comes back as a refusal (`ok: false` with its text and the `code` `NO_CONNECTION` or `APP_UPDATED`); Next.js redirects pass
  through. So no `try`/`catch` around it, keep what was typed after any refusal, and never send again by itself.
  Show a refusal with `toastFailure(result)` or, in its place, `<ActionFailure failure={result} />`
  (`src/components/action-failure.tsx`): they add "Reload" after an update and "Sign in again" for an expired session, which an
  action answers as `UNAUTHORIZED`. A test that mocks `next/navigation` and makes a call fail keeps the original's other
  exports.
  Lint enforces it (`advenia/server-action-through-helper`): a name imported from a `"use server"` module is only ever the first
  argument of `call`, or a side of a condition there (`call(isNew ? createAction : updateAction, id)`). It is refused under another
  name, in an object or as a prop: pass a function that makes the call (`save={(input) => call(saveAction, id, input)}`), and the
  component that receives it does not wrap it again. What lint can't see is whether the refusal is shown.
- A page is rendered once after an action. An action that calls `revalidatePath`, or writes a cookie, answers with the page already
  rendered, so its caller never calls `router.refresh()`. A refresh is for what no action revalidates: a save through `/api/v1` or Better
  Auth, a job that ends later. Lint (`advenia/refresh-with-reason`) refuses it in a file that imports an action, unless the
  `eslint-disable` says what is not revalidated. An e2e test counts the renders with `rendersDuring` (`tests/e2e/setup/renders.ts`).
- The two other ways to call the server answer with the same shape, so their refusal is shown the same way. `/api/v1` with
  `fetch`: `const request = useApiRequest()` (`src/hooks/use-api-request.ts`) sends JSON, `If-Match` from `version` and answers
  with the refused fields in `fieldErrors`; a stream or a file reads its own body with `src/lib/api/browser.ts`. Better Auth's
  client: `const authRefusal = useAuthRefusal()`, then `if (error) … authRefusal(error)`. Its `error.message` is always English,
  so lint (`advenia/auth-error-through-helper`) lets the error only be tested, read for `code` and `status`, or passed there; a
  code worth its own text goes in `AuthErrors`. After a limit the refusal says how long to wait, also in its `retryAfter`.
- A form shows a refusal with `applyRefusal(form, result, { PHONE_INVALID: "phone" })` (`src/lib/form-refusal.ts`), where the map
  says which field a code is about, and `<ActionFailure failure={failureOf(form)} />` above its button (`FormDialogFooter`
  takes it as `failure`). Each error goes beside its field, the first takes the focus, which brings it into view, and the rest goes
  in the alert; no toast. For that a field's `Controller` passes `field.ref` to the control that takes the focus (for a group,
  its first checkbox): without one the error goes to the alert. Do not disable the fields while saving, or they can't be focused.
- `Field` and `FieldSet` tie the error to the control for screen readers: `FieldError` inside them and `aria-invalid` on the
  control are enough, with no id or `aria-describedby` by hand (that is for hints, and for an error outside a `Field`).
- Forms that share fields are one component each over groups of fields on `useFormContext` and one hook, never one form with
  switches (`people/person-form-fields.tsx`, `use-person-form.ts`): each takes only the permissions it uses. A value shown elsewhere
  in the form is read with `useWatch` by the small component that shows it. A field about someone else has `autoComplete="off"`,
  `PhoneInput` included.
- A value the form fills in by itself goes in with `setValue(…, { shouldValidate: isSubmitted })`, so that it clears its error, and a field
  that can make another one right or wrong names it (`rules={{ deps: "endTime" }}`, `services/service-fields.tsx`). Saving an edit with
  nothing changed sends nothing: it closes and says "No changes to save".
- An error text says what happened in the person's words and what to do next, and names the field, the person or the date it is
  about when that helps ("This backup code is wrong or was already used. Try another one."). After a limit it says how long to
  wait. No code, no "Invalid data", no blame and nothing the reader may not know, such as whose e-mail it is outside their
  Church. It is written in the three languages; an unknown code gets `Errors.internal`, never the server's English.
- A confirmation is `ConfirmDialog`, or `TypedConfirmDialog` when something is erased for good and its name must be typed
  (`ignoreCase` only for an e-mail). `onConfirm` returns how the act ended (`ConfirmResult`, `src/hooks/use-confirm.ts`), which a
  Server Action's `ActionResult` already is: `ok` closes the dialog, a refusal keeps it open with its `error`. So return the
  result and show no toast for the refusal; the success toast is the caller's. The dialogs already call `onConfirm` through
  `useServerAction`. `{ ok: false }` without an error is for a question
  that changed. The caller may also close the dialog itself, to show the refusal elsewhere. Neither closes while the act runs.
- Ask before (`ConfirmDialog`) what deletes data, notifies other people with no way back, or gives or takes power. The
  question names who is affected and the consequence; a bulk message says how many people it reaches, and sends to exactly
  those (`expectedRecipients`: when they changed meanwhile, nothing is sent and it asks again with the new number).
    - **Ask**: withdrawing or refusing a Swap, removing someone from a Ministry, removing an Assignment, giving or taking an
      administrator role, bulk Consent requests, removing a photo.
    - **Do not ask**: accepting a Swap, signing out a device, anything redone with one click.
    - What the question names is kept in state from the click, not read from the page: the action's own refresh would
      change it while the dialog closes.
- The pages outside the shell (`src/app/(auth)/`) are an `AccessFrame`, whose width the page chooses, around an `AccessCard`, whose
  title is the page's `h1` (`access-frame.tsx`, `access-card.tsx`). A page opened by a token reads it with `readLink` and says that it
  opens nothing with `LinkUnavailable`, never in a way that tells whether an account exists; its metadata is `linkMetadata(title)`,
  unindexed and with no referrer (`link-page.ts`, enforced by the architecture test). A password being chosen is `NewPasswordFields`.
  A field there is `AccessField`, or `AccessInput` where the page has no React Hook Form (`access-field.tsx`, `access-input.tsx`): they
  keep what a person or a password manager wrote before the page was interactive, which a controlled `Input` alone loses at the
  form's next render. Where the person was going passes from page to page with `useCallbackUrl` and `withCallbackUrl`, and never into
  an e-mail, since an Invitation's address has its token.
- Church-scoped screens live under `src/app/(app)/[church]/` (`/<church-slug>/...`, ADR 0001). A new top-level page
  or route segment must be added to `RESERVED_SLUGS` (`src/features/churches/slug.ts`), or a Church could take its
  path; the architecture test enforces it.
- What goes into the address, so that a reload or a link shows the same:
    - **In**: filters, order, page, month, the tab of a page or of a Person, the open record by its id alone, the Swap composer
      (`?new=1`), the pages of the Knowledge categories and history.
    - **Never**: typed text, searches for people, reasons and other personal data; a dialog that creates, edits or confirms; the
      assistant's popup; menus.
    - Opening a record, a page or a month adds to the history, so Back undoes it. Filters, order and tabs replace the address.
    - The tabs of a page are `AddressTabs` (`src/components/address-tabs.tsx`, `?tab=`, none for the first); tabs drawn by another
      component take their value from its `useAddressTab(tabs, first)` (the chat page's Tasks). A `TabsContent` with a
      form is `keepMounted`: another tab loses nothing typed. The address changes with `router.replace`, never with
      `history.replaceState`, after which Next.js can load the whole page again when a Server Action ends. The one exception is the
      Person over the People list (below), whose tests hold a save back while the tab changes and the dialog closes.
- A name or e-mail typed to find someone never goes into an address: the text stays in client state and a Server Action
  answers with only the fields shown (`PeopleList`, `src/app/(app)/[church]/people/people-list.tsx`). Pages leave `search`
  out of the query they read. Rows sent to a table name each field (`people-page.ts`), never spread a record, and a
  test lists them (`src/app/(app)/churches/church-row.test.ts`). An action returns only what its caller reads.
- A picker that finds a person by name is `PersonCombobox` (`src/components/person-combobox.tsx`, over `usePersonSearch`):
  give it a call to a Server Action that names the fields it shows. It searches only what is typed, never the name just chosen, ignores
  late answers and tells a failed search ("Try again") from nobody found.
- Links that open a Church (`/<slug>...`) from a list, the switcher or the menu take `prefetch={false}`: rendering a
  Church page, a prefetch too, records it as the last used or audits an Instance administrator's visit.
- Menu: `src/config/navigation.ts` + key in the `Nav` namespace. A Church screen goes into `churchNavigation` (shown
  while its Church is open, hidden without its Church `permission` there), an Instance administrator's into
  `instanceNavigation`, the person's own into `personalNavigation` (or, about their account and their own record, as
  Settings and My Assignment history, into the user menu, `src/components/layout/user-menu.tsx`, with a `UserMenu` key); `permission` hides it from users without it.
- A date is written in one of three formats, with the month always in letters (`src/i18n/formats.ts`; TypeScript refuses another name):
  `format.dateTime(date, "table")` in a list or a cell ("Apr 3, 2026"), `"tableTime"` wherever a date has its hour, in a
  sentence too, and `"text"` in a sentence or a heading ("April 3, 2026"). A third argument adds the zone or the weekday.
  `year: undefined` only where a heading states the year or for the Assignments a notification is about; the dates of an
  Unavailability (`describeUnavailability`) leave it out while it is the current one, given `useNow()`, and never in an export. Never `dateStyle` or
  `day`/`month` by hand, except a month alone (`{ month: "long", year: "numeric" }`).
    - An hour alone is `{ timeStyle: "short" }`. A Service's date and hours are what its Church announced, not an instant: format
      `localDate` with `formatLocalDate` (`src/components/format-local-date.ts`) and the hours with `formatServiceHours` or `announcedHour`, never `startsAt` in the reader's zone.
      A spreadsheet (CSV, xlsx) is data: ISO dates and `HH:mm`.
    - A number people read goes through `format.number`, or `{count, number}` in a message (`{count}` alone prints `1234`).
- Permissions: pages check `can(actor, "<permission>")` and call `notFound()` without it; client components receive
  booleans (`canManage`) from the page. The service checks again (`authorize`).
- Welcome phrase: each page ends with `<WelcomePhrase subject="..." />` (`src/components/welcome-phrase.tsx`) as
  the last child of its root fragment (an access page: under the card; a page opened from a link: inside it, in the
  page's `language`), never in a layout or dialog. A page that asks for an answer, brings bad news or
  is about Consent, My Churches or an export of personal data goes into the architecture test's list of screens without one
  instead. The subjects are
  in the description of `GET /api/v1/welcome-phrases`, which a new screen updates too.
- A list with nothing to show says which of three things happened (`src/components/empty-state.tsx`), never one in place of another:
    - `NothingYet`: it was read and is empty; `hint` says how to start.
    - `NothingInFilter`: the filters of the address leave nothing; `clearHref` is the same list without them ("Clear filters"). The
      link moves the focus to the title of the `<section aria-labelledby>` around the list, so the list sits in one.
    - `LoadFailed`: it could not be read; it shows the refusal, with its remedy, and "Try again". No toast too. `onRetry` first moves the
      focus to the list's title or group, since the button goes away while the list is read; with `retrying` the button
      stays, busy, and what goes moves the focus.
- A long list that is sent whole and does not page (`history/history-months.tsx`) skips the layout of what is off screen:
  `content-visibility: auto` on each group, with an estimated `contain-intrinsic-size`. Searching in the page still finds it.
- A list with its open record beside it (`swaps/swap-queue.tsx`): below `lg` only one of the two shows, chosen by the id in the
  address with classes, never by measuring the window. Without an id a wide screen may show the first record, without
  `aria-current`, which a phone would read too. What acts on the record takes its id as `key`.
- A page opened by a link (`src/app/(auth)/access-result.tsx`): the result of an answer replaces the content with `AccessResult`, whose
  title takes the focus and is read once: no `role="status"`, no toast. When the content changed before the answer arrived, the
  service refuses it with a code, the page reads itself again, and `ContentChanged`, beside the buttons, says what changed and that
  nothing was sent. For a Privacy notice that is the Church's own summary, `NoticeChanges` (`src/components/privacy/notice-changes.tsx`). The person answers again; the page never does.
- A record that opens over its list from the address (`?person=`, `people/person-dialog.tsx`): its link is a `NavigationLink`, since the
  server must read it. What the page already sent, another tab or the list behind it, changes the address with
  `window.history` (`usePersonAddress`) and is read there with `useSearchParams`, so it answers at once: closing uses `pushState`, tabs
  `replaceState`. The page sends the id it read beside the record: a null record says "not available" in the dialog, over the list.
- The submit button of a form stays enabled until the work starts. Sent with something missing, the form says what at that field or
  step and moves the focus there (`swap-composer.tsx`). Typed confirmations are the exception. The box where someone confirms being a
  minor's Guardian is `GuardianConfirmation`, with `useGuardianConfirmation` (`src/components/privacy/guardian-confirmation.tsx`).
- A file of `/api/v1` is downloaded with `FileDownload` (`src/components/file-download.tsx`), a Report with `ReportDownload`, never with a
  plain link, whose refusal would open JSON.
- What the page read and an answer given here changes (not a field) is `usePageValue` (`src/hooks/use-page-value.ts`), never
  `useState(prop)`, which a refresh does not reach.
- Accessibility (WCAG 2.2 AA): icon-only buttons have `aria-label`; new screens go into the list of
  `tests/e2e/specs/accessibility.spec.ts` (axe, light and dark). Theme changes keep 4.5:1 text contrast, under the pointer
  too: a button's hover never thins its background (`bg-primary-hover`, not `bg-primary/80`).
- One `h1` per page and no level skipped, which every `expectAccessible` checks. `CardTitle` is an `h2`; in a section with a
  title of its own, `render={<h3 />}`. A page's title is `type-title` and a section's may be `type-heading`.
- `DialogContent` and `AlertDialogContent` never pass the window's height and scroll inside: a dialog sets its width, never
  `max-h-…` or `overflow-y-auto` (architecture test). One that fills a phone's screen says `max-h-none`.
- Set once in the base layer of `src/app/globals.css`, never in a component: balanced titles (`h1` to `h6`), `overflow-wrap: anywhere` on `body`, the answer and the colour of a tap,
  and the page that does not bounce with a mouse. What takes a drag of its own says `touch-none`. The colour of the browser's
  bar is `src/components/theme-color.tsx`.
- Nothing fixed covers the end of a page: `main` leaves room for the assistant's launcher (`app-shell.tsx`), and toasts show at the
  top (`ui/sonner.tsx`). A box that scrolls over the page takes `overscroll-contain`.
- Motion: name the properties that animate (lint refuses `transition-all` without a written reason), and never animate
  what lays the page out (width, height, margin, padding). Directional slides live in one module (`Slide` and `askSlide`,
  `src/components/slide.tsx`), which lint keeps as the only place that imports or renders `<ViewTransition>`. With reduced
  motion one block of `src/app/globals.css` keeps only short fades: transforms change at once, loops stand still and view
  transitions do not run. What would then jump (a `translate` or `scale` that is only there to move) is written with
  `motion-safe:`, as in `ui/sheet.tsx`.
- Optimistic concurrency: lists that edit rows pass the row version (`updatedAt` as ISO) to the action, which sends
  it to the service (`expectedUpdatedAt`) — see `src/app/(app)/users/`.
- A dialog that edits a record: its form is a component of its own inside `FormDialog`, mounted anew by each opening, which takes
  the record and its version together (`const [record] = useState(props.record)`) and sends that version, never a newer one from
  the page. A new edit dialog joins the table of `src/app/(app)/[church]/edit-dialogs.test.tsx`; one that creates, the table of
  `src/app/(app)/form-dialogs.test.tsx`. One that reads its record from the API as it opens has
  no fields and no Save until it has it: a failed read shows the error with "Try again"
  (`src/components/assistant/knowledge-source-dialog.tsx`, with a test of its own); its title takes the focus meanwhile
  (`initialFocus` of `FormDialog`).
- What few people open does not come with the page: `import()` it when the person approaches or asks, with a skeleton at once and
  the failure told in its place. `OnDemand` (`src/components/on-demand.tsx`) does it, with `preloadOnApproach(load)` on the button.
  A dialog's title, button and record stay with the page, and its form arrives (`person-form-dialog.tsx`): keep the record in state
  outside `OnDemand`, so it is the one of the opening. The skeleton is `FormSkeleton` (`src/components/form-skeleton.tsx`). A component test imports the form too, so it does not wait for it to compile.
  Others: `loadChat` (`src/components/assistant/load-chat.ts`); the authentication client in `user-menu.tsx`; PDF.js, with the
  PDF's request (`reports/schedules/pdf-viewer.tsx`). On a page the skeleton has the height of what arrives and shows its text when the page
  already has it (`rich-text-editor-skeleton.tsx`). A long list arrives when its field is reached: made in the browser (`listTimeZones`), or
  read by a Server Action (`useCountries`), with `RetryInList` (`src/components/retry-in-list.tsx`) in the list for a failure.
  What only formats, such as a phone in the Privacy notice, is rendered by the page and given to the client component as a prop. A helper or constant a client component needs lives in a module without Zod
  (`features/<feature>/constants.ts`, `notifications/kinds.ts`), which `schemas.ts` re-exports; types come with `import type`.
  The architecture test keeps the shell free of schemas, the authentication client and the chat, and the pages opened from a link
  free of schemas and the phone library.
- First data comes from the page. What the browser must read again (a poll, or what waits until the person asks) goes through
  `usePrivateRead(scope, path, { enabled, every })` (`src/hooks/use-private-read.tsx`), the only module that imports `swr`, with
  `use-private-pages.ts` beside it (lint and architecture test). It reads the existing `GET` of `/api/v1`. The cache belongs to the signed-in person (`PrivateReads`, in
  `src/app/(app)/layout.tsx`; a component test wraps with it) and `scope` is the Church's or the Link's id, never its slug, or `"instance"` for the settings of the Instance.
  `denied` (`401`, `403`, `404`) hides the data and stops the poll; another failure keeps the data beside `error`. Never keep the
  previous key's data, preload private data or store the cache on the device. `paused` keeps the data and reads nothing (a
  closed chat, a reply still arriving). A list "Show more" extends is `usePrivatePages` (`use-private-pages.ts`), whose poll
  reads every page on screen, so keep it slow. `usePrivateCache` changes what was read, on screen or not: the chat's replies write there, and only the message log renders.
  `useExtendedRead`, beside `usePrivatePages`, is for a list whose first page is also written that way and that goes on with "Show
  more": the messages and the conversations.
  `useNextPages`, in the same file, is for a list whose first page comes from the server: Home's Assignments. The page's own rows win over
  the read ones, and what was added is read again each time the page renders.
  A preview the person approves, a file and an AI reply do not use it: reading again would change or repeat them.
- Nothing typed is lost without asking "Discard the changes?".
    - A dialog with a form is `FormDialog` (`src/components/form-dialog.tsx`): opened by its `trigger` or by a parent's `open`, it mounts
      what is inside it anew each time, with no `key` (architecture test). So a step that follows the form (the key just created) is a
      state of a component in there, never of the dialog. The form calls `useDialogForm({ dirty, saving })`, closes with its
      `close` once saved and ends with `FormDialogFooter`, which shows Cancel and the refusal (`failure`), never a toast too. Another
      Cancel is a `DialogClose`. With two forms (`create-church-dialog.tsx`) each calls `useDialogForm` and gives its footer `pending`.
      A file on its way is something to lose too: `onUploading` of `FileUpload` goes into `dirty`, and leaving stops the upload.
    - A form on a page calls `useUnsavedChanges(dirty)` (`src/hooks/use-unsaved-changes.tsx`) and always renders its `question`; the
      page asks once for all its forms. Links of the app and closing the tab ask by themselves. What discards in another way
      ("Load the current version", a button that navigates with `router.push`) goes through `ask(() => …)`.
      A form the page keeps mounted passes `staysOnPage: true`: links that change only the query (a filter, a tab, a list beside it)
      lose nothing and do not ask.
    - A form on a page is never keyed by its record's version (architecture test). It uses `usePageForm` (`src/hooks/use-page-form.ts`):
      a refresh shows in the untouched fields and keeps the edited ones, `save` sends the right version and applies the answer. Its
      action returns the new version and what was kept. Cards that edit the same record pass its `id`, so that saving one is no
      conflict for the others. The fields are `Controller`s. A form kept in a state, not in React Hook Form, uses `usePageRecord`.
    - A version refusal keeps the text and offers "Load the current version", which asks first. `FormDialogFooter` does it by itself: the
      form's record must come from the page's props, not from a copy its parent took on opening. On a page:
      `<ActionFailure failure={failureOf(form)} current={page.current} />`, with `{page.question}` always rendered.
    - `dirty` compares with what the form opened with, so a letter typed and deleted is no change: `formState.isDirty` when every field is a plain
      value changed by the person; with `setValue`, or a list whose order says nothing, compare the values (`sameServiceForm`).
    - **The browser's Back does not ask**: Next.js has no reliable way to block it. The limit is accepted. Filters and searches do not
      ask either: never pass them as `dirty`.
- Client components receive plain data from server components; they never import server modules (`@/lib/db`,
  services, `@/lib/env`).
- A number typed in settings is a text field, never `type="number"`, which hides what cannot be read: `SettingField` with `kind="whole"` or
  `"decimal"` (`src/components/setting-field.tsx`; also `code`, `url` and `secret`, and `SettingSwitch`), over the texts and schemas of
  `src/lib/number-text.ts` (`numberText`, `optionalNumberText`, `numberAsTyped`). It takes and shows the reader's separators.
- Base UI `Checkbox`/`Switch` render a `span`: `<label htmlFor>` doesn't name them — add `aria-labelledby` pointing to
  the label's `id` (see `create-webhook-form.tsx`).
