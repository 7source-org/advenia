# The native app is a client of a person's session, against any Instance

A native Advenia app for Android and iOS will be built as a separate project after this one, calling `/api/v1`. It
signs in as the person and holds a session like the browser's; API keys stay for system-to-system integrations, and
the app never uses one. So "session only" in any decision means a person's session from any client, not the browser
cookie, and every action a person takes on the web must also exist in `/api/v1` with a session: nothing lives only in a
Server Action or a page. Because Advenia is self-hosted, the app is one generic store app: the person types their
Instance's address, and a public `GET /api/v1/instance` tells the app the Instance's name, the logo, Advenia and API
versions and enabled sign-in methods. The logo is always Advenia's: an Instance never replaces it.

## Consequences

- How the session reaches a native client (Better Auth's `bearer` or Expo plugin, or another) is chosen in the app
  project; until then nothing may depend on cookies, browser redirects or form CSRF to work, and `apiHandler` will accept
  a non-cookie session when the app arrives.
- Links sent by e-mail (Invitation, Consent request, "manage consent", password reset) stay web pages that work in any
  browser; the app may later open them through universal / app links, the web page always the fallback. Their actions
  (accept or decline an Invitation, give or refuse consent) also exist in `/api/v1`, authenticated by the link's token,
  and an acceptance that creates a login returns a session the app can use.
- `/api/v1` never breaks from 1.0.0 on (already a rule, and the app comes after it): an app release must work against Instances of different versions, and reads
  the versions from `GET /api/v1/instance` to warn when an Instance is too old.
- Required of Notifications once the app exists: push to the app, with a device registered per session and dropped
  when the session ends. Until then in-app Notifications are read through `/api/v1` (list, unread count, mark as
  read); push and device registration arrive with the app project, which also picks the push provider.

## Considered Options

- One app per Church or per Instance, built and published by each: out of reach for local churches.
- The app signing in with an API key per person: keys are long-lived, made for systems, and would bypass the
  "never through an API key" guards on consent and removal.
