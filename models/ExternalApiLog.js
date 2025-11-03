const mongoose = require('mongoose');

const ExternalApiLogSchema = new mongoose.Schema({
    time: { type: Date, default: () => new Date(), index: true },
    method: { type: String },
    path: { type: String, index: true },
    statusCode: { type: Number },
    durationMs: { type: Number },
    ip: { type: String },
    userAgent: { type: String },
    apiKeyMasked: { type: String },
    requestId: { type: String },
    error: { type: String }
}, {
    versionKey: false
});

module.exports = mongoose.model('ExternalApiLog', ExternalApiLogSchema, 'external_api_logs');


