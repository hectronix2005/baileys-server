import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import path from 'path';
import fs from 'fs';
import { ObjectId } from 'mongodb';
import pino from 'pino';
import { getDb } from './db.js';
import { useMongoDBAuthState } from './mongoAuthState.js';

const silentPino = pino({ level: 'silent' });

const SESSIONS_DIR = process.env.SESSIONS_DIR || null;
const USE_MONGO_AUTH = process.env.USE_MONGO_AUTH !== 'false'; // default: true

// In-memory state per sessionId
const activeSockets = new Map();

function ensureSessionsDir() {
  if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  return SESSIONS_DIR;
}

// ─── Webhook delivery ────────────────────────────────────────────────────────

async function deliverWebhooks(sessionId, event, data) {
  const db = getDb();
  const hooks = await db.collection('webhooks').find({
    $or: [{ events: event }, { events: '*' }],
  }).toArray();

  for (const hook of hooks) {
    fetch(hook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(hook.secret ? { 'X-Webhook-Secret': hook.secret } : {}),
      },
      body: JSON.stringify({ event, sessionId, data, timestamp: new Date().toISOString() }),
      signal: AbortSignal.timeout(10000),
    }).catch((e) => console.error(`[Webhook] Delivery failed to ${hook.url}: ${e.message}`));
  }
}

// ─── MongoDB helpers ─────────────────────────────────────────────────────────

async function touchSession(doc, fields) {
  const db = getDb();
  const now = new Date();
  await db.collection('sessions').updateOne({ _id: doc._id }, { $set: { ...fields, updatedAt: now } });
  Object.assign(doc, fields, { updatedAt: now });
}

export async function findOrCreateSessionDoc(sessionId, userId) {
  const db = getDb();
  let doc = await db.collection('sessions').findOne({ sessionId });
  if (!doc) {
    const now = new Date();
    const ins = await db.collection('sessions').insertOne({
      sessionId,
      status: 'INACTIVE',
      phoneNumber: null,
      name: null,
      qrCode: null,
      pairingCode: null,
      lastSeen: null,
      isActive: false,
      authData: null,
      metadata: {},
      userId: userId ? new ObjectId(userId) : null,
      createdAt: now,
      updatedAt: now,
    });
    doc = await db.collection('sessions').findOne({ _id: ins.insertedId });
  }
  return doc;
}

// ─── Connect a session ───────────────────────────────────────────────────────

