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
    if (req.headers['x-external-scopes']) {
        proxyReq.setHeader('x-external-scopes', req.headers['x-external-scopes']);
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
    // Forward custom headers set by verifyExternalApiKey middleware
    if (req.headers['x-external-tenant']) {
        proxyReq.setHeader('x-external-tenant', req.headers['x-external-tenant']);
    }
    if (req.headers['x-external-apikey-id']) {
        proxyReq.setHeader('x-external-apikey-id', req.headers['x-external-apikey-id']);
    }
    if (req.headers['x-external-scopes']) {
        proxyReq.setHeader('x-external-scopes', req.headers['x-external-scopes']);
    }
    // Remove auth headers (already validated by proxy)
    proxyReq.removeHeader('authorization');
    proxyReq.removeHeader('x-api-key');
}
// Middleware to buffer request body for GET requests (non-standard but needed)
// This allows GET requests with bodies to be forwarded correctly
// Since http-proxy-middleware doesn't forward GET bodies automatically, we read it here
// and write it manually in onProxyReq
router.use((req, res, next) => {
    if (req.method === 'GET' && req.headers['content-type'] && req.headers['content-type'].includes('application/json')) {
        console.log('[Proxy] Detected GET request with JSON body, buffering...');
        const chunks = [];

        // Read and buffer the body
        req.on('data', chunk => {
            chunks.push(chunk);
        });

        req.on('end', () => {
            if (chunks.length > 0) {
                const body = Buffer.concat(chunks).toString();
                console.log('[Proxy] Received GET request body:', body);
                try {
                    req.body = JSON.parse(body);
                    console.log('[Proxy] Parsed GET request body:', JSON.stringify(req.body));
                } catch (e) {
                    console.error('[Proxy] Failed to parse GET request body:', e);
                    req.body = body;
                }
            } else {
                console.log('[Proxy] GET request had no body data');
            }
            next();
        });

        req.on('error', (err) => {
            console.error('[Proxy] Error reading GET request body:', err);
            next(err);
        });
    } else {
        next();
    }
});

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
    onProxyReq: (proxyReq, req, res) => {
        // Use propagateTokenOrLogout to forward headers
        propagateTokenOrLogout(proxyReq, req, res);
        // Also forward the custom headers set by verifyExternalApiKey
        if (req.headers['x-external-tenant']) {
            proxyReq.setHeader('x-external-tenant', req.headers['x-external-tenant']);
        }
        if (req.headers['x-external-apikey-id']) {
            proxyReq.setHeader('x-external-apikey-id', req.headers['x-external-apikey-id']);
        }
        if (req.headers['x-external-scopes']) {
            proxyReq.setHeader('x-external-scopes', req.headers['x-external-scopes']);
        }

        // http-proxy-middleware automatically forwards request bodies for POST/PUT/PATCH/DELETE
        // For GET requests with bodies, we need to manually write the body
        // Since GET requests with bodies are non-standard, http-proxy-middleware doesn't forward them
        if (req.method === 'GET' && req.body && typeof req.body === 'object') {
            const bodyData = JSON.stringify(req.body);
            console.log('[Proxy] GET request with body detected, writing to backend:', bodyData);

            // Change method to POST temporarily for body forwarding, but keep original method in X header
            proxyReq.method = 'POST';
            proxyReq.setHeader('X-Original-Method', 'GET');

            // Set headers for body
            proxyReq.setHeader('Content-Type', 'application/json');
            proxyReq.setHeader('Content-Length', Buffer.byteLength(bodyData));

            // Write the body
            proxyReq.write(bodyData);
            console.log('[Proxy] Body written to proxy request');
        } else if (req.method === 'GET') {
            console.log('[Proxy] GET request - req.body:', req.body, 'content-type:', req.headers['content-type']);
            if (req.headers['content-type']) {
                proxyReq.setHeader('Content-Type', req.headers['content-type']);
            }
        }
    },
    // Uncomment to enable detailed proxy logs:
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
