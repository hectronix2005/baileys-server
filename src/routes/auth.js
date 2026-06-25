import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

// POST /api/auth/register
router.post('/register', async (req, res, next) => {
  try {
    const { email, name, password } = req.body;
    if (!email || !password) {
      return res.status(422).json({ success: false, error: 'email and password required' });
    }

    const db = getDb();
    const existing = await db.collection('users').findOne({ email });
    if (existing) {
      return res.status(409).json({ success: false, error: 'Email already registered' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const apiKey = uuidv4();
    const now = new Date();
    const result = await db.collection('users').insertOne({
      email,
      name: name || email.split('@')[0],
      password: hashedPassword,
      apiKey,
      createdAt: now,
      updatedAt: now,
    });

    res.status(201).json({
      success: true,
      data: { user: { id: result.insertedId, email, name, apiKey } },
      message: 'Registered successfully',
      timestamp: now.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(422).json({ success: false, error: 'email and password required' });
    }

    const db = getDb();
    const user = await db.collection('users').findOne({ email });
    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    res.json({
      success: true,
      data: { user: { id: user._id, email: user.email, name: user.name, apiKey: user.apiKey } },
      message: 'Logged in successfully',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
