import express from 'express';
import PushSubscription from '../models/PushSubscription.js';
import { getVapidPublicKey, sendPushToAuditor } from '../utils/pushService.js';

const router = express.Router();

// GET public VAPID key so the PWA can subscribe cleanly
router.get('/vapid-public-key', (req, res) => {
  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    return res.status(503).json({
      success: false,
      error: 'Push notifications are not configured on this server (missing VAPID_PUBLIC_KEY).'
    });
  }
  res.json({ success: true, publicKey });
});

// POST save/upsert auditor PushSubscription
router.post('/subscribe', async (req, res) => {
  try {
    const { username, subscription, device = 'Browser' } = req.body || {};
    if (!username?.trim() || !subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({
        success: false,
        error: 'Valid username and push subscription (endpoint + keys) are required.'
      });
    }

    const doc = await PushSubscription.findOneAndUpdate(
      { endpoint: subscription.endpoint },
      {
        $set: {
          username: username.trim(),
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.keys.p256dh,
            auth: subscription.keys.auth
          },
          device: String(device || 'Browser').slice(0, 120),
          active: true
        }
      },
      { upsert: true, new: true }
    );

    res.status(201).json({ success: true, data: { id: doc._id, username: doc.username } });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// POST remove/unsubscribe an endpoint
router.post('/unsubscribe', async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    if (!endpoint) {
      return res.status(400).json({ success: false, error: 'Endpoint is required.' });
    }
    await PushSubscription.deleteOne({ endpoint });
    res.json({ success: true, message: 'Unsubscribed from push notifications.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// POST send a real test notification to an auditor
router.post('/test', async (req, res) => {
  try {
    const { username } = req.body || {};
    if (!username?.trim()) {
      return res.status(400).json({ success: false, error: 'Username is required.' });
    }
    const result = await sendPushToAuditor(username.trim(), {
      title: 'KFC Auditor Notifications Active',
      body: 'You will now receive instant alerts for new store assignments and HFA audit updates.',
      url: '/dashboard',
      tag: 'kfc-auditor-test'
    });
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
