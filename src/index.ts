import { serve } from '@hono/node-server';
import { APP_VERSION, getConfiguredProviders, loadConfig } from './config.js';
import { DiffBeaconDatabase } from './db/database.js';
import { createApp } from './server.js';

const config = loadConfig();
const db = new DiffBeaconDatabase(config.dbPath);
const { app, scheduler } = createApp({ db, config });

scheduler.start();

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  },
  (info) => {
    const providers = getConfiguredProviders(config);
    const activeProviders = Object.entries(providers)
      .filter(([, enabled]) => enabled)
      .map(([name]) => name)
      .join(', ');

    console.log(
      `[DiffBeacon v${APP_VERSION}] Listening on http://${info.address}:${info.port}`
    );
    console.log(
      `[DiffBeacon] SQLite: ${config.dbPath} | Providers: ${activeProviders} | Auth: ${config.adminPassword ? 'enabled' : 'disabled'}`
    );
  }
);

function shutdown(signal: string): void {
  console.log(`[DiffBeacon] Received ${signal}, shutting down cleanly...`);
  scheduler.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => {
    db.close();
    process.exit(0);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
