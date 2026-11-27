# Advenia ships privacy mechanisms with protective defaults, not the law of any country

An Instance may serve Churches in several countries, each under its own data protection law (LGPD, GDPR, Kenya's Data
Protection Act and so on). Advenia encodes no country's law: it offers the mechanisms those laws ask for — consent given
digitally by the person or their guardian, a manual minor mark, a versioned privacy notice, retention of inactive
people, export and removal — with defaults that hold almost everywhere (consent required, 24-month retention), and each
Church configures them for the country it is in, answering for that as the controller. A Church records its country, but
only for defaults and display (phone prefix, suggested time zone, the privacy notice), never to switch a rule. The
documentation may show how to configure a Church for LGPD or GDPR as examples, not as behaviour of the app.

## Considered Options

- Per-country legal presets chosen from the Church's country (age of consent, whether consent is required, deadlines):
  every new country needs legal research and upkeep, and a wrong or stale preset gives a Church false assurance that the
  app made it compliant.

## Consequences

- Consent can only be given by its holder, through the link they receive or their login: it is the one record a Church
  can prove (the burden of proof sits with the controller under LGPD art. 8 §2 and GDPR art. 7(1)). No one in the
  Church can mark someone as having consented.
- A country may ship a ready privacy notice text (Brazil first, in pt-BR, written for the LGPD). It is a default text,
  not a rule: the Church adopts it as controller when it publishes it, and may edit it like any other.
