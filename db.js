const mongoose = require('mongoose');
const helper = require('./helper');

const config = helper.getConfig();

// Match entity-management-service Mongoose settings
mongoose.set('strictQuery', false);

async function connect() {
    // Use EXACT same environment variables as entity-management-service
    // Entity service uses: env.MONGODB_ADDRESS, env.MONGODB_DATABASE, env.NOSQL_USER, env.NOSQL_PASSWORD
    const address = process.env.MONGODB_ADDRESS;
    const database = process.env.MONGODB_DATABASE;
    const user = process.env.NOSQL_USER;
    const password = process.env.NOSQL_PASSWORD;

    // Fallback to config.json if env vars not set
    const mongoUrl = process.env.MONGO_URL || config.mongoUrl;

    try {
        if (address && database) {
            // Match entity-management-service exactly: pass user/pass in options
            const options = {
                dbName: database,
                writeConcern: {
                    w: 'majority',
                    wtimeout: 5000,
                    j: true,
                },
            };

            // Check if credentials are embedded in connection string or passed separately
            const hasCredentialsInUrl = address.includes('@') && address.includes('://') && address.split('://')[1].includes('@');

            // If connection string has credentials, Mongoose will use them automatically
            // But entity-management-service also passes user/pass in options separately
            // From MongoDB.ts line 127-129: user: CONFIG.mongo.user, pass: CONFIG.mongo.password, authSource: 'admin'
            if (hasCredentialsInUrl) {
                console.log(`[DB] Connection string contains embedded credentials`);
                // Still set authSource even if credentials are in URL
                options.authSource = 'admin';
            } else if (user && password) {
                options.user = user;
                options.pass = password;
                options.authSource = 'admin';
                console.log(`[DB] Using authentication from env vars: user=${user}, authSource=admin`);
            } else {
                console.log(`[DB] No authentication credentials`);
            }

            console.log(`[DB] Connecting: address=${address.replace(/:[^:@]+@/, ':****@')}, dbName=${database}`);

            // Connect using same method as entity-management-service
            await new Promise((resolve, reject) => {
                mongoose.connect(address, options, (error) => {
                    if (error || mongoose.connection.readyState !== 1) {
                        console.error('[DB] Connection error:', error);
                        reject(error || new Error('Connection not established'));
                        return;
                    }
                    resolve();
                });
            });

            const conn = mongoose.connection;

            // Add connection event handlers like entity service
            conn.on('error', (error) => {
                console.error('[DB] MongoDB connection error:', error);
            });

            conn.once('open', () => {
                console.log('[DB] MongoDB database connection has been opened');
            });

            conn.on('connected', () => {
                console.log('[DB] MongoDB database connection established');
            });

            conn.on('disconnected', () => {
                console.error('[DB] MongoDB database connection closed');
            });

            console.log(`[DB] Connected to MongoDB address=${address}`);
            console.log(`[DB] Database name: ${conn.db.databaseName}`);
            console.log(`[DB] Ready state: ${conn.readyState} (1=connected, 0=disconnected)`);

            // Verify we're connected to the right database by listing ALL databases
            const adminDb = conn.db.admin();
            const dbList = await adminDb.listDatabases();
            console.log(`[DB] Available databases:`, dbList.databases.map(d => `${d.name} (${(d.sizeOnDisk / 1024 / 1024).toFixed(2)}MB)`).join(', '));

            const currentDbInfo = dbList.databases.find(d => d.name.toLowerCase() === database.toLowerCase());
            if (!currentDbInfo) {
                console.error(`[DB] WARNING: Database "${database}" not found in MongoDB server!`);
                console.error(`[DB] Available databases: ${dbList.databases.map(d => d.name).join(', ')}`);
                console.error(`[DB] Make sure MONGODB_DATABASE matches the entity-management-service database name`);
            } else {
                console.log(`[DB] Verified database "${currentDbInfo.name}" exists (case: ${currentDbInfo.name === database ? 'match' : 'mismatch'})`);
            }

            // Verify we can access the api_keys collection (should show 40 documents as per MongoDB Compass)
            const collections = await conn.db.listCollections().toArray();
            console.log(`[DB] Available collections (${collections.length}):`, collections.map(c => c.name).join(', '));
            const hasApiKeys = collections.some(c => c.name === 'api_keys');
            console.log(`[DB] Collection 'api_keys' exists: ${hasApiKeys}`);
            if (hasApiKeys) {
                const count = await conn.db.collection('api_keys').countDocuments({});
                console.log(`[DB] Total documents in api_keys: ${count} (expected: 40)`);
                const nonDeletedCount = await conn.db.collection('api_keys').countDocuments({ isDeleted: false });
                console.log(`[DB] Non-deleted documents: ${nonDeletedCount}`);
                const withHash = await conn.db.collection('api_keys').countDocuments({ keyHash: { $exists: true } });
                console.log(`[DB] Documents with keyHash field: ${withHash}`);

                // Test: Try to find a document with a known pattern
                if (withHash > 0) {
                    const sample = await conn.db.collection('api_keys').findOne({ keyHash: { $exists: true } });
                    if (sample) {
                        console.log(`[DB] Sample keyHash from DB: ${sample.keyHash ? sample.keyHash.substring(0, 16) + '...' : 'null'}`);
                        console.log(`[DB] Sample keyHash length: ${sample.keyHash ? sample.keyHash.length : 'N/A'}`);
                        console.log(`[DB] Sample isDeleted: ${sample.isDeleted}`);
                    }
                }
            } else {
                console.error(`[DB] ERROR: Collection 'api_keys' not found! Check database name.`);
            }

            return mongoose;
        }
        if (mongoUrl) {
            await mongoose.connect(mongoUrl);
            const conn = mongoose.connection;
            console.log('[DB] Connected to MongoDB via MONGO_URL', mongoUrl);
            console.log(`[DB] Database name: ${conn.db.databaseName}`);
            return mongoose;
        }
        console.warn('[DB] No Mongo configuration provided; skipping Mongo connection');
        return null;
    } catch (err) {
        console.error('[DB] Mongo connection error:', err.message);
        throw err;
    }
}

module.exports = { connect };


