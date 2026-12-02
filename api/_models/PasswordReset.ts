import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  _id: String, codeHash: String, expiresAt: { type: Date, required: true },
  requestedAt: { type: Date, required: true }, attempts: { type: Number, default: 0 }
}, { versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.models.PasswordReset || mongoose.model('PasswordReset', schema);
