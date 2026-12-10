import type { Connection } from 'mongoose';

export async function retireAdminInvitations(connection: Connection) {
  if (process.env.VERCEL_ENV !== 'production' || connection.name !== 'MongoDB_QuizLab' || !connection.db) return;
  const db = connection.db;
  const migrations = db.collection('schema_migrations');
  const id = '2026-12-retire-admin-invitations';
  if (await migrations.findOne({ _id: id } as any)) return;
  try {
    await db.dropCollection('admininvites');
  } catch (error) {
    // A previous attempt or another instance may have already removed it.
    if ((error as { code?: number }).code !== 26) throw error;
  }
  await migrations.updateOne({ _id: id } as any, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
  console.info('Legacy instructor invitation collection removed.');
}
