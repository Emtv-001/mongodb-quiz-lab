import mongoose from 'mongoose';

const AdminSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  displayName: { type: String, required: true },
  passwordHash: { type: String, required(this: any) { return !this.learnerId; } },
  passwordVersion: { type: String, enum: ['legacy', 'sha256-v2'], default: 'legacy' },
  recoveryPhrase: { type: String, required(this: any) { return !this.learnerId; } },
  role: { type: String, required: true },
  permissions: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, default: 'active' },
  createdAt: { type: Date, default: Date.now },
  createdBy: { type: String, default: 'system' },
  learnerId: { type: mongoose.Schema.Types.ObjectId, unique: true, sparse: true },
  notificationsStartedAt: Date,
  feedbackSeenAt: Date,
  statementsSeenAt: Date,
  dismissedNotificationIds: [{ type: mongoose.Schema.Types.ObjectId }]
});

export default mongoose.models.Admin || mongoose.model('Admin', AdminSchema);
