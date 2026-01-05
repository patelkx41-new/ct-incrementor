
// src/index.ts
import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { verifyExtensionAuth } from './middleware/auth.js';
import extensionRouter from './routes/extension.js';

const app = express();

// Security headers
app.use(helmet({ crossOriginResourcePolicy: false }));
// Body parsing
app.use(express.json({ limit: '256kb' }));
// Basic logging (disable in prod if needed)
app.use(morgan('combined'));

app.use(express.json()); // IMPORTANT: must be before mounting the route

// Verify Extension calls (shared secret in Authorization header)
app.use('/extension', verifyExtensionAuth, extensionRouter);

// Healthcheck
app.get('/health', (_req, res) => res.json({ ok: true }));

const port = Number(process.env.PORT || 8080);
app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`CT Connect app listening on :${port}`);
});
