const express = require('express');
const router = express.Router();
const { createProxyMiddleware } = require('http-proxy-middleware');
const helper = require('../helper');
const ExternalApiLog = require('../models/ExternalApiLog');

const config = helper.getConfig();

// Resolve target URLs similarly to api-proxy style
const entityManagementAPI = process.env.ENTITY_MANAGEMENT_URL
    || process.env.ENTITY_MGMT_URL
    || (config.services && config.services['entity-management'] && config.services['entity-management'].apiUrl)
    || config.entityManagementAPI;

const assignmentManagementAPI = process.env.ASSIGNMENT_MGMT_URL
    || (config.services && config.services['assignment-management'] && config.services['assignment-management'].apiUrl);
console.log('assignmentManagementAPI', assignmentManagementAPI);
function maskApiKey(k) {
    if (!k || typeof k !== 'string') return undefined;
    if (k.length <= 8) return '****';
    const start = k.substring(0, 4);
    const end = k.substring(k.length - 4);
    return `${start}${'*'.repeat(Math.max(0, k.length - 8))}${end}`;
}

function onExternalProxyReq(proxyReq, req, res) {
    req._externalStart = Date.now();
    try {
        proxyReq.removeHeader && proxyReq.removeHeader('authorization');
        proxyReq.removeHeader && proxyReq.removeHeader('x-api-key');
        proxyReq.removeHeader && proxyReq.removeHeader('cookie');
    } catch (_) { }
    if (req.headers['x-external-tenant']) {
        proxyReq.setHeader('x-external-tenant', req.headers['x-external-tenant']);
    }
    if (req.headers['x-external-apikey-id']) {
        proxyReq.setHeader('x-external-apikey-id', req.headers['x-external-apikey-id']);
    }
}

async function onExternalProxyRes(proxyRes, req, res) {
    try {
        const duration = Date.now() - (req._externalStart || Date.now());
        const apiKey = req.get('x-api-key') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '') || undefined;
        await ExternalApiLog.create({
            method: req.method,
            path: req.originalUrl,
            statusCode: proxyRes.statusCode,
            durationMs: duration,
            ip: req.ip,
            userAgent: req.get('user-agent'),
            apiKeyMasked: maskApiKey(apiKey)
        });
    } catch (e) { }
}

async function onExternalProxyError(err, req, res) {
    try {
        const duration = Date.now() - (req._externalStart || Date.now());
        const apiKey = req.get('x-api-key') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '') || undefined;
        await ExternalApiLog.create({
            method: req.method,
            path: req.originalUrl,
            statusCode: -1,
            durationMs: duration,
            ip: req.ip,
            userAgent: req.get('user-agent'),
            apiKeyMasked: maskApiKey(apiKey),
            error: (err && err.message) || String(err)
        });
    } catch (e) { }
    console.error("[External Proxy] Error:", err);
    res.status(502).json({ error: 'Bad Gateway' });
}
function propagateTokenOrLogout(proxyReq, req, res) {
    console.log(`[ExternalProxy] ${req.method} ${req.originalUrl} -> assignment-management`)
    if (req.headers && req.headers.authorization) {
        // forward the provided Authorization header as-is
        proxyReq.setHeader('Authorization', req.headers.authorization);
    } else {
        res.status(401).send({});
    }
}
// Basic incoming request logger
router.use((req, _res, next) => {
    console.log(`[ExternalProxy] Incoming: ${req.method} ${req.originalUrl}`);
    next();
});
// Assignment Management External APIs
router.all('/assignment-management/*', helper.verifyExternalApiKey, createProxyMiddleware({
    target: assignmentManagementAPI,
    changeOrigin: false,
    logLevel: helper.logLevel,
    pathRewrite: { '^/api': '' },
    onProxyReq: propagateTokenOrLogout,
    // Uncomment to enable detailed proxy logs:
    // onProxyReq: onExternalProxyReq,
    // onProxyRes: onExternalProxyRes,
    // onError: onExternalProxyError
}));
router.all('/entity-management/*', helper.verifyExternalApiKey, createProxyMiddleware({
    target: entityManagementAPI,
    changeOrigin: false,
    logLevel: helper.logLevel,
    pathRewrite: { '^/api': '' },
    onProxyReq: propagateTokenOrLogout
}));

module.exports = router;
