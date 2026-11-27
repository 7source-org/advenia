# A Person is its own table beside the login, and each identity field has one owner

Better Auth requires `user.email`, unique, and offers no user merge, so a Person without a login cannot be a `user`
row. Advenia keeps a `person` table with an optional, unique `userId`; every login has exactly one Person, and a Link
ties a Person (not a login) to a Church. Name, e-mail, photo and language are kept on the Person only while it has no
login; once it has one, they are read from `user` (with `timeZone`) and the Person's columns are null, enforced by a
database check. Phone and birth date, which `user` lacks, always live on the Person. One service resolves the effective
identity, so no field is copied or kept in sync between the two tables. The owning Church of a Person without a login
is the Church of its only Link, with no column of its own.

## Considered Options

- `user` rows with placeholder e-mails for people without a login: they would show in every user listing, a
  phone-only person would need an invented e-mail, and a real e-mail could become a login through forgot-password.
- A forced-nullable `user.email`: undocumented, and needs guards across Better Auth and this repo (research in
  Person and login in Better Auth).
- Identity on the Person for everyone, synced to `user` by hooks: two copies that can drift, and a merge would have to
  reconcile them.
