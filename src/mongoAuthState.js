/**
 * MongoDB-backed Baileys auth state.
 * Replaces useMultiFileAuthState — credentials survive container restarts/redeploys.
 */
import { initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';

export async function useMongoDBAuthState(sessionId, db) {
  const col = db.collection('auth_states');

  // MongoDB key names can't contain dots — replace with underscores
  const safeKey = (k) => k.replace(/\./g, '_').replace(/\//g, '__');

  const read = async (key) => {
    const doc = await col.findOne({ sessionId, k: safeKey(key) });
    return doc?.v ? JSON.parse(doc.v, BufferJSON.reviver) : null;
  };

  const write = async (key, value) => {
    await col.updateOne(
      { sessionId, k: safeKey(key) },
      { $set: { v: JSON.stringify(value, BufferJSON.replacer), t: new Date() } },
      { upsert: true }
    );
  };

  const remove = async (key) => {
    await col.deleteOne({ sessionId, k: safeKey(key) });
  };

  // Load or initialise credentials
  const creds = (await read('creds')) ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {};
          await Promise.all(
            ids.map(async (id) => {
              out[id] = await read(`${type}-${id}`);
            })
          );
          return out;
        },
        set: async (data) => {
          const ops = [];
          for (const [type, entries] of Object.entries(data ?? {})) {
            for (const [id, val] of Object.entries(entries ?? {})) {
              ops.push(val ? write(`${type}-${id}`, val) : remove(`${type}-${id}`));
            }
          }
          await Promise.all(ops);
        },
      },
    },
    saveCreds: () => write('creds', creds),
  };
}
