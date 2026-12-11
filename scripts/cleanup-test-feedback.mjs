import mongoose from 'mongoose';
const { MongoClient, ObjectId } = mongoose.mongo;
import { pathToFileURL } from 'node:url';

// Only match self-contained test submissions. A real report can quote any of
// these strings alongside an explanation, so substring matches are insufficient.
const fixturePatterns = [
  /^<script\b[^>]*>[\s\S]*?<\/script\s*>$/i,
  /^<img\b[^>]*\bonerror\s*=[^>]*>\s*$/i,
  /^\{\{\s*7\s*[_*]\s*7\s*\}\}$/,
  /^<h1>\s*HACKED\s*<\/h1>$/i,
  /^'\s*OR\s*'1'\s*=\s*'1'?(?:\s*--)?$/i
];

export function isTestFeedback(message) {
  if (typeof message !== 'string') return false;
  const value = message.trim().replace(/\\([<>])/g, '$1').trim();
  return value === '<script>' || /^<img\s+onerror>$/i.test(value) || fixturePatterns.some(re => re.test(value));
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args[0] === '--apply';
  const ids = apply ? args.slice(1) : [];
  if ((args.length && !apply) || (apply && (!ids.length || !ids.every(id => /^[a-f0-9]{24}$/i.test(id))))) {
    throw new Error('Preview with no arguments, or pass --apply followed by the reviewed feedback IDs.');
  }
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI through a secure local environment.');
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    const feedback = client.db('MongoDB_QuizLab').collection('feedbacks');
    const filter = apply ? { _id: { $in: ids.map(id => new ObjectId(id)) } } : {};
    const matches = [];
    for await (const row of feedback.find(filter, { projection: { message: 1, createdAt: 1 } })) {
      if (isTestFeedback(row.message)) matches.push(row);
    }
    if (!apply) {
      console.log(JSON.stringify({ count: matches.length, candidates: matches.map(({ _id, createdAt }) => ({ id: _id, createdAt })) }));
      return;
    }
    if (matches.length !== new Set(ids.map(id => id.toLowerCase())).size) {
      throw new Error('At least one selected record is missing or no longer matches. No records were deleted.');
    }
    const result = await feedback.deleteMany({ $or: matches.map(({ _id, message }) => ({ _id, message })) });
    console.log(JSON.stringify({ requested: matches.length, deleted: result.deletedCount }));
    if (result.deletedCount !== matches.length) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message.startsWith('Set MONGODB_URI') || error.message.startsWith('Preview') ||
      error.message.startsWith('At least one') ? error.message : 'Could not complete feedback cleanup. Check database access.');
    process.exitCode = 1;
  });
}
