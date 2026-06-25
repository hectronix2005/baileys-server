import { Router } from 'express';
import { getDb } from '../db.js';
import { getSessionState } from '../sessionManager.js';

const router = Router();

// GET /api/chats/:sessionId
router.get('/:sessionId', async (req, res, next) => {
  try {
    const db = getDb();
    const sessionDoc = await db.collection('sessions').findOne({ sessionId: req.params.sessionId });
    if (!sessionDoc) return res.status(404).json({ success: false, error: 'Session not found' });

    const chats = await db.collection('chats')
      .find({ sessionId: sessionDoc._id })
      .sort({ lastMessageAt: -1 })
      .toArray();

    res.json({ success: true, data: chats });
  } catch (err) { next(err); }
});

// POST /api/chats/:sessionId/:chatId/mark-read
router.post('/:sessionId/:chatId/mark-read', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const jid = decodeURIComponent(req.params.chatId);
    await s.socket.readMessages([{ remoteJid: jid, id: 'ABCDEF' }]);

    const db = getDb();
    const sessionDoc = await db.collection('sessions').findOne({ sessionId: req.params.sessionId });
    if (sessionDoc) {
      await db.collection('chats').updateOne(
        { jid, sessionId: sessionDoc._id },
        { $set: { unreadCount: 0, updatedAt: new Date() } }
      );
    }

    res.json({ success: true, message: 'Marked as read', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

export default router;
