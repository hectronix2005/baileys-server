import { Router } from 'express';
import { getDb } from '../db.js';
import { getSessionState } from '../sessionManager.js';

const router = Router();

// GET /api/contacts/:sessionId
router.get('/:sessionId', async (req, res, next) => {
  try {
    const db = getDb();
    const sessionDoc = await db.collection('sessions').findOne({ sessionId: req.params.sessionId });
    if (!sessionDoc) return res.status(404).json({ success: false, error: 'Session not found' });

    const contacts = await db.collection('contacts')
      .find({ sessionId: sessionDoc._id })
      .toArray();

    res.json({ success: true, data: contacts });
  } catch (err) { next(err); }
});

// POST /api/contacts/:sessionId/check  { phones: [...] }
router.post('/:sessionId/check', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.sessionId);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const { phones = [] } = req.body;
    const results = await s.socket.onWhatsApp(...phones.map((p) => p.replace(/\D/g, '')));
    res.json({ success: true, data: results || [] });
  } catch (err) { next(err); }
});

export default router;
