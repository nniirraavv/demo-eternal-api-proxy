const yargs = require('yargs');
const path = require('path');
const ApiKey = require('./models/ApiKey');
const { computeKeyHash, decrypt } = require('./services/encryption');
const mongoose = require('mongoose');

const argv = yargs
    .command('run', 'Run External API proxy')
    .option('app', { alias: 'a', type: 'string', default: 'datasphere' })
    .option('env', { alias: 'e', type: 'string', default: 'local' })
    .help()
    .alias('help', 'h').argv;

const appName = process.env.APP || argv.app || 'datasphere';
const envName = process.env.ENV || argv.env || 'local';

function getConfig() {
    const cfg = require(path.join(__dirname, 'config.json'));
    const selected = (cfg[appName] && cfg[appName][envName]) ? cfg[appName][envName] : cfg;
    return selected;
}

function maskApiKey(apiKey) {
    if (!apiKey || apiKey.length < 8) return '****';
    const start = apiKey.substring(0, 4);
    const end = apiKey.substring(apiKey.length - 4);
    return `${start}${'*'.repeat(apiKey.length - 8)}${end}`;
}

function isExpired(expiredAt) {
    if (!expiredAt) return false;
    return new Date() > new Date(expiredAt);
}

function inferModuleAndAction(path, method) {
    console.log('[inferModuleAndAction] Path:', path, 'Method:', method);
    const parts = path.split('/').filter(Boolean);
    const extIdx = parts.findIndex(s => s.toLowerCase() === 'external');
    const moduleName = extIdx >= 0 && parts[extIdx + 1] ? parts[extIdx + 1].replace(/:.*$/, '') : undefined;
    console.log('[inferModuleAndAction] Module Name:', moduleName);
    const lowerPath = path.toLowerCase();
    let action = 'read';
    if (method === 'DELETE') action = 'delete';
    else if (method === 'PUT' || method === 'PATCH') action = 'update';
    else if (method === 'POST') {
        // Special case: products endpoint uses 'read' for POST
        if (/\/external\/products(\/)?$/.test(lowerPath)) {
            action = 'read';
        } else {
            // For all other POST requests to external APIs, use 'create'
            action = 'create';
        }
    } else if (lowerPath.includes('/create') || lowerPath.includes('/import')) {
        action = 'create';
    }
    return { moduleName, action };
}

function hasPermission(scopes, moduleName, action) {
    console.log(">>>>>>>>>>>>>>hasPermission>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>")
    console.log('[hasPermission] Module Name:', moduleName, 'Action:', action);
    if (!Array.isArray(scopes)) return false;
    const normalizedModule = (moduleName || '').toLowerCase();
    const normalizedAction = (action || '').toLowerCase();
    const aliases = {
        read: ['read', 'view', 'list'],
        update: ['update', 'edit', 'change'],
        delete: ['delete', 'remove'],
        create: ['create', 'import', 'add']
    };
    const accepted = aliases[normalizedAction] || [normalizedAction];
    console.log('[hasPermission] Accepted>>>:', accepted);
    const moduleScope = scopes.find(s => (s.module || '').toLowerCase() === normalizedModule);
    console.log('[hasPermission] Module Scope>>>:', moduleScope);
    console.log('[hasPermission] Permissions:', moduleScope.permissions);

    if (!moduleScope || !Array.isArray(moduleScope.permissions)) return false;
    return moduleScope.permissions.some(p => {
        const key = String(p.key || '').toLowerCase();
        console.log('[hasPermission] Key>>>:', key);
        console.log('[hasPermission] Normalized Module:', normalizedModule);
        console.log('[hasPermission] Permissions find:', accepted.some(a => key === `${normalizedModule}:${a}` || key === a));
        console.log(">>>>>>>>>>>>>>>>>>>>Return>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>")
        return accepted.some(a => key === `${normalizedModule}:${a}` || key === a);
    });
}

/**
 * Verify External API Key (similar to verifyAccessToken in api-proxy)
 * Checks API key from database instead of FusionAuth session
 */
