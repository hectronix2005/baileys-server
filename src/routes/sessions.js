import { Router } from 'express';
import { getDb } from '../db.js';
import {
  connectSession,
  getSessionState,
  deleteSession,
  findOrCreateSessionDoc,
} from '../sessionManager.js';

const router = Router();

// GET /api/sessions
router.get('/', async (req, res, next) => {
  try {
    const sessions = await getDb().collection('sessions').find({}).toArray();
    res.json({ success: true, data: sessions.map(formatSession) });
  } catch (err) { next(err); }
});

// POST /api/sessions  { sessionId }
router.post('/', async (req, res, next) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(422).json({ success: false, error: 'sessionId required' });

    const doc = await findOrCreateSessionDoc(sessionId, req.user._id.toString());
    // Start connection in background — don't await so the client gets 201 immediately
    connectSession(sessionId, req.user._id.toString()).catch(console.error);

    res.status(201).json({
      success: true,
      data: formatSession(doc),
      message: 'Session created',
      timestamp: new Date().toISOString(),
    });
  } catch (err) { next(err); }
});

// GET /api/sessions/:id
router.get('/:id', async (req, res, next) => {
  try {
    const doc = await getDb().collection('sessions').findOne({ sessionId: req.params.id });
    if (!doc) return res.status(404).json({ success: false, error: 'Session not found' });
    res.json({ success: true, data: formatSession(doc) });
  } catch (err) { next(err); }
});

// DELETE /api/sessions/:id
router.delete('/:id', async (req, res, next) => {
  try {
    await deleteSession(req.params.id);
    res.json({ success: true, message: 'Session deleted', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// GET /api/sessions/:id/status
router.get('/:id/status', async (req, res, next) => {
  try {
    const inMem = getSessionState(req.params.id);
    if (inMem) {
      return res.json({ success: true, status: inMem.status, timestamp: new Date().toISOString() });
    }
    // Fallback: read from DB
    const doc = await getDb().collection('sessions').findOne({ sessionId: req.params.id });
    if (!doc) return res.status(404).json({ success: false, error: 'Session not found' });
    res.json({ success: true, status: dbStatusToApi(doc.status), timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// GET /api/sessions/:id/qr
router.get('/:id/qr', async (req, res, next) => {
  try {
    const inMem = getSessionState(req.params.id);
    const qrCode = inMem?.qrCode;
    if (!qrCode) {
      // Try DB
      const doc = await getDb().collection('sessions').findOne({ sessionId: req.params.id });
      const dbQr = doc?.qrCode;
      if (!dbQr) return res.status(404).json({ success: false, error: 'QR not available' });
      return res.json({ success: true, qr: dbQr, qrCode: dbQr, timestamp: new Date().toISOString() });
    }
    // Return as 'qr' (key expected by WhatsappTrackController) AND 'qrCode' for compatibility
    res.json({ success: true, qr: qrCode, qrCode, timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/sessions/:id/pairing-code  { phoneNumber }
router.post('/:id/pairing-code', async (req, res, next) => {
  try {
    const { phoneNumber } = req.body;
    if (!phoneNumber) return res.status(422).json({ success: false, error: 'phoneNumber required' });

    const s = getSessionState(req.params.id);
    if (!s?.socket) return res.status(404).json({ success: false, error: 'Session not active' });

    const code = await s.socket.requestPairingCode(phoneNumber.replace(/\D/g, ''));
    res.json({ success: true, data: { pairingCode: code }, timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/sessions/:id/restart
router.post('/:id/restart', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.id);
    if (s?.socket) {
      try { s.socket.end(undefined); } catch {}
    }
    // Will auto-reconnect via the connection.update handler
    res.json({ success: true, message: 'Session restarting', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/sessions/:id/logout
router.post('/:id/logout', async (req, res, next) => {
  try {
    const s = getSessionState(req.params.id);
    if (s?.socket) {
      try { await s.socket.logout(); } catch {}
    }
    res.json({ success: true, message: 'Logged out', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

function dbStatusToApi(raw) {
  if (!raw) return 'inactive';
  const map = {
    CONNECTED: 'connected',
    QR: 'qr',
    CONNECTING: 'connecting',
    DISCONNECTED: 'disconnected',
    INACTIVE: 'inactive',
    LOGGED_OUT: 'disconnected',
  };
  return map[raw.toUpperCase()] ?? raw.toLowerCase();
}

function formatSession(doc) {
  return {
    id: doc._id,
    sessionId: doc.sessionId,
    status: dbStatusToApi(doc.status),
    phoneNumber: doc.phoneNumber,
    name: doc.name,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export default router;
