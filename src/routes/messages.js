import { Router } from 'express';
import multer from 'multer';
import { getDb } from '../db.js';
import { getSessionState } from '../sessionManager.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 64 * 1024 * 1024 } });

// GET /api/messages/:sessionId?chatId=&limit=&offset=
router.get('/:sessionId', async (req, res, next) => {
  try {
    const db = getDb();
    const sessionDoc = await db.collection('sessions').findOne({ sessionId: req.params.sessionId });
    if (!sessionDoc) return res.status(404).json({ success: false, error: 'Session not found' });

    const { chatId, limit = '50', offset = '0' } = req.query;
    const query = { sessionId: sessionDoc._id };
    if (chatId) query.chatId = chatId;

    const messages = await db.collection('messages')
      .find(query)
      .sort({ timestamp: -1 })
      .skip(parseInt(offset, 10))
      .limit(parseInt(limit, 10))
      .toArray();

    res.json({ success: true, data: messages });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/send  { to, content: { text }, options? }
router.post('/:sessionId/send', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const { to, content, options } = req.body;
    if (!to || !content?.text) {
      return res.status(422).json({ success: false, error: 'to and content.text required' });
    }

    const jid = toJid(to);
    const msg = { text: content.text };
    if (options?.quotedMessageId) {
      // Build a minimal quoted context — full fetch not required for delivery
      msg.quoted = { key: { id: options.quotedMessageId, remoteJid: jid, fromMe: true }, message: {} };
    }

    const sent = await s.socket.sendMessage(jid, msg);

    res.json({
      success: true,
      data: {
        key: sent.key,
        message: sent.message,
        messageTimestamp: String(sent.messageTimestamp),
        status: 'PENDING',
      },
      message: 'Message sent successfully',
      timestamp: new Date().toISOString(),
    });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/send-media  (multipart)
router.post('/:sessionId/send-media', upload.single('file'), async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });
    if (!req.file) return res.status(422).json({ success: false, error: 'file required' });

    const { to, caption, fileName } = req.body;
    if (!to) return res.status(422).json({ success: false, error: 'to required' });

    const mime = req.file.mimetype;
    let messagePayload;

    if (mime.startsWith('image/')) {
      messagePayload = { image: req.file.buffer, caption: caption || undefined, fileName };
    } else if (mime.startsWith('video/')) {
      messagePayload = { video: req.file.buffer, caption: caption || undefined, fileName };
    } else if (mime.startsWith('audio/')) {
      messagePayload = { audio: req.file.buffer, mimetype: mime, ptt: mime.includes('ogg') };
    } else {
      messagePayload = { document: req.file.buffer, mimetype: mime, fileName: fileName || req.file.originalname };
    }

    const sent = await s.socket.sendMessage(toJid(to), messagePayload);
    res.json({
      success: true,
      data: { key: sent.key, message: sent.message, messageTimestamp: String(sent.messageTimestamp), status: 'PENDING' },
      message: 'Media sent successfully',
      timestamp: new Date().toISOString(),
    });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/send-location
router.post('/:sessionId/send-location', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const { to, latitude, longitude, name, address } = req.body;
    if (!to || latitude == null || longitude == null) {
      return res.status(422).json({ success: false, error: 'to, latitude, longitude required' });
    }

    const sent = await s.socket.sendMessage(toJid(to), {
      location: { degreesLatitude: latitude, degreesLongitude: longitude, name, address },
    });
    res.json({ success: true, data: sent, message: 'Location sent', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/send-reaction
router.post('/:sessionId/send-reaction', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const { to, messageId, emoji } = req.body;
    if (!to || !messageId || !emoji) {
      return res.status(422).json({ success: false, error: 'to, messageId, emoji required' });
    }

    const sent = await s.socket.sendMessage(toJid(to), {
      react: { text: emoji, key: { remoteJid: toJid(to), id: messageId } },
    });
    res.json({ success: true, data: sent, message: 'Reaction sent', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/fetch-history
router.post('/:sessionId/fetch-history', async (req, res, next) => {
  try {
    const db = getDb();
    const sessionDoc = await db.collection('sessions').findOne({ sessionId: req.params.sessionId });
    if (!sessionDoc) return res.status(404).json({ success: false, error: 'Session not found' });

    const { chatId, count = 50, oldestMsgId, oldestMsgFromMe, oldestMsgTimestamp } = req.body;
    if (!chatId) return res.status(422).json({ success: false, error: 'chatId required' });

    const query = { sessionId: sessionDoc._id, chatId };
    if (oldestMsgTimestamp) {
      query.timestamp = { $lt: new Date(oldestMsgTimestamp * 1000) };
    }

    const messages = await db.collection('messages')
      .find(query)
      .sort({ timestamp: -1 })
      .limit(parseInt(count, 10))
      .toArray();

    res.json({ success: true, data: messages, message: 'History fetched', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/delete
router.post('/:sessionId/delete', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const { jid, messageId, fromMe, forEveryone = true, participant } = req.body;
    if (!jid || !messageId) return res.status(422).json({ success: false, error: 'jid and messageId required' });

    await s.socket.sendMessage(toJid(jid), {
      delete: { remoteJid: toJid(jid), fromMe, id: messageId, participant },
    });
    res.json({ success: true, message: 'Message deleted', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/messages/:sessionId/edit
router.post('/:sessionId/edit', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const { jid, messageId, fromMe, newText } = req.body;
    if (!jid || !messageId || !newText) {
      return res.status(422).json({ success: false, error: 'jid, messageId, newText required' });
    }

    const sent = await s.socket.sendMessage(toJid(jid), {
      edit: { remoteJid: toJid(jid), fromMe, id: messageId },
      text: newText,
    });
    res.json({ success: true, data: sent, message: 'Message edited', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

function toJid(raw) {
  if (raw.includes('@')) return raw;
  const digits = raw.replace(/\D/g, '');
  return `${digits}@s.whatsapp.net`;
}

export default router;
