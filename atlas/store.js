const mongoose = require('mongoose');
const { AtlasError } = require('./research');

const conversationSchema = new mongoose.Schema({
    _id: String, owner: { type: String, required: true }, title: String,
    messages: [mongoose.Schema.Types.Mixed], summary: String, active: String, activeAt: Date,
    createdAt: Date, updatedAt: Date
}, { bufferCommands: false });
conversationSchema.index({ owner: 1, updatedAt: -1 });
const quotaSchema = new mongoose.Schema({
    _id: String, used: Number, expires: Date
}, { bufferCommands: false });
quotaSchema.index({ expires: 1 }, { expireAfterSeconds: 0 });
const cacheSchema = new mongoose.Schema({
    _id: String, results: mongoose.Schema.Types.Mixed, expires: Date
}, { bufferCommands: false });
cacheSchema.index({ expires: 1 }, { expireAfterSeconds: 0 });
const Conversation = mongoose.models.AtlasConversation || mongoose.model('AtlasConversation', conversationSchema);
const Quota = mongoose.models.AtlasQuota || mongoose.model('AtlasQuota', quotaSchema);
const SearchCache = mongoose.models.AtlasSearchCache || mongoose.model('AtlasSearchCache', cacheSchema);

function createStore() {
    return {
        ready() {
            if (mongoose.connection.readyState !== 1) throw new AtlasError(503, 'Atlas history is unavailable. Check the database connection.');
        },
        list(owner) {
            return Conversation.find({ owner }).select('title updatedAt').sort({ updatedAt: -1 }).limit(60).lean();
        },
        get(owner, id) {
            return Conversation.findOne({ _id: id, owner }).lean();
        },
        async create(owner, id) {
            const now = new Date();
            return (await Conversation.create({ _id: id, owner, title: 'New chat', messages: [],
                active: null, createdAt: now, updatedAt: now })).toObject();
        },
        async lock(owner, id, run) {
            const result = await Conversation.updateOne({
                _id: id, owner, $or: [{ active: null }, { activeAt: { $lt: new Date(Date.now() - 180_000) } }]
            }, { $set: { active: run, activeAt: new Date() } });
            return result.modifiedCount === 1;
        },
        async finish(owner, id, run, title, messages) {
            const update = { $set: { active: null, activeAt: null } };
            if (messages.length) {
                update.$set.title = title;
                update.$set.updatedAt = new Date();
                update.$push = { messages: { $each: messages } };
            }
            return (await Conversation.updateOne({ _id: id, owner, active: run }, update)).modifiedCount === 1;
        },
        async setSummary(owner, id, summary) {
            await Conversation.updateOne({ _id: id, owner }, { $set: { summary } });
        },
        async cacheGet(key) {
            return (await SearchCache.findOne({ _id: key, expires: { $gt: new Date() } }).lean())?.results || null;
        },
        async cachePut(key, results, hours) {
            await SearchCache.updateOne({ _id: key }, { $set: { results, expires: new Date(Date.now() + hours * 3_600_000) } }, { upsert: true });
        },
        async remove(owner, id) {
            return (await Conversation.deleteOne({ _id: id, owner,
                $or: [{ active: null }, { activeAt: { $lt: new Date(Date.now() - 180_000) } }] })).deletedCount === 1;
        },
        async reserve(provider, window, amount, max) {
            const now = new Date();
            const end = window === 'month' ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) :
                window === 'day' ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) :
                    (Math.floor(now.getTime() / 60_000) + 1) * 60_000;
            const key = provider + ':' + window + ':' + end;
            if (amount <= max) {
                try {
                    await Quota.updateOne({ _id: key, used: { $lte: max - amount } },
                        { $inc: { used: amount }, $setOnInsert: { expires: new Date(end + 86_400_000) } }, { upsert: true });
                    return;
                } catch (error) {
                    if (error.code !== 11000) throw error;
                }
            }
            throw new AtlasError(429, 'Atlas has reached its free usage allowance for this ' + window + '.',
                Math.ceil((end - now.getTime()) / 1000));
        }
    };
}

module.exports = { createStore };
