const EMAILJS_URL = 'https://api.emailjs.com/api/v1.0/email/send';

/**
 * Asks EmailJS to send the approval email to the owner, using the portfolio site's notification template.
 * That template has a fixed recipient and shows a name, a message and a link.
 * Uses a web API because free hosts block normal email (SMTP).
 * If email is off, or sending fails, the link goes to the server log instead,
 * which only the person running the server can see.
 */
export function createResetSender({ emailjs, fetch = globalThis.fetch }) {
  async function send(link, token) {
    const res = await fetch(EMAILJS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        service_id: emailjs.serviceId,
        template_id: emailjs.templateId,
        user_id: emailjs.publicKey,
        accessToken: emailjs.privateKey,
        template_params: {
          from_name: 'AI Day Wallet',
          message: `Someone asked to change the AI Day Wallet PIN.\n\nTo approve it and choose a new PIN, open this link within 30 minutes:\n${link}\n\nIf this was not you or your partner, ignore this email. The PIN stays the same.`,
          page_url: link,
          sent_at: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }),
          // Used only once the template is replaced with email-templates/emailjs-notification.html.
          is_pin_reset: true,
          title: 'Approve PIN change for AI Day Wallet',
          sender: 'AI Day Wallet',
          reset_token: token,
        },
      }),
    });
    if (!res.ok) throw new Error(`EmailJS answered ${res.status}. ${(await res.text()).slice(0, 200)}`);
  }

  return async (link, token) => {
    if (emailjs) {
      try {
        await send(link, token);
        return 'email';
      } catch (err) {
        console.error(`Could not send the reset email: ${err.message}`);
      }
    }
    console.log(`PIN reset link (works once, for 30 minutes):\n${link}`);
    return 'console';
  };
}
