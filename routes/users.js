import express from 'express';
import User from '../models/User.js';
import { hashPassword } from '../utils/hqAuth.js';

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const users = await User.find({}, '-password').sort({ createdAt: -1 });
    res.json({ success: true, data: users });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const { username, fullName, password, role, email, department, active = true } = req.body || {};
    if (!username?.trim() || !fullName?.trim()) {
      return res.status(400).json({ success: false, error: 'Username and full name are required.' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ success: false, error: 'Password must be at least 6 characters.' });
    }

    const existing = await User.findOne({
      username: { $regex: new RegExp(`^${username.trim()}$`, 'i') }
    });
    if (existing) {
      return res.status(409).json({ success: false, error: `Username "${username.trim()}" already exists.` });
    }

    const user = new User({
      username: username.trim(),
      fullName: fullName.trim(),
      password: hashPassword(String(password)),
      role: role || 'Auditor',
      email: email?.trim() || '',
      department: department?.trim() || 'Field Audit',
      active: active !== false
    });
    await user.save();

    const safeUser = user.toObject();
    delete safeUser.password;
    res.status(201).json({ success: true, data: safeUser });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.patch('/:id/toggle', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    user.active = !user.active;
    await user.save();
    const safeUser = user.toObject();
    delete safeUser.password;
    res.json({ success: true, data: safeUser });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.patch('/:id/password', async (req, res) => {
  try {
    const { password } = req.body || {};
    if (!password || String(password).length < 6) {
      return res.status(400).json({
        success: false,
        error: 'New password must be at least 6 characters.'
      });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    user.password = hashPassword(String(password));
    await user.save();
    res.json({ success: true, message: `Password updated for ${user.username}.` });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

export default router;

