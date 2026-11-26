// Emails prontos para mandar: assunto, HTML e texto puro (para clientes sem HTML).
import { createElement } from 'react';
import { render } from '@react-email/render';
import LoginCode, { Lang, loginCodeSubject } from '../emails/login-code';

export type { Lang };

export async function loginCodeEmail(code: string, lang: string) {
  const props = { code, lang: (lang === 'pt' || lang === 'ja' ? lang : 'en') as Lang };
  const el = createElement(LoginCode, props);
  return {
    subject: loginCodeSubject(props),
    html: await render(el),
    text: await render(el, { plainText: true }),
  };
}
