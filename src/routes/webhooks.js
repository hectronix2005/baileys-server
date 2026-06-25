import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

// GET /api/webhooks
router.get('/', async (req, res, next) => {
  try {
    const hooks = await getDb().collection('webhooks').find({}).toArray();
    res.json({ success: true, data: hooks });
  } catch (err) { next(err); }
});

// POST /api/webhooks  { url, events, secret? }
router.post('/', async (req, res, next) => {
  try {
    const { url, events, secret } = req.body;
    if (!url || !events) return res.status(422).json({ success: false, error: 'url and events required' });

    const now = new Date();
    const hook = {
      webhookId: uuidv4(),
      url,
      events: Array.isArray(events) ? events : [events],
      secret: secret || null,
      createdAt: now,
      updatedAt: now,
    };
    await getDb().collection('webhooks').insertOne(hook);

    res.status(201).json({
      success: true,
      data: hook,
      message: 'Webhook registered',
      timestamp: now.toISOString(),
    });
  } catch (err) { next(err); }
});

// DELETE /api/webhooks/:id
router.delete('/:id', async (req, res, next) => {
  try {
    const result = await getDb().collection('webhooks').deleteOne({ webhookId: req.params.id });
    if (result.deletedCount === 0) return res.status(404).json({ success: false, error: 'Webhook not found' });
    res.json({ success: true, message: 'Webhook deleted', timestamp: new Date().toISOString() });
  } catch (err) { next(err); }
});

// POST /api/webhooks/:id/test
router.post('/:id/test', async (req, res, next) => {
  try {
    const hook = await getDb().collection('webhooks').findOne({ webhookId: req.params.id });
    if (!hook) return res.status(404).json({ success: false, error: 'Webhook not found' });

    const payload = { event: 'test', data: { message: 'Webhook test from Baileys API' }, timestamp: new Date().toISOString() };
    const response = await fetch(hook.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(hook.secret ? { 'X-Webhook-Secret': hook.secret } : {}) },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });

    res.json({
      success: true,
      data: { status: response.status, ok: response.ok },
      message: 'Test sent',
      timestamp: new Date().toISOString(),
    });
  } catch (err) { next(err); }
});

export default router;
