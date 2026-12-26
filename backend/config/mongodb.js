// Responsibility: Manage the Mongoose database connection lifecycle and expose readiness status.
// Input/Output: (mongoUri, logger) -> connected promise; disconnectDatabase() -> promise; isDatabaseReady() -> boolean.
// Invariant: Connects strictly to the explicit full URI without appending a database name and never logs the URI or credentials.

import mongoose from 'mongoose';

let listenersBound = false;

function bindConnectionListeners(logger) {
  if (listenersBound) {
    return;
  }
  listenersBound = true;

  mongoose.connection.on('connected', () => {
    logger?.info({ readyState: mongoose.connection.readyState }, 'database connected');
  });

  mongoose.connection.on('disconnected', () => {
    logger?.warn({ readyState: mongoose.connection.readyState }, 'database disconnected');
  });

  mongoose.connection.on('error', (err) => {
    logger?.error({ err }, 'database connection error');
  });
}

export async function connectDatabase(mongoUri, logger) {
  if (typeof mongoUri !== 'string' || mongoUri.trim().length === 0) {
    throw new Error('Database URI is required.');
  }

  bindConnectionListeners(logger);

  await mongoose.connect(mongoUri);
  return mongoose.connection;
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function isDatabaseReady() {
  return mongoose.connection.readyState === 1;
}