const verifyExternalApiKey = async (req, res, next) => {
    try {
        console.log('[verifyExternalApiKey] Request URL:', req.originalUrl);
        // Only protect external API calls - matches pattern: /api/{service}/v{number}/external/*
        // This dynamically matches any service configured
        const externalApiPattern = /^\/api\/[^\/]+\/v\d+\/external\//i;
        if (!externalApiPattern.test(req.originalUrl)) {
            return next();
        }

        const authHeader = req.get('authorization') || '';
        const apiKeyHeader = req.get('x-api-key');
        let apiKey = apiKeyHeader || authHeader.replace(/^Bearer\s+/i, '').trim();

        if (!apiKey) {
            return res.status(401).json({ status: 'error', message: 'API key is required', code: 'UNAUTHORIZED' });
        }

        if (!/^twinify-dev-[a-f0-9-]{36}$/i.test(apiKey)) {
            return res.status(401).json({ status: 'error', message: 'Invalid API key format', code: 'UNAUTHORIZED' });
        }

        // Compute keyHash and lookup in database
        const keyHash = computeKeyHash(apiKey);

        // Debug: Verify database connection
        const conn = mongoose.connection;
        const db = conn.db;

        // Verify collection exists
        const collections = await db.listCollections().toArray();
        const collectionNames = collections.map(c => c.name);
        const hasApiKeys = collectionNames.includes('api_keys');

        if (!hasApiKeys) {
            return res.status(500).json({ status: 'error', message: 'Database configuration error', code: 'INTERNAL_ERROR' });
        }

        let apiKeyDoc = await ApiKey.findOne({ keyHash, isDeleted: false }).lean();

        // Legacy fallback: decrypt and compare if hash lookup fails
        if (!apiKeyDoc) {
            const candidates = await db.collection('api_keys').find({ isDeleted: false }).toArray();
            for (const doc of candidates) {
                try {
                    const plain = decrypt(doc.key);
                    if (plain === apiKey) {
                        await db.collection('api_keys').updateOne({ _id: doc._id }, { $set: { keyHash } });
                        apiKeyDoc = JSON.parse(JSON.stringify(doc));
                        break;
                    }
                } catch (e) { }
            }
        }

        if (!apiKeyDoc) {
            return res.status(401).json({ status: 'error', message: 'Invalid API key', code: 'UNAUTHORIZED' });
        }

        if (apiKeyDoc.isDeleted || isExpired(apiKeyDoc.expiredAt)) {
            return res.status(401).json({ status: 'error', message: 'API key not active', code: 'UNAUTHORIZED' });
        }

        // Check permissions
        console.log(">>eq.originalUrl>>>>", req.originalUrl, req.method);
        const { moduleName, action } = inferModuleAndAction(req.originalUrl, req.method);
        console.log('[verifyExternalApiKey] Module Name>>apiKeyDoc.scopes>>>>:', apiKeyDoc.scopes);
        console.log('[verifyExternalApiKey] Module Name>>>>>>:', !hasPermission(apiKeyDoc.scopes, moduleName, action));
        if (!moduleName || !hasPermission(apiKeyDoc.scopes, moduleName, action)) {
            console.log(">>>Inside IN>>>>>")
            return res.status(403).json({ status: 'error', message: `Permission denied for ${moduleName}:${action}`, code: 'FORBIDDEN' });
        }

        // Attach API key info to request
        req.externalApiKey = { id: String(apiKeyDoc._id), tenant: apiKeyDoc.tenant, scopes: apiKeyDoc.scopes };
        req.headers['x-external-tenant'] = apiKeyDoc.tenant;
        req.headers['x-external-apikey-id'] = String(apiKeyDoc._id);
        // Forward scopes as JSON header so backend can use them
        req.headers['x-external-scopes'] = JSON.stringify(apiKeyDoc.scopes);
        console.log(">>>>>NEXT>>>>>>>>>>>>>>>>>>>>>>");
        next();
    } catch (error) {
        console.error('[verifyExternalApiKey] Error:', error);
        return res.status(401).json({ status: 'error', message: 'Authentication failed', code: 'UNAUTHORIZED' });
    }
}

module.exports = {
    getConfig,
    logLevel: (function () { try { return getConfig().logLevel || 'info'; } catch (e) { return 'info'; } })(),
    verifyExternalApiKey
};
