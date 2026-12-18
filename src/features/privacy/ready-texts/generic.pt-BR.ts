import type { ReadyTextSource } from "./types";

// The generic ready text in pt-BR, for a Church outside Brazil. Bump `version` on every change.

export const genericPtBr: ReadyTextSource = {
    id: "generic",
    country: null,
    locale: "pt-BR",
    version: 6,
    retentionPeriod: (months) =>
        months === null
            ? "até que a pessoa, ou o seu responsável, peça a remoção"
            : `por ${months} meses depois de a pessoa deixar de participar, e então são apagados`,
    template: `<h2>Aviso de privacidade da {{churchName}}</h2>
<p>A <strong>{{churchName}}</strong> usa o Advenia para organizar as escalas e os ministérios da igreja. Este aviso explica quais dados pessoais guardamos, para quê, com quem eles são compartilhados e quais são os seus direitos.</p>
<h3>Quem responde pelos seus dados</h3>
<p>A {{churchName}} decide o que é registrado e responde por isso. O contato de proteção de dados aparece junto deste aviso; fale com ele para qualquer pedido ou dúvida.</p>
<h3>Quais dados guardamos</h3>
<ul>
<li>nome, e-mail, telefone e foto;</li>
<li>data de nascimento, quando informada;</li>
<li>os ministérios em que você serve, as escalas, os pedidos de troca e repasse (com o motivo, quando informado) e os cargos na igreja;</li>
<li>observações que a administração da igreja registra para organizar o serviço;</li>
<li>os períodos em que você não pode servir, com um motivo se você der um, apagados depois que passam;</li>
<li>para crianças e adolescentes, o nome e o contato do responsável;</li>
<li>quando a igreja envia avisos pelo WhatsApp: as autorizações de WhatsApp dadas (número, quem autorizou e quando) e, por 90 dias, as mensagens enviadas e a situação da entrega;</li>
<li>quando você escolhe usar o assistente do Advenia da igreja: o seu aceite, as suas preferências, as suas conversas com ele e os resumos delas, pelo prazo que a igreja definir dentro dos limites desta instalação do Advenia (por padrão, 30 dias para as conversas e 90 dias para os resumos); as mensagens de voz são apagadas logo depois de transcritas, e os administradores da igreja nunca veem as suas conversas.</li>
</ul>
<h3>Para quê</h3>
<ul>
<li>organizar escalas, ministérios e a comunicação entre quem serve;</li>
<li>avisar você sobre as suas escalas e sobre mudanças nelas;</li>
<li>manter a administração local da igreja.</li>
</ul>
<h3>Com base em quê</h3>
<p>Tratamos os seus dados com o seu <strong>consentimento</strong>, que você pode retirar quando quiser. Os dados de crianças e adolescentes são tratados com o consentimento do responsável.</p>
<h3>Com quem compartilhamos</h3>
<ul>
<li>quem opera a instalação do Advenia em que os dados ficam hospedados;</li>
<li>o provedor de e-mail que entrega as mensagens do sistema;</li>
<li>quando a igreja envia avisos pelo WhatsApp, o provedor de WhatsApp que ela escolheu (um servidor EvolutionAPI operado para esta instalação ou a plataforma WhatsApp Business da Meta), que recebe o número e a mensagem;</li>
<li>quando você usa o assistente do Advenia, o provedor de inteligência artificial escolhido para esta instalação, que recebe os seus pedidos e o que o assistente lê para respondê-los; os totais de uso e custo são guardados sem o seu nome;</li>
<li>quem frequenta a igreja: as escalas, com os nomes de quem serve, podem ser afixadas no mural;</li>
<li>os sistemas que a {{churchName}} conecta ao Advenia (por webhooks ou pela API), sob a responsabilidade dela.</li>
</ul>
<p>Não vendemos nem cedemos os seus dados para publicidade.</p>
<h3>Por quanto tempo</h3>
<p>Guardamos os seus dados enquanto você participar da igreja. Depois, eles ficam guardados {{retentionPeriod}}.</p>
<h3>Os seus direitos</h3>
<p>Você pode acessar os seus dados, corrigi-los, pedir uma cópia, retirar o seu consentimento e pedir a remoção deles. Retirar o consentimento faz você deixar de participar das escalas da igreja no Advenia. Use o link "gerenciar consentimento" que você recebeu por e-mail ou fale com o contato de proteção de dados. Você também pode reclamar à autoridade de proteção de dados do seu país.</p>
<h3>Mudanças neste aviso</h3>
<p>Cada mudança neste aviso é publicada como uma nova versão, com a data e um resumo do que mudou. O seu consentimento continua valendo para a versão em que foi dado.</p>`,
};
