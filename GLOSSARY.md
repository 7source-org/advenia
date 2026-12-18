# Advenia

The local life of Seventh-day Adventist churches that ACMS does not cover: ministries, the people who serve in them
and the schedules that organise that service.

## Language

**Instance**:
One installation of Advenia, run by whoever deploys it, serving one Church or several (_instalação_).
_Avoid_: Server, deployment, site

**Church**:
A local congregation, the unit whose data an Instance keeps apart from every other Church's (_igreja_).
_Avoid_: Tenant, organization, congregation

**Instance administrator**:
The person who operates an Instance: creates and deactivates its Churches and names their first administrators, with
access to every Church's data (_administrador da instalação_).
_Avoid_: System admin, super admin, Multi-Church Admin

**Church administrator**:
A person with a login who runs one Church: its people, Ministries, Services, settings and every Schedule, and who names
or removes the Church's other administrators; a Church always keeps at least one (_administrador da igreja_).
_Avoid_: Church Admin, owner, manager

**Default Ministry**:
One of the eight Ministries a Church is offered when it is created and may add later from the catalogue (Sound, Music,
Welcome, Preaching, Cleaning, Sabbath School, Deacons, Deaconesses), named in the Church's default language; once
added it is an ordinary Ministry, with no mark of where it came from (_ministério padrão_).
_Avoid_: Template, preset

**Ministry**:
A group of people in a Church who serve in its Services, such as sound or reception (_ministério_).
_Avoid_: Department, team

**Ministry leader**:
A person with a login who coordinates one Ministry and builds its Schedules, named by a Church administrator or by
another leader of that Ministry; a Ministry may have several, and leading one Ministry says nothing about the others
(_líder de ministério_). Leading any Ministry of a Church also makes them one of its Ministry leaders there: they see
its people by name and the contacts of their Ministries' people, and register newcomers into those Ministries.
_Avoid_: Ministry Admin, coordinator, director

**Position**:
A function within a **Ministry** that people fill in a **Service**, such as projection or keyboard. A **Ministry**
starts with one implicit Position and uses it whenever it has no active explicit Positions; each **Person** serving in
the **Ministry** may be open to any of its Positions or limited to chosen ones (_função_).
_Avoid_: Role, slot

**Coverage target**:
The number of people planned for a **Position** in a **Schedule** (_meta de cobertura_).

**Service series**:
A **Church**'s weekly pattern for a **Service**, with a name, weekday, hours and the **Ministries** expected to serve
(_série de cultos_). An occurrence keeps its original Monday-to-Sunday week within the series, even when moved
to another date.
_Avoid_: Recurring Service, event template

**Service**:
A gathering of a **Church** on a specific date, with a start and end time, for which **Ministries** may be scheduled.
It can belong to a **Service series** or be arranged as a one-off (_culto_).
_Avoid_: Event, meeting

**Schedule**:
The assignments for one Ministry in one Service. Its Draft is visible to the people who manage it. Publication
makes the Schedule visible to the Church (_escala_).
_Avoid_: Roster, rota

**Monthly Schedule**:
One **Ministry**'s Published Schedules for the **Services** of a month, read together (_escala do mês_).
_Avoid_: Ministry report, month roster

**Unified Schedule**:
Every Published Schedule of one **Service**, all its **Ministries** read together; it has no state of its own
(_escala geral_).
_Avoid_: General schedule, Service roster

**Notice-board sheet**:
A **Monthly Schedule** or a **Unified Schedule** made to be printed and pinned at the church: names only, never how each
person responded (_folha do mural_).
_Avoid_: Report, poster

**Assignment**:
One Person filling one Position in a Schedule, which that person confirms or declines (_escalação_).
_Avoid_: Slot, schedule member

**Person**:
Someone a Church schedules, kept once per Instance whether or not they have a login: a member of that Church, a child,
a guest from another church or a non-Adventist speaker alike; baptism or church membership is not recorded. Without a
login a Person belongs to the Church that registered them; with one, to themselves (_pessoa_).
_Avoid_: Member, Volunteer, User, Account

**Login**:
The means by which a Person signs in to Advenia, with an e-mail unique in the Instance; a Person has at most one, and
having one makes them owner of their identity (_login_, _acesso_).
_Avoid_: User, Account

**Invitation**:
A Church's offer to a Person it registered to take a Login, or, when their e-mail already has one, to join that Login;
nothing changes until the person accepts, and they may decline; a **Church import** brings them **unsent**, with no link
until the Church sends them (_convite_).
_Avoid_: Sign-up, merge request

**Link**:
A Person's tie to one Church, holding what that Church knows of them: Ministries, church office, notes, Guest mark,
consent, guardian and whether they are active there; deactivating or removing someone in a Church acts on their Link (_vínculo_).
_Avoid_: Membership, enrollment

**Removal**:
Erasing a Person's **Link** for good, unlike deactivating it: what the Church knew of them is gone, a Person without a
**Login** goes with it, and their past service shows only as a removed person; done by a **Church administrator**, by
the person leaving the Church, by retention or by deleting the Login (_remoção_).
_Avoid_: Deletion, purge, anonymisation

**Retention period**:
How long a Church keeps an inactive **Link** before its **Removal** happens on its own, counted from its deactivation;
set by the Church, which may choose never (_prazo de retenção_).
_Avoid_: Expiry, TTL, data lifetime

**Consent**:
A Person's agreement, given only by them or, for a minor, by their Guardian, that a Church may keep and use their data
under its privacy notice; it is given, refused or revoked per Link, and no one in the Church can give it for them
(_consentimento_).
_Avoid_: Opt-in, acceptance, terms

