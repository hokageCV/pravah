import { BrevoClient } from '@getbrevo/brevo';

import type { EnvType } from '@/env';

let client: BrevoClient | null = null;

function getClient(apiKey: string): BrevoClient {
  if (!client) {
    client = new BrevoClient({ apiKey });
  }
  return client;
}

export interface SendEmailParams {
  to: string | string[];
  subject: string;
  html: string;
}

export async function sendEmail(
  env: EnvType,
  { to, subject, html }: SendEmailParams,
): Promise<void> {
  const recipients = Array.isArray(to) ? to : [to];

  await getClient(env.BREVO_API_KEY).transactionalEmails.sendTransacEmail({
    sender: {
      email: env.BREVO_FROM_EMAIL,
      name: 'Pravah',
    },
    to: recipients.map((email) => ({ email })),
    subject,
    htmlContent: html,
  });
}

export async function sendPasswordResetEmail(
  env: EnvType,
  frontendUrl: string,
  email: string,
  resetToken: string,
): Promise<void> {
  const resetLink = `${frontendUrl}/auth/reset-password?token=${resetToken}`;

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
      <h2>Reset Your Password</h2>
      <p>You requested a password reset for your Pravah account.</p>
      <p>
        <a href="${resetLink}" style="display: inline-block; background-color: #4f46e5; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 16px 0;">
          Reset Password
        </a>
      </p>
      <p>This link will expire in 1 hour.</p>
      <p>If you didn't request this, please ignore this email.</p>
      <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
      <p style="color: #666; font-size: 12px;">
        Pravah - Your Habit Tracker
      </p>
    </div>
  `;

  await sendEmail(env, {
    to: email,
    subject: 'Reset Your Pravah Password',
    html,
  });
}
