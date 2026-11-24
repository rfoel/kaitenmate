// Email com o código de login, em inglês ou português.
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { Mailer } from './app';

const TEXT = {
  en: {
    subject: (code: string) => `${code} is your Kaitenmate code`,
    intro: 'Here is your code to sign in to Kaitenmate:',
    expires: 'It expires in 10 minutes. If you didn’t ask for it, you can ignore this email.',
  },
  pt: {
    subject: (code: string) => `${code} é o seu código do Kaitenmate`,
    intro: 'Aqui está o seu código para entrar no Kaitenmate:',
    expires: 'Ele vale por 10 minutos. Se você não pediu, pode ignorar este email.',
  },
};

export function loginEmail(code: string, lang: string) {
  const t = TEXT[lang === 'pt' ? 'pt' : 'en'];
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#3b3330">
  <div style="font-size:24px;font-weight:700">kaiten<span style="color:#d2553a">mate</span></div>
  <p style="font-size:16px;line-height:1.5">${t.intro}</p>
  <div style="font-size:36px;font-weight:800;letter-spacing:8px;padding:16px 0;color:#3b3330">${code}</div>
  <p style="font-size:14px;line-height:1.5;color:#8f8073">${t.expires}</p>
</div>`;
  const text = `${t.intro}\n\n${code}\n\n${t.expires}\n`;
  return { subject: t.subject(code), html, text };
}

/** Amazon SES (produção). from: "Kaitenmate <noreply@dominio>". */
export function sesMailer(from: string): Mailer {
  const ses = new SESv2Client({});
  return {
    async sendLoginCode(email, code, lang) {
      const m = loginEmail(code, lang);
      await ses.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [email] },
          Content: {
            Simple: {
              Subject: { Data: m.subject, Charset: 'UTF-8' },
              Body: { Html: { Data: m.html, Charset: 'UTF-8' }, Text: { Data: m.text, Charset: 'UTF-8' } },
            },
          },
        }),
      );
    },
  };
}

/** Servidor local: não manda email, só mostra o código no terminal. */
export const consoleMailer: Mailer = {
  async sendLoginCode(email, code) {
    console.log(`código de login para ${email}: ${code}`);
  },
};
