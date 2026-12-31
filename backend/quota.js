const { MongoClient } = require('mongodb');

const limits = {
  generate: { minute: 4, day: 30 },
  execute: { minute: 8, day: 50 },
  java: { minute: 2, day: 10 }
};
let collectionPromise;
const local = new Map();

function collection() {
  if (!collectionPromise) {
    collectionPromise = (async () => {
      if (!process.env.ECHO_QUOTA_MONGODB_URI) throw new Error('Quota storage not configured');
      const client = new MongoClient(process.env.ECHO_QUOTA_MONGODB_URI, {serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000});
      try {
        await client.connect();
        const col = client.db('echosyntax').collection('demo_usage');
        await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        return col;
      } catch (err) {
        await client.close().catch(() => {});
        throw err;
      }
    })().catch(err => { collectionPromise = undefined; throw err; });
  }
  return collectionPromise;
}

async function consume(key, limit, durationMs) {
  const now = Date.now();
  const window = Math.floor(now / durationMs);
  const id = key + ':' + window;
  const expiresAt = new Date((window + 1) * durationMs + 86400000);
  if (!process.env.ECHO_QUOTA_MONGODB_URI && !process.env.VERCEL && process.env.NODE_ENV !== 'production') {
    for (const [key, value] of local) if (value.expiresAt < now) local.delete(key);
    const entry = local.get(id) || { count: 0, expiresAt: +expiresAt };
    if (entry.count >= limit) return false;
    entry.count++;
    local.set(id, entry);
    return true;
  }
  try {
    await (await collection()).updateOne(
      { _id: id, count: { $lt: limit } },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
}

async function allowDemoRequest(action, res) {
  try {
    const limit = limits[action];
    if (!await consume(action + ':minute', limit.minute, 60000)) {
      res.status(429).json({ error: 'Demo is busy. Try again next minute.' });
      return false;
    }
    if (!await consume(action + ':day', limit.day, 86400000)) {
      res.status(429).json({ error: 'Daily demo quota reached. Try again tomorrow (UTC).' });
      return false;
    }
    return true;
  } catch {
    console.error('Demo quota storage unavailable');
    res.status(503).json({ error: 'Demo is temporarily unavailable. Please try again later.' });
    return false;
  }
}
module.exports = { allowDemoRequest, getQuotaCollection: collection };
