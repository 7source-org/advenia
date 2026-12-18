import type { ReadyTextSource } from "./types";

// The generic ready text in English, for every country without a ready text of its own. Bump `version` on every change.

export const genericEn: ReadyTextSource = {
    id: "generic",
    country: null,
    locale: "en",
    version: 6,
    retentionPeriod: (months) =>
        months === null
            ? "until the person, or their guardian, asks for it to be removed"
            : `for ${months} months after the person stops taking part, and is then erased`,
    template: `<h2>{{churchName}} privacy notice</h2>
<p><strong>{{churchName}}</strong> uses Advenia to organise the church's schedules and ministries. This notice explains which personal data we keep, what for, who it is shared with and what your rights are.</p>
<h3>Who answers for your data</h3>
<p>{{churchName}} decides what is recorded and answers for it. The data protection contact is shown with this notice: reach out to them with any request or question.</p>
<h3>What we keep</h3>
<ul>
<li>name, e-mail, phone and photo;</li>
<li>birth date, when given;</li>
<li>the ministries you serve in, your schedules, your swap and handover requests (with the reason, when given) and your church office;</li>
<li>notes the church's administrators keep to organise the service;</li>
<li>the periods when you cannot serve, with a reason if you give one, erased once they are past;</li>
<li>for children and teenagers, their guardian's name and contact;</li>
<li>when the church sends notifications by WhatsApp: the WhatsApp authorizations given (number, who gave them and when) and, for 90 days, the messages sent and their delivery status;</li>
<li>when you choose to use the church's Advenia assistant: your acceptance, your preferences, your conversations with it and their summaries, for as long as the church sets within this Advenia installation's limits (by default, 30 days for conversations and 90 days for summaries); voice notes are deleted right after they are transcribed, and the church's administrators never see your conversations.</li>
</ul>
<h3>What for</h3>
<ul>
<li>organising schedules, ministries and communication between those who serve;</li>
<li>telling you about your schedules and changes to them;</li>
<li>the church's local administration.</li>
</ul>
<h3>On what basis</h3>
<p>We process your data with your <strong>consent</strong>, which you may withdraw at any time. Children's and teenagers' data is processed with their guardian's consent.</p>
<h3>Who we share it with</h3>
<ul>
<li>whoever runs the Advenia installation where the data is hosted;</li>
<li>the e-mail provider that delivers the system's messages;</li>
<li>when the church sends notifications by WhatsApp, the WhatsApp provider it selected (an EvolutionAPI server run for this installation or Meta's WhatsApp Business Platform), which receives the number and the message;</li>
<li>when you use the Advenia assistant, the artificial intelligence provider this installation selected, which receives your requests and what the assistant reads to answer them; usage and cost totals are kept without your name;</li>
<li>whoever visits the church: schedules with the names of those who serve may be posted on its notice board;</li>
<li>the systems {{churchName}} connects to Advenia (through webhooks or the API), under its responsibility.</li>
</ul>
<p>We never sell your data or hand it over for advertising.</p>
<h3>How long</h3>
<p>We keep your data while you take part in the church. After that, it is kept {{retentionPeriod}}.</p>
<h3>Your rights</h3>
<p>You may access your data, correct it, ask for a copy, withdraw your consent and ask for it to be erased. Withdrawing consent means you no longer take part in the church's schedules in Advenia. Use the "manage consent" link you received by e-mail, or talk to the data protection contact. You may also complain to your country's data protection authority.</p>
<h3>Changes to this notice</h3>
<p>Every change to this notice is published as a new version, with its date and a summary of what changed. Your consent stands for the version you gave it to.</p>`,
};
