import { Injectable } from '@nestjs/common';
import {
  html,
  type Mailable,
  type MailContent,
  type MailRenderContext,
} from '@nestjs/mail';

export interface AccountExistsData {
  /** The web client, where the user signs in or resets the password. */
  webUrl: string;
}

const TEXT = {
  en: {
    subject: 'You already have a Hooked account',
    intro:
      'Someone tried to create a Hooked account with this email address, but you already have one.',
    action: 'Sign in to Hooked',
    forgot: 'Forgot your password? Use "Forgot password" on the sign-in page.',
    ignore:
      "If it wasn't you, you can ignore this email: nothing changed on your account.",
  },
  fr: {
    subject: 'Vous avez déjà un compte Hooked',
    intro:
      'Quelqu’un a essayé de créer un compte Hooked avec cette adresse e-mail, mais vous en avez déjà un.',
    action: 'Se connecter à Hooked',
    forgot:
      'Mot de passe oublié ? Utilisez « Mot de passe oublié » sur la page de connexion.',
    ignore:
      'Si ce n’était pas vous, ignorez cet e-mail : rien n’a changé sur votre compte.',
  },
};

/**
 * Sent instead of a verification email when someone registers with an address that already
 * has an account, so `/auth/register` never tells who has an account.
 */
@Injectable()
export class AccountExistsMail implements Mailable<AccountExistsData> {
  render(
    { webUrl }: AccountExistsData,
    { locale }: MailRenderContext,
  ): MailContent {
    const t = locale === 'fr' ? TEXT.fr : TEXT.en;
    return {
      subject: t.subject,
      html: html`<p>${t.intro}</p>
        <p><a href="${webUrl}">${t.action}</a></p>
        <p>${t.forgot}</p>
        <p>${t.ignore}</p>`,
      text: `${t.intro}\n\n${t.action}: ${webUrl}\n\n${t.forgot}\n\n${t.ignore}\n`,
    };
  }
}
