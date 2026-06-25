import 'dotenv/config';
import express from 'express';
import { connect } from './db.js';
import { restoreActiveSessions } from './sessionManager.js';
import { apiKeyAuth } from './middleware/apiKeyAuth.js';
import authRoutes from './routes/auth.js';
import sessionRoutes from './routes/sessions.js';
import messageRoutes from './routes/messages.js';
import chatRoutes from './routes/chats.js';
import contactRoutes from './routes/contacts.js';
import webhookRoutes from './routes/webhooks.js';

const app = express();
const PORT = process.env.PORT || 3001;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/baileys_api';

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Health / root — server_up? in Rails pings GET / expecting Net::HTTPSuccess
app.get('/', (_req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.get('/health', (_req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// Auth routes (no X-API-Key required)
app.use('/api/auth', authRoutes);

// All other routes require X-API-Key
app.use('/api/sessions', apiKeyAuth, sessionRoutes);
app.use('/api/messages', apiKeyAuth, messageRoutes);
app.use('/api/chats', apiKeyAuth, chatRoutes);
app.use('/api/contacts', apiKeyAuth, contactRoutes);
app.use('/api/webhooks', apiKeyAuth, webhookRoutes);

// Global error handler
app.use((err, _req, res, _next) => {
  console.error('[Error]', err.message);
  res.status(500).json({ success: false, error: err.message, timestamp: new Date().toISOString() });
});

async function start() {
  await connect(MONGODB_URI);
  app.listen(PORT, () => console.log(`[Baileys API] Listening on port ${PORT}`));
  // Restore sessions that were active before restart
  await restoreActiveSessions();
}

start().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
