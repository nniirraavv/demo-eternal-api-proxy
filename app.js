const express = require('express');
const dotenv = require('dotenv');
const cookieParser = require('cookie-parser');
const bodyParser = require('body-parser');
const helper = require('./helper');

dotenv.config();

const config = helper.getConfig();
const port = process.env.PORT || config.port || 3000;

const api = require('./routes/api');
const db = require('./db');

const app = express();

app.use(cookieParser());
// Note: We do NOT parse bodies here because http-proxy-middleware needs access to the raw request stream
// The proxy will forward the body as-is to the backend service
// The backend service will parse the body using its own body-parser middleware

// API router mounted at /api
app.use('/api', api);

db.connect()
    .then(() => {
        app.listen(port, () => {
            console.log('External API proxy listening on port ' + port);
        });
    })
    .catch(() => {
        // Still start the proxy even if DB is not available
        app.listen(port, () => {
            console.log('External API proxy (no DB) listening on port ' + port);
        });
    });


