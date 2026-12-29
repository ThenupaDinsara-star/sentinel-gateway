import { getSaasDb, type SaasEnv } from './db';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  template: string;
}

export async function sendTransactionalEmail(
  env: SaasEnv | undefined,
  msg: EmailMessage
): Promise<{ sent: boolean; provider: 'resend' | 'sandbox_outbox' }> {
  const apiKey = env?.RESEND_API_KEY?.trim();
  const from = env?.EMAIL_FROM?.trim();
  const nowIso = new Date().toISOString();
  const id = `eml_${crypto.randomUUID()}`;

  if (apiKey && from) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': id,
        },
        body: JSON.stringify({
          from,
          to: [msg.to],
          subject: msg.subject,
          text: msg.text,
        }),
      });
      if (res.ok) {
        return { sent: true, provider: 'resend' };
      }
      const errText = (await res.text().catch(() => '')).slice(0, 200);
      try {
        const db = getSaasDb(env);
        await db
          .prepare(
            'INSERT INTO email_outbox (id, to_email, subject, body_text, template, provider, status, error_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(id, msg.to, msg.subject, msg.text, msg.template, 'resend', 'failed', errText, nowIso)
          .run();
      } catch {
        // non-fatal
      }
      return { sent: false, provider: 'resend' };
    } catch (err) {
      const errText = err instanceof Error ? err.message.slice(0, 200) : 'network_error';
      try {
        const db = getSaasDb(env);
        await db
          .prepare(
            'INSERT INTO email_outbox (id, to_email, subject, body_text, template, provider, status, error_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(id, msg.to, msg.subject, msg.text, msg.template, 'resend', 'failed', errText, nowIso)
          .run();
      } catch {
        // non-fatal
      }
      return { sent: false, provider: 'resend' };
    }
  }

  try {
    const db = getSaasDb(env);
    await db
      .prepare(
        'INSERT INTO email_outbox (id, to_email, subject, body_text, template, provider, status, error_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(id, msg.to, msg.subject, msg.text, msg.template, 'sandbox', 'sandbox_queued', null, nowIso)
      .run();
  } catch {
    // non-fatal in sandbox
  }
  return { sent: false, provider: 'sandbox_outbox' };
}
