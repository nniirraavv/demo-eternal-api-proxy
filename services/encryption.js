const crypto = require('crypto');

// Must match entity-management-service defaults EXACTLY when env not provided
// Entity service uses: 'default-hmac-secret-32-chars-long_______' (with underscores, no truncation)
const DEFAULT_SECRET = 'default-hmac-secret-32-chars-long_______';
let HMAC_SECRET = process.env.API_KEY_HMAC_SECRET || DEFAULT_SECRET;
// Entity service only pads if < 32, does NOT truncate if > 32
if (HMAC_SECRET.length < 32) {
    HMAC_SECRET = HMAC_SECRET.padEnd(32, '0');
}
// Don't truncate - use full string like entity service does

const DEFAULT_ENC = 'default-encryption-key-32-chars-long';
let ENC_SECRET = process.env.API_KEY_ENCRYPTION_KEY || DEFAULT_ENC;
if (ENC_SECRET.length < 32) ENC_SECRET = ENC_SECRET.padEnd(32, '0');
if (ENC_SECRET.length > 32) ENC_SECRET = ENC_SECRET.substring(0, 32);

function computeKeyHash(plainApiKey) {
    const h = crypto.createHmac('sha256', Buffer.from(HMAC_SECRET));
    h.update(plainApiKey, 'utf8');
    return h.digest('hex');
}

function decrypt(encryptedData) {
    const parts = String(encryptedData || '').split(':');
    if (parts.length !== 2) throw new Error('Invalid encrypted data format');
    const iv = Buffer.from(parts[0], 'hex');
    const encrypted = parts[1];
    const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(ENC_SECRET), iv);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
}

module.exports = { computeKeyHash, decrypt };


