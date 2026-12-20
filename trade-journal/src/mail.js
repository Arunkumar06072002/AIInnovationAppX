const RESEND_URL = 'https://api.resend.com/emails';
// Resend's shared sender needs no domain, but only delivers to the Resend account's own address.
const FROM = 'AI Day Wallet <onboarding@resend.dev>';

/**
 * Emails the approval link to the owner. Uses a web API because free hosts block normal email (SMTP).
 * If email is not set up, or sending fails, the link goes to the server log instead,
 * which only the person running the server can see.
 */
export function createResetSender({ email, apiKey, fetch = globalThis.fetch }) {
  const key = apiKey?.trim();

  async function send(link) {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        from: FROM,
        to: [email.trim()],
        subject: 'Approve PIN change for AI Day Wallet',
        text: `Someone asked to change the AI Day Wallet PIN.\n\nTo approve it and choose a new PIN, open this link within 30 minutes:\n${link}\n\nIf this was not you or your partner, ignore this email. The PIN stays the same.`,
        html: `<p>Someone asked to change the AI Day Wallet PIN.</p>
<p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#2f55f5;color:#fff;border-radius:8px;text-decoration:none">Approve and change PIN</a></p>
<p>The link works once, for 30 minutes.</p>
<p>If this was not you or your partner, ignore this email. The PIN stays the same.</p>`,
      }),
    });
    if (!res.ok) {
      const { message = '' } = await res.json().catch(() => ({}));
      throw new Error(`Resend answered ${res.status}. ${message}`);
    }
  }

  return async (link) => {
    if (email && key) {
      try {
        await send(link);
        return 'email';
      } catch (err) {
        console.error(`Could not send the reset email: ${err.message}`);
      }
    }
    console.log(`PIN reset link (works once, for 30 minutes):\n${link}`);
    return 'console';
  };
}