**Advenia assistant**:
The conversational way to consult and act in Advenia within the permissions of the person making the request
(_assistente do Advenia_).

**Assistant acceptance**:
A Person's own agreement to use the **Advenia assistant** in one Church, given per **Link** (for a minor, by their
**Guardian**); revoking it erases their conversations, summaries and preferences there. It is not **Consent**, which
covers the Church keeping their data (_aceite do assistente_).
_Avoid_: Consent, opt-in

**Conversation retention**:
How long the **Advenia assistant** keeps conversation messages and their summaries, in days: the **Instance** sets the
maximums and a **Church** may shorten them; unlike a **Retention period**, it never removes a **Link**
(_retenção das conversas_).
_Avoid_: Retention period, TTL

**WhatsApp authorization**:
Permission for a **Church** to send WhatsApp **Notifications** to a specific number under a **Person**'s **Link**
when using Meta Cloud API. For a minor, the **Guardian** decides and may authorize the minor's own number
(_autorização para receber mensagens pelo WhatsApp_).
_Avoid_: Consent, channel preference

**Consent request**:
The message asking a Person, or a minor's Guardian, for Consent, carrying a link to the page where it is given or
refused (_pedido de consentimento_).
_Avoid_: Consent invitation, consent form

**Guardian**:
The adult who answers for a Person a Church treats as a minor there: recording one on the Link is what marks the
Person a minor; holds that Person's Consent and is copied on their Notifications; not a Person (_responsável_).
_Avoid_: Parent, tutor

**Privacy notice**:
The text a **Church** publishes telling people what it does with their data, in numbered versions that never change once
published; **Consent** is always given to one version (_aviso de privacidade_).
_Avoid_: Terms, privacy policy, terms of use

**Data protection contact**:
Who answers a **Church**'s people about their data (a person or a role, such as an _encarregado_ or DPO), shown beside
its **Privacy notice** (_contato de proteção de dados_).
_Avoid_: DPO, encarregado (as the term itself), privacy officer

**Church office**:
The post a Church records a Person as holding there, such as elder, deaconess or treasurer, kept on their **Link**;
informative only, it is not a role and grants nothing (_cargo_).
_Avoid_: Position, role, title

**Guest**:
A Person who serves a Church without being part of it, such as a visiting preacher or singer (_convidado_).
_Avoid_: Visitor, external

**Unavailability**:
A time a Person cannot serve, as a date range or a weekday that repeats, all day or within hours; declared by the
person, it holds in every Church they serve, while one a Church records for them holds only there (_indisponibilidade_).
_Avoid_: Absence, block, availability

**Conflict**:
A warning on an Assignment whose Person is unavailable then or holds another Assignment in an overlapping Service of
the same Church; it never prevents the Assignment (_conflito_).
_Avoid_: Clash, impediment

**Swap**:
Two Persons scheduled in the same Ministry trading their Assignments, asked by one and accepted by the other, with no
leader's approval (_troca_).
_Avoid_: Exchange, substitution

**Handover**:
A Person passing their Assignment to another Person of that Ministry who is not already on that Position, once that
person accepts (_repasse_).
_Avoid_: Transfer, substitution, replacement

**Notification**:
A message Advenia sends a Person about their Assignments, swaps, consent or the Church's Privacy notice, delivered at
once to every channel they have on: e-mail, WhatsApp, and in the app for people with a login; one Notification covers
everything a single change did to that Person. Invitations and messages about the Login itself are not Notifications
(_notificação_).
_Avoid_: Alert, message

**Reminder**:
A Notification sent a set number of days before a Service starts, or before its confirmation deadline, to people on
it who have not declined, one per Person, Service and moment it falls due (each reminder day before the Service's
current start, and the day before the deadline); a Person may turn reminders off (_lembrete_).
_Avoid_: Alert, follow-up

**Stop reminders link**:
The link in every Reminder that turns the Person's reminders off once confirmed, without a Login, as the Person or
their Guardian; essential Notifications keep coming (_link para parar lembretes_).
_Avoid_: Unsubscribe link, opt-out

**Response link**:
The link in a Notification that lets whoever receives it confirm or decline one Assignment without a Login, as the
Person or their Guardian, until the Service ends (_link de resposta_).
_Avoid_: Magic link, token, confirmation link

**Delivery log**:
The Church's record of each Notification it sent, per channel, with whether it went out, kept for 90 days
(_registro de envios_).
_Avoid_: Notification log, history

**Report**:
A read-only summary of a Church's Published Schedules over a period, computed when asked and never saved, which its
viewer may download (_relatório_).
_Avoid_: Statistics, analytics, dashboard

**Assignment history**:
A person's own Assignments on Published Schedules across every Church where they have a Link, with how each ended,
seen only by that person (_histórico de escalas_).
_Avoid_: Personal report, my participation

**Church export**:
A complete, password-protected file of one Church's data, made only to move the Church to another Instance and opened
only by a Church import; not a backup, and not the export of a single Person's data (_exportação da igreja_).
_Avoid_: Backup, dump, data export

**Church import**:
Creating a Church on an Instance from a Church export (_importação da igreja_).
_Avoid_: Restore, migration

**Welcome phrase**:
A short phrase in Advenia's own voice with a Bible verse that suits it, text and reference, shown on the screens of
the app. It suits what the person does there and may suit the weekday and part of the day; on the same screen and
in the same part of the day, everyone sees the same one, in every Church (_frase de acolhida_). Some messages and the
notice-board sheets carry its verse alone, without the phrase.
_Avoid_: Verse of the day, quote, greeting
