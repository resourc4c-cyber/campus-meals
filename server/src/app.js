'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const config = require('./config/env');
const mw = require('./middleware');
const { createRouter } = require('./routes/helpers');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.VERCEL ? 1 : 'loopback');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'"],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        // Only force HTTPS sub-requests when the site is actually served over HTTPS; otherwise
        // a phone opening http://<lan-ip>:4000 would get a blank page.
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: config.cookieSecure ? undefined : false,
  }));
  app.use(express.json({ limit: '400kb' }));
  app.use(cookieParser());
  app.use(mw.clock);

  const api = createRouter();
  api.use(rateLimit({
    windowMs: 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down and try again.' } }),
  }));
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(mw.organizationContext);
  api.use(mw.authenticate);
  api.use(mw.csrf);
  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.use('/auth', require('./routes/auth'));
  api.use('/platform', require('./routes/platform'));
  api.use('/admin', require('./routes/admin'));
  api.use('/staff', require('./routes/staff'));
  api.use('/me', require('./routes/me'));
  api.use(mw.notFoundApi);
  app.use('/api', api);

  // Serve the built React app (npm run build) from the same origin.
  const dist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: config.isProd ? '7d' : 0 }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(mw.errorHandler);
  return app;
}

module.exports = { createApp };