export async function connectSession(sessionId, userId) {
  if (activeSockets.has(sessionId)) return activeSockets.get(sessionId);

  const sessionDoc = await findOrCreateSessionDoc(sessionId, userId);
  const state = { status: 'connecting', qrCode: null, socket: null, sessionDoc };
  activeSockets.set(sessionId, state);

  let authState, saveCreds;
  if (USE_MONGO_AUTH) {
    ({ state: authState, saveCreds } = await useMongoDBAuthState(sessionId, getDb()));
  } else {
    const authDir = path.join(ensureSessionsDir(), sessionId);
    ({ state: authState, saveCreds } = await useMultiFileAuthState(authDir));
  }
  const { version } = await fetchLatestBaileysVersion();

  const socket = makeWASocket({
    version,
    auth: authState,
    printQRInTerminal: false,
    browser: ['Prestandonos', 'Chrome', '10.0.0'],
    generateHighQualityLinkPreview: false,
    syncFullHistory: false,
    logger: silentPino,
  });

  state.socket = socket;
  socket.ev.on('creds.update', saveCreds);

  // ── Connection lifecycle ──────────────────────────────────────────────────
  socket.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      try {
        const dataUrl = await QRCode.toDataURL(qr, { margin: 1, scale: 8 });
        state.qrCode = dataUrl;
        state.status = 'qr';
        await touchSession(sessionDoc, { status: 'QR', qrCode: dataUrl });
      } catch (e) {
        console.error('[Session] QR error:', e.message);
      }
    }

    if (connection === 'open') {
      const phone = socket.user?.id?.split(':')[0] || null;
      const name = socket.user?.name || null;
      state.status = 'connected';
      state.qrCode = null;
      await touchSession(sessionDoc, {
        status: 'CONNECTED',
        qrCode: null,
        phoneNumber: phone,
        name,
        isActive: true,
        lastSeen: new Date(),
      });
      console.log(`[Session] ${sessionId} connected as ${phone}`);
      await deliverWebhooks(sessionId, 'session.connected', { sessionId, phone });
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      state.status = shouldReconnect ? 'connecting' : 'disconnected';
      activeSockets.delete(sessionId);

      await touchSession(sessionDoc, {
        status: shouldReconnect ? 'CONNECTING' : 'DISCONNECTED',
        isActive: false,
      });

      if (shouldReconnect) {
        console.log(`[Session] ${sessionId} closed (code=${code}), reconnecting in 5 s…`);
        setTimeout(() => connectSession(sessionId, userId?.toString()).catch(console.error), 5000);
      } else {
        console.log(`[Session] ${sessionId} logged out`);
        await deliverWebhooks(sessionId, 'session.disconnected', { sessionId });
      }
    }
  });

  // ── Message sync ──────────────────────────────────────────────────────────
  socket.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      await upsertMessage(sessionDoc, msg);
      await deliverWebhooks(sessionId, 'message.received', formatMessageEvent(sessionId, msg));
    }
  });

  socket.ev.on('messages.update', async (updates) => {
    for (const upd of updates) {
      await patchMessageStatus(sessionDoc, upd);
      await deliverWebhooks(sessionId, 'message.updated', {
        sessionId,
        messageId: upd.key?.id,
        jid: upd.key?.remoteJid,
        status: statusLabel(upd.update?.status),
      });
    }
  });

  socket.ev.on('contacts.upsert', async (contacts) => {
    for (const c of contacts) await upsertContact(sessionDoc, c);
  });

  socket.ev.on('chats.upsert', async (chats) => {
    for (const c of chats) await upsertChat(sessionDoc, c);
  });

  socket.ev.on('chats.update', async (updates) => {
    for (const u of updates) {
      await patchChat(sessionDoc, u);
      await deliverWebhooks(sessionId, 'chat.updated', { sessionId, jid: u.id, update: u });
    }
  });

  return state;
}

// ─── Mongo write helpers ─────────────────────────────────────────────────────

