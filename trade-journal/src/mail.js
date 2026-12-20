import nodemailer from 'nodemailer';

/**
 * Sends the approval link from the owner's Gmail to the owner.
 * If email is not set up, or sending fails, the link goes to the server window instead,
 * which only the person running the server can see.
 */
export function createResetSender({ email, appPassword }) {
  const transport =
    email && appPassword
      ? nodemailer.createTransport({
          service: 'gmail',
          auth: { user: email, pass: appPassword.replace(/\s/g, '') },
          connectionTimeout: 10000,
          greetingTimeout: 10000,
        })
      : null;

  return async (link) => {
    if (transport) {
      try {
        await transport.sendMail({
          from: { name: 'AI Day Wallet', address: email },
          to: email,
          subject: 'Approve PIN change for AI Day Wallet',
          text: `Someone asked to change the AI Day Wallet PIN.\n\nTo approve it and choose a new PIN, open this link within 30 minutes:\n${link}\n\nIf this was not you or your partner, ignore this email. The PIN stays the same.`,
          html: `<p>Someone asked to change the AI Day Wallet PIN.</p>
<p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#2f55f5;color:#fff;border-radius:8px;text-decoration:none">Approve and change PIN</a></p>
<p>The link works once, for 30 minutes.</p>
<p>If this was not you or your partner, ignore this email. The PIN stays the same.</p>`,
        });
        return 'email';
      } catch (err) {
        console.error(`Could not send the reset email: ${err.message}`);
      }
    }
    console.log(`PIN reset link (works once, for 30 minutes):\n${link}`);
    return 'console';
  };
}
