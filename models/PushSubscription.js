import mongoose from 'mongoose';

const pushSubscriptionSchema = new mongoose.Schema({
  username: { type: String, required: true, index: true },
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true }
  },
  device: { type: String, default: 'Browser' },
  active: { type: Boolean, default: true },
  lastNotifiedAt: { type: Date, default: null }
}, {
  timestamps: true
});

export default mongoose.models.PushSubscription ||
  mongoose.model('PushSubscription', pushSubscriptionSchema);
