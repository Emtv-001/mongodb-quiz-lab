import mongoose from 'mongoose';
import { retireAdminInvitations } from './retireAdminInvitations.js';

/**
 * Global is used here to maintain a cached connection across hot reloads
 * in development and serverless invocations in production.
 */
let cached = (global as any).mongoose;

if (!cached) {
  cached = (global as any).mongoose = { conn: null, promise: null };
}

async function connectToDatabase() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('Please define the MONGODB_URI environment variable inside Vercel');
  }

  if (cached.conn) {
    return cached.conn;
  }

  if (!cached.promise) {
    const opts = {
      bufferCommands: false,
      dbName: 'MongoDB_QuizLab'
    };

    cached.promise = mongoose.connect(mongoUri, opts).then(async (mongoose) => {
      console.log('Successfully connected to MongoDB Atlas!');
      await retireAdminInvitations(mongoose.connection).catch(() => {
        console.warn('Legacy instructor invitation cleanup could not be completed.');
      });
      return mongoose;
    });
  }
  
  try {
    cached.conn = await cached.promise;
  } catch (e) {
    cached.promise = null;
    throw e;
  }

  return cached.conn;
}

export default connectToDatabase;
