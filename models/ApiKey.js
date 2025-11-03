const mongoose = require('mongoose');

const ApiKeySchema = new mongoose.Schema({
    tenant: { type: String, required: true, index: true },
    key: { type: String, required: true },
    keyHash: { type: String, index: true },
    scopes: [{
        module: { type: String, required: true },
        permissions: [{
            key: { type: String, required: true },
            label: { type: String, required: true }
        }]
    }],
    createdAt: { type: Date, default: () => new Date() },
    expiredAt: { type: Date, default: null },
    expiredStatus: { type: Number, default: 0, index: true },
    createdBy: { type: String },
    updatedBy: { type: String },
    deletedBy: { type: String },
    deletedAt: { type: Date, default: null },
    isDeleted: { type: Boolean, default: false, index: true }
}, { versionKey: false });

module.exports = mongoose.model('ApiKey', ApiKeySchema, 'api_keys');


