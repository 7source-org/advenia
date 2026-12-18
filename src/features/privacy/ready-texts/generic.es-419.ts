import type { ReadyTextSource } from "./types";

// The generic ready text in Latin American Spanish, for every country without a ready text of its own. Bump `version`
// on every change.

export const genericEs419: ReadyTextSource = {
    id: "generic",
    country: null,
    locale: "es-419",
    version: 6,
    retentionPeriod: (months) =>
        months === null
            ? "hasta que la persona, o su responsable, pida que se eliminen"
            : `durante ${months} meses después de que la persona deje de participar, y luego se eliminan`,
    template: `<h2>Aviso de privacidad de {{churchName}}</h2>
<p><strong>{{churchName}}</strong> usa Advenia para organizar los turnos y los ministerios de la iglesia. Este aviso explica qué datos personales guardamos, para qué, con quién se comparten y cuáles son tus derechos.</p>
<h3>Quién responde por tus datos</h3>
<p>{{churchName}} decide qué se registra y responde por ello. El contacto de protección de datos aparece junto a este aviso: escríbele para cualquier pedido o duda.</p>
<h3>Qué datos guardamos</h3>
<ul>
<li>nombre, correo electrónico, teléfono y foto;</li>
<li>fecha de nacimiento, cuando se informa;</li>
<li>los ministerios en los que sirves, tus turnos, tus solicitudes de cambio y traspaso (con el motivo, cuando se informa) y tu cargo en la iglesia;</li>
<li>notas que la administración de la iglesia registra para organizar el servicio;</li>
<li>los períodos en los que no puedes servir, con un motivo si lo das, borrados cuando pasan;</li>
<li>para niños y adolescentes, el nombre y el contacto de su responsable;</li>
<li>cuando la iglesia envía avisos por WhatsApp: las autorizaciones de WhatsApp dadas (número, quién las dio y cuándo) y, durante 90 días, los mensajes enviados y el estado de su entrega;</li>
<li>cuando eliges usar el asistente de Advenia de la iglesia: tu aceptación, tus preferencias, tus conversaciones con él y sus resúmenes, durante el plazo que la iglesia defina dentro de los límites de esta instalación de Advenia (por defecto, 30 días para las conversaciones y 90 días para los resúmenes); los mensajes de voz se borran justo después de transcribirse, y los administradores de la iglesia nunca ven tus conversaciones.</li>
</ul>
<h3>Para qué</h3>
<ul>
<li>organizar turnos, ministerios y la comunicación entre quienes sirven;</li>
<li>avisarte de tus turnos y de sus cambios;</li>
<li>la administración local de la iglesia.</li>
</ul>
<h3>Con qué base</h3>
<p>Tratamos tus datos con tu <strong>consentimiento</strong>, que puedes retirar cuando quieras. Los datos de niños y adolescentes se tratan con el consentimiento de su responsable.</p>
<h3>Con quién los compartimos</h3>
<ul>
<li>quien opera la instalación de Advenia donde se alojan los datos;</li>
<li>el proveedor de correo electrónico que entrega los mensajes del sistema;</li>
<li>cuando la iglesia envía avisos por WhatsApp, el proveedor de WhatsApp que eligió (un servidor EvolutionAPI operado para esta instalación o la plataforma WhatsApp Business de Meta), que recibe el número y el mensaje;</li>
<li>cuando usas el asistente de Advenia, el proveedor de inteligencia artificial elegido para esta instalación, que recibe tus pedidos y lo que el asistente lee para responderlos; los totales de uso y costo se guardan sin tu nombre;</li>
<li>quienes visitan la iglesia: los turnos, con los nombres de quienes sirven, pueden colocarse en su tablero de avisos;</li>
<li>los sistemas que {{churchName}} conecta a Advenia (por webhooks o por la API), bajo su responsabilidad.</li>
</ul>
<p>Nunca vendemos tus datos ni los cedemos para publicidad.</p>
<h3>Por cuánto tiempo</h3>
<p>Guardamos tus datos mientras participes en la iglesia. Después, se guardan {{retentionPeriod}}.</p>
<h3>Tus derechos</h3>
<p>Puedes acceder a tus datos, corregirlos, pedir una copia, retirar tu consentimiento y pedir que se eliminen. Retirar el consentimiento hace que dejes de participar en los turnos de la iglesia en Advenia. Usa el enlace "gestionar consentimiento" que recibiste por correo electrónico o habla con el contacto de protección de datos. También puedes reclamar ante la autoridad de protección de datos de tu país.</p>
<h3>Cambios en este aviso</h3>
<p>Cada cambio en este aviso se publica como una nueva versión, con su fecha y un resumen de lo que cambió. Tu consentimiento sigue valiendo para la versión en la que lo diste.</p>`,
};
