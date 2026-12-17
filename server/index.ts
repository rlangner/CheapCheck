import 'dotenv/config';
import { createApp } from './app.js';
import { AppDatabase } from './db.js';
import { closeAllBrowsers } from './extractors/browser.js';

const PORT = Number.parseInt(process.env.PORT || '3001', 10);
const DB_PATH = process.env.DB_PATH || './data/cheap.db';

const db = new AppDatabase(DB_PATH);
const app = createApp(db);

const server = app.listen(PORT, () => {
  console.log(`[cheap] Server running at http://localhost:${PORT}`);
  console.log(`[cheap] SQLite DB at ${DB_PATH}`);
});

async function shutdown() {
  console.log('\n[cheap] Shutting down...');
  await closeAllBrowsers();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
