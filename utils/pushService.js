import * as webpushNamespace from 'web-push';
import PushSubscription from '../models/PushSubscription.js';

const webpush = webpushNamespace.default || webpushNamespace;

let vapidConfigured = false;

function ensureVapidConfigured() {
  if (vapidConfigured) return true;
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:portals@halalfoodauthority.com').trim();

  if (!publicKey || !privateKey) {
    return false;
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

export function getVapidPublicKey() {
  return (process.env.VAPID_PUBLIC_KEY || '').trim();
}

/**
 * Send a real Web Push notification to all active devices subscribed for an auditor.
 */
export async function sendPushToAuditor(username, { title, body, url = '/dashboard', tag = 'kfc-auditor', data = {} }) {
  if (!username || !ensureVapidConfigured()) {
    return { sent: 0, skipped: true };
  }

  const regex = new RegExp(`^${String(username).trim()}$`, 'i');
  const subs = await PushSubscription.find({ username: { $regex: regex }, active: { $ne: false } });
  if (!subs.length) {
    return { sent: 0, total: 0 };
  }

  const payload = JSON.stringify({
    title: title || 'KFC Auditor',
    body: body || 'You have a new notification from HFA.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    url,
    tag,
    timestamp: Date.now(),
    data
  });

  let sent = 0;
  let removed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.keys.p256dh,
              auth: sub.keys.auth
            }
          },
          payload
        );
        sent += 1;
        sub.lastNotifiedAt = new Date();
        await sub.save().catch(() => {});
      } catch (err) {
        // 404 or 410 means the browser subscription has expired/unsubscribed — clean it up
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          removed += 1;
          await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
        } else {
          console.warn(`Web push failed for ${username}:`, err?.message || err);
        }
      }
    })
  );

  return { sent, removed, total: subs.length };
}
