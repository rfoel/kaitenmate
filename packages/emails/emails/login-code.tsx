/** @jsxRuntime automatic @jsxImportSource react */
// Email com o código de login. Visual do jogo: papel creme, logo, Fredoka nos títulos e Nunito no texto
// (clientes que não carregam fonte web caem na fonte do sistema).
import { Body, Container, Font, Head, Heading, Html, Img, Preview, Section, Text } from '@react-email/components';

export type Lang = 'en' | 'pt' | 'ja';

export interface LoginCodeProps {
  code: string;
  lang: Lang;
}

const SITE = 'https://kaitenmate.com';

const COPY = {
  en: {
    subject: (code: string) => `${code} is your Kaitenmate code`,
    preview: (code: string) => `Your sign-in code is ${code}`,
    title: 'Your sign-in code',
    intro: 'Type this code in the game to sign in. No password needed.',
    expires: 'It expires in 10 minutes and works only once.',
    ignore: 'If you didn’t try to sign in, you can ignore this email — nobody gets in without the code.',
    footer: 'Kaitenmate · chess on a sushi conveyor belt',
  },
  pt: {
    subject: (code: string) => `${code} é o seu código do Kaitenmate`,
    preview: (code: string) => `Seu código para entrar é ${code}`,
    title: 'Seu código para entrar',
    intro: 'Digite este código no jogo para entrar. Sem senha.',
    expires: 'Ele vale por 10 minutos e só funciona uma vez.',
    ignore: 'Se não foi você que tentou entrar, pode ignorar este email — ninguém entra sem o código.',
    footer: 'Kaitenmate · xadrez no sushi de esteira',
  },
  ja: {
    subject: (code: string) => `Kaitenmate のログインコード：${code}`,
    preview: (code: string) => `ログインコードは ${code} です`,
    title: 'ログインコード',
    intro: 'ゲームでこのコードを入力するとログインできます。パスワードは不要です。',
    expires: '有効期限は10分で、1回だけ使えます。',
    ignore: 'ログインしようとした覚えがない場合は、このメールを無視してください。コードがなければ誰もログインできません。',
    footer: 'Kaitenmate · 回転寿司レーンで指すチェス',
  },
} satisfies Record<Lang, Record<string, unknown>>;

export const loginCodeSubject = ({ code, lang }: LoginCodeProps) => COPY[lang].subject(code);

const INK = '#3b3330';
const MUTED = '#8f8073';
const CORAL = '#d2553a';
const PAPER = '#fbf7ee';
const SAND = '#f3dfc2';
const LINE = '#e7dcc9';
const DISPLAY = "'Fredoka', 'Nunito', 'Helvetica Neue', Arial, sans-serif";
const BODY = "'Nunito', 'Helvetica Neue', Arial, sans-serif";

export default function LoginCode({ code, lang }: LoginCodeProps) {
  const t = COPY[lang];
  return (
    <Html lang={lang === 'pt' ? 'pt-BR' : lang}>
      <Head>
        <Font
          fontFamily="Fredoka"
          fallbackFontFamily="Arial"
          webFont={{ url: 'https://fonts.gstatic.com/s/fredoka/v17/X7nP4b87HvSqjb_WIi2yDCRwoQ_k7367_B-i2yQag0-mac3OLyX8EemKttxNbikt.woff2', format: 'woff2' }}
          fontWeight={600}
          fontStyle="normal"
        />
        <Font
          fontFamily="Nunito"
          fallbackFontFamily="Arial"
          webFont={{ url: 'https://fonts.gstatic.com/s/nunito/v32/XRXI3I6Li01BKofiOc5wtlZ2di8HDIkhdTQ3j6zbXWjgeg.woff2', format: 'woff2' }}
          fontWeight={500}
          fontStyle="normal"
        />
      </Head>
      <Preview>{t.preview(code)}</Preview>
      <Body style={{ backgroundColor: SAND, margin: 0, padding: '32px 12px', fontFamily: BODY, color: INK }}>
        <Container
          style={{
            maxWidth: 440,
            backgroundColor: PAPER,
            border: `2px solid ${LINE}`,
            borderRadius: 24,
            padding: '32px 32px 28px',
          }}
        >
          <Section>
            <Img src={`${SITE}/icon-192.png`} width="48" height="48" alt="" style={{ display: 'inline-block', verticalAlign: 'middle', borderRadius: 12 }} />
            <span style={{ fontFamily: DISPLAY, fontSize: 26, fontWeight: 600, verticalAlign: 'middle', marginLeft: 10 }}>
              kaiten<span style={{ color: CORAL }}>mate</span>
            </span>
          </Section>

          <Heading as="h1" style={{ fontFamily: DISPLAY, fontSize: 24, fontWeight: 600, margin: '28px 0 8px' }}>
            {t.title}
          </Heading>
          <Text style={{ fontSize: 16, lineHeight: '24px', margin: '0 0 20px', color: '#5f534b' }}>{t.intro}</Text>

          <Section
            style={{
              backgroundColor: '#ffffff',
              border: `2px solid ${LINE}`,
              borderRadius: 16,
              padding: '18px 0',
              textAlign: 'center',
            }}
          >
            <Text
              style={{
                fontFamily: DISPLAY,
                fontSize: 40,
                fontWeight: 600,
                letterSpacing: 10,
                margin: 0,
                color: INK,
                lineHeight: '48px',
              }}
            >
              {code}
            </Text>
          </Section>

          <Text style={{ fontSize: 15, lineHeight: '22px', margin: '20px 0 6px', color: '#5f534b' }}>{t.expires}</Text>
          <Text style={{ fontSize: 13, lineHeight: '20px', margin: 0, color: MUTED }}>{t.ignore}</Text>
        </Container>
        <Text style={{ textAlign: 'center', fontSize: 12, color: MUTED, margin: '16px 0 0' }}>{t.footer}</Text>
      </Body>
    </Html>
  );
}

// dados de exemplo para o preview (pnpm emails)
LoginCode.PreviewProps = { code: '481516', lang: 'en' } satisfies LoginCodeProps;
