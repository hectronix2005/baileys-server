import { MongoClient } from 'mongodb';

let client;
let db;

export async function connect(uri) {
  client = new MongoClient(uri);
  await client.connect();
  // Use the database specified in the URI (baileys_api by default)
  db = client.db();
  console.log(`[DB] Connected: ${db.databaseName}`);
  return db;
}

export function getDb() {
  if (!db) throw new Error('Database not initialised — call connect() first');
  return db;
}
