# Welcome phrases

A short phrase in Advenia's voice with a Bible verse that suits it, shown at the foot of almost every screen
([GLOSSARY.md](../../../GLOSSARY.md)). Everyone sees the same one on the same subject in the same part of the day. No
table, setting or screen of its own: the texts ship with the app and load only on the server.

| Where                       | What                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `phrases/<subject>.ts`      | Our phrases, the three languages side by side                                                                             |
| `verses/<translation>.json` | The verses of one translation, by passage (`MAT.11.28`, or `PSA.121.1-2` for a range)                                     |
| `moment.ts`, `draw.ts`      | The part of the day of an instant and which phrase it gives; the verse a message or a sheet carries alone, by its own key |
| `texts.test.ts`             | The rules below that a machine can check                                                                                  |

The [verses are quotations](verses/NOTICE.md) outside the project's licence.

## Adding or changing a text

- **A phrase**: give it a code no phrase has used, when it may be drawn (`when`) and a passage. `standsAlone` only on a phrase for any moment.
- **A verse**: add it to the three files under the same passage code and check each one against its source below. A passage
  has one excerpt in the whole app, whichever subjects quote it. No test compares it with the source.
- **A translation**: replace its file, with the same passages, its abbreviation and its full credit, and update
  `verses/NOTICE.md` and the root `NOTICE`. Our phrases hold when a translation changes.
- **A language**: every phrase, and a Bible translation chosen for it with every passage. Nobody sees another language's
  phrases in its place.
- At most 250 verses in each translation: half of the 500 that ARA and Reina-Valera 1960 allow.

Adding or removing phrases changes what is drawn after the update.

## The phrase

- One or two short sentences, at most 70 characters without the emoji.
- **One emoji, at the end**, the same in the three languages and different from the others of its subject. It decorates:
  the sentence must make sense without it, and screen readers skip it. The verse has none, so messages and sheets, which
  carry only the verse, have no emoji.
- Speaks to the person as _você_, _you_ and _tú_, without assuming gender. No exclamation marks, demands or guilt.
- Does not repeat the verse's main words, so it still holds if a translation changes.
- No "good morning", "good afternoon" or "good night": Church Home already greets, and a page left open would be wrong
  later. "Happy Sabbath" is the exception, in some Sabbath phrases.
- Sabbath phrases speak of rest, worship and God's presence. They never encourage work in the app nor reprove whoever
  opened it, who may be serving at that moment.
- Access comes before the time zone is known. Its phrases for a part of the day or the Sabbath make sense at any other
  moment too, so none names the time or says "Happy Sabbath".
- Nothing on the Schedules subject pushes a person to accept an Assignment, nor on the Swaps subject to accept a request.
  Its verses describe or give thanks: none tells the person to carry someone else's burden.

## The verse

- The same passage in the three languages, at most 160 characters, and once within a subject. A passage that
  serves several subjects has the same excerpt in all of them.
- An excerpt is allowed when it has complete meaning and respects its context. It starts where the verse, one of its
  sentences or a quoted speech starts, and the reference stays plain, without letters or ellipses.
- The words are exact. Only typography changes: a capital at the start, a full stop at the end, the line breaks of
  Reina-Valera's poetry joined into running text, and "Selah" left out.
- The name of God keeps the capitals of each source: SENHOR in ARA, LORD in the King James. Reina-Valera has Jehová, and
  JAH in some psalms.
- Left out: tithes and money, judgement and threats, promises of reward, health or prosperity to whoever serves, and
  demands to keep the Sabbath. The hope of Jesus' return is welcome, always as joy.
- **Stands alone** marks a verse that e-mails, WhatsApp messages and sheets may carry: clear without the phrase and not
  tied to a day or time, so only among those for any moment.

## Sources

Every verse was looked up one by one on 2026-12-13.

- **ARA**: [Bíblia Online](https://www.bibliaonline.com.br/ara), compared with the
  [Novo Tempo Bible](https://pesquisa.biblia.com.br/pt-BR/ARA), whose capitals were kept.
- **King James**: [eBible.org](https://ebible.org/eng-kjv2006/). Its file splits "whatsoever" in Colossians 3:17 and 3:23;
  the usual spelling was kept.
- **Reina-Valera 1960**: [Bible Gateway](https://www.biblegateway.com/versions/Reina-Valera-1960-RVR1960-Biblia/), with no
  second source.
