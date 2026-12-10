'use strict';
// Lote 6F-1: envio de e-mail atrás de uma interface. Hoje NÃO envia nada: sem transporte, `enabled` é falso e a opção
// "código por e-mail" não aparece no site. Para ligar, passe um `transport` ({ send({ from, to, subject, text }) }) e
// configure MAIL_FROM no .env. O teste usa um transporte falso que só guarda as mensagens.
function createMailer({ from = process.env.MAIL_FROM, transport = null } = {}) {
  const enabled = !!(from && transport && typeof transport.send === 'function');
  return {
    enabled,
    async send({ to, subject, text }) {
      if (!enabled) return false;
      await transport.send({ from, to, subject, text });
      return true;
    },
  };
}

module.exports = { createMailer };
