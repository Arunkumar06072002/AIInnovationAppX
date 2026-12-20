import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { createResetSender } from './mail.js';
import { openFileStore, openMongoStore } from './store.js';

const root = path.join(import.meta.dirname, '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { DEFAULT_PIN, EMAILJS_PRIVATE_KEY, HOST = '127.0.0.1', MONGODB_URI, RENDER } = process.env;
// Same EmailJS account as the portfolio site. The IDs are public by design; only the private key is secret.
const EMAILJS = {
  serviceId: 'service_lzr7wyb',
  templateId: 'template_portfolio_notify',
  publicKey: 'dbX8YL23XImoJpbdb',
  privateKey: EMAILJS_PRIVATE_KEY?.trim(),
};
const port = Number(process.env.PORT) || 4500;

function stop(message) {
  console.error(message);
  process.exit(1);
}

if (RENDER && !MONGODB_URI) {
  stop('Set MONGODB_URI. Render wipes its free disk on restart, so your trades would be lost.');
}

const onlyThisComputer = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const wifiUrls = Object.values(os.networkInterfaces())
  .flat()
  .filter((net) => net.family === 'IPv4' && !net.internal)
  .map((net) => `http://${net.address}:${port}`);
const localUrl = `http://localhost:${port}`;
const publicUrl = (
  process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || (!onlyThisComputer && wifiUrls[0]) || localUrl
).replace(/\/+$/, '');

const store = MONGODB_URI ? await openMongoStore(MONGODB_URI) : await openFileStore(path.join(root, 'data'));
const auth = await createAuth(store, {
  defaultPin: DEFAULT_PIN,
  publicUrl,
  // The email template links to the live site, so a local copy prints its links instead.
  sendResetLink: createResetSender({ emailjs: RENDER && EMAILJS.privateKey ? EMAILJS : null }),
}).catch((err) => stop(err.message));

const server = createApp(store, auth, { behindProxy: Boolean(RENDER) }).listen(port, HOST, (err) => {
  if (err) stop(`Could not start on port ${port}: ${err.message}`);
  console.log(`AI Day Wallet: ${localUrl}`);
  if (!onlyThisComputer && !RENDER) for (const url of wifiUrls) console.log(`Same Wi-Fi:    ${url}`);
  if (!RENDER || !EMAILJS.privateKey) {
    console.log('PIN reset links are printed here. Emailing them needs the hosted site and EMAILJS_PRIVATE_KEY.');
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await store.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
