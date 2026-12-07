const modern = 'sha256-v2';
const valid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
export async function acceptsPassword(Model: any, user: any, body: any): Promise<boolean> {
  if (!user || !valid(body.passwordHash)) return false;
  if (user.passwordVersion === modern) return body.passwordVersion === modern && user.passwordHash === body.passwordHash;
  if (body.passwordVersion !== modern) return user.passwordHash === body.passwordHash; // Existing clients on unmigrated accounts only.
  if (user.passwordHash !== body.passwordHash && (!valid(body.legacyPasswordHash) || user.passwordHash !== body.legacyPasswordHash)) return false;
  const updated = await Model.updateOne({
    _id: user._id, passwordHash: user.passwordHash, passwordVersion: { $ne: modern }
  }, { $set: { passwordHash: body.passwordHash, passwordVersion: modern } });
  if (updated.matchedCount !== 1) {
    const current = await Model.findById(user._id);
    if (!current || current.passwordVersion !== modern || current.passwordHash !== body.passwordHash) return false;
  }
  user.passwordHash = body.passwordHash;
  user.passwordVersion = modern;
  return true;
}
