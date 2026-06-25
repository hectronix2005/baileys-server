import { getDb } from '../db.js';

export async function apiKeyAuth(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) {
    return res.status(401).json({ success: false, error: 'X-API-Key header required' });
  }

  try {
    const user = await getDb().collection('users').findOne({ apiKey });
    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid API key' });
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
