# A Person exists once per Instance, owned by the Church that registered them until they have a login

Advenia keeps one Person per Instance holding the identity (name, e-mail, phone, photo, language, time zone), with the
login as an optional attribute, and a Link per Church holding what that Church knows of them (Ministries, notes,
consent, guardian, active or not). A Person without a login belongs to the Church that registered them: only its admins
see and edit them, and another Church that registers the same person creates its own Person, so no Church learns what
another recorded. A Person with a login owns their identity, and accepting an invitation whose e-mail already has a
login merges the Church's Person into it. Changing this later means splitting or merging people across every Church's
data.

## Considered Options

- A Person per Church, with a separate User for the login: duplicates the identity of anyone who serves in several
  Churches and needs a second, login-only entity with the same columns.
- One Person per Instance deduplicated by e-mail at registration: shares data one Church recorded with another without
  the person's consent, and lets two Churches edit the same record.