async function upsertMessage(sessionDoc, msg) {
  try {
    const db = getDb();
    const chatId = msg.key.remoteJid;
    const content = msg.message || {};
    const text = content.conversation
      || content.extendedTextMessage?.text
      || content.imageMessage?.caption
      || content.videoMessage?.caption
      || null;
    const msgType = Object.keys(content)[0] || 'unknown';

    await db.collection('messages').updateOne(
      { messageId: msg.key.id, sessionId: sessionDoc._id },
      {
        $set: {
          messageId: msg.key.id,
          chatId,
          fromMe: !!msg.key.fromMe,
          fromJid: msg.key.fromMe ? (sessionDoc.phoneNumber ? `${sessionDoc.phoneNumber}@s.whatsapp.net` : chatId) : chatId,
          toJid: msg.key.fromMe ? chatId : null,
          messageType: normaliseType(msgType),
          content: text ? { text } : content,
          status: statusLabel(msg.status),
          timestamp: new Date((Number(msg.messageTimestamp) || 0) * 1000),
          quotedMessage: content.extendedTextMessage?.contextInfo?.quotedMessage
            ? JSON.stringify(content.extendedTextMessage.contextInfo.quotedMessage)
            : null,
          sessionId: sessionDoc._id,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  } catch (e) {
    console.error('[Msg sync]', e.message);
  }
}

async function patchMessageStatus(sessionDoc, upd) {
  try {
    if (!upd.key?.id) return;
    const db = getDb();
    await db.collection('messages').updateOne(
      { messageId: upd.key.id, sessionId: sessionDoc._id },
      { $set: { status: statusLabel(upd.update?.status), updatedAt: new Date() } }
    );
  } catch (e) {
    console.error('[Msg status]', e.message);
  }
}

async function upsertChat(sessionDoc, chat) {
  try {
    const db = getDb();
    const lastMsg = chat.messages?.[0] || null;
    await db.collection('chats').updateOne(
      { jid: chat.id, sessionId: sessionDoc._id },
      {
        $set: {
          jid: chat.id,
          name: chat.name || chat.id,
          isGroup: chat.id.endsWith('@g.us'),
          isArchived: !!chat.archived,
          isPinned: !!chat.pinned,
          isMuted: !!chat.mute,
          unreadCount: chat.unreadCount || 0,
          lastMessage: lastMsg ? extractLastMsg(lastMsg) : null,
          lastMessageAt: lastMsg ? new Date((Number(lastMsg.messageTimestamp) || 0) * 1000) : null,
          sessionId: sessionDoc._id,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  } catch (e) {
    console.error('[Chat sync]', e.message);
  }
}

async function upsertContact(sessionDoc, contact) {
  try {
    const db = getDb();
    await db.collection('contacts').updateOne(
      { jid: contact.id, sessionId: sessionDoc._id },
      {
        $set: {
          jid: contact.id,
          name: contact.name || contact.notify || null,
          pushName: contact.notify || null,
          lids: contact.lid ? [contact.lid] : [],
          sessionId: sessionDoc._id,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  } catch (e) {
    console.error('[Contact sync]', e.message);
  }
}

async function patchChat(sessionDoc, upd) {
  try {
    const db = getDb();
    const fields = { updatedAt: new Date() };
    if (upd.unreadCount !== undefined) fields.unreadCount = upd.unreadCount;
    if (upd.archived !== undefined) fields.isArchived = !!upd.archived;
    if (upd.mute !== undefined) fields.isMuted = !!upd.mute;
    if (upd.pinned !== undefined) fields.isPinned = !!upd.pinned;
    await db.collection('chats').updateOne(
      { jid: upd.id, sessionId: sessionDoc._id },
      { $set: fields }
    );
  } catch (e) {
    console.error('[Chat patch]', e.message);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function normaliseType(raw) {
  const t = raw.replace(/Message$/, '').replace(/extendedText/i, 'text');
  return t.toUpperCase();
}

function statusLabel(code) {
  const map = { 0: 'PENDING', 1: 'SERVER_ACK', 2: 'DELIVERED', 3: 'READ', 4: 'PLAYED' };
  return map[code] ?? 'DELIVERED';
}

function extractLastMsg(msg) {
  const c = msg.message || {};
  return {
    text: c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || '',
    fromMe: !!msg.key?.fromMe,
  };
}

function formatMessageEvent(sessionId, msg) {
  const c = msg.message || {};
  return {
    sessionId,
    jid: msg.key.remoteJid,
    pushName: msg.pushName || null,
    fromMe: !!msg.key.fromMe,
    lastMessage: c.conversation || c.extendedTextMessage?.text || '[media]',
    timestamp: Number(msg.messageTimestamp) || 0,
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function getSessionState(sessionId) {
  return activeSockets.get(sessionId);
}

export async function deleteSession(sessionId) {
  const s = activeSockets.get(sessionId);
  if (s?.socket) {
    try { await s.socket.logout(); } catch {}
  }
  activeSockets.delete(sessionId);

  if (USE_MONGO_AUTH) {
    await db.collection('auth_states').deleteMany({ sessionId });
  } else if (SESSIONS_DIR) {
    const authDir = path.join(SESSIONS_DIR, sessionId);
    if (fs.existsSync(authDir)) fs.rmSync(authDir, { recursive: true, force: true });
  }

  const db = getDb();
  const doc = await db.collection('sessions').findOne({ sessionId });
  if (doc) {
    await db.collection('sessions').deleteOne({ _id: doc._id });
    await db.collection('messages').deleteMany({ sessionId: doc._id });
    await db.collection('chats').deleteMany({ sessionId: doc._id });
  }
}

export async function restoreActiveSessions() {
  const db = getDb();
  const sessions = await db.collection('sessions').find({ isActive: true }).toArray();
  console.log(`[Boot] Restoring ${sessions.length} active session(s)…`);
  for (const s of sessions) {
    connectSession(s.sessionId, s.userId?.toString()).catch((e) =>
      console.error(`[Boot] Failed to restore ${s.sessionId}: ${e.message}`)
    );
  }
}
