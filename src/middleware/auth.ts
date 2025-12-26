
// src/middleware/auth.ts
import { Request, Response, NextFunction } from 'express';

const shared = process.env.EXTENSION_SHARED_SECRET;

export function verifyExtensionAuth(req: Request, res: Response, next: NextFunction) {
    try {
        const auth = req.headers['authorization'] || '';
        const expected = `Bearer ${shared}`;
        if (!shared || auth !== expected) {
            return res.status(401).json({ message: 'Unauthorized extension call' });
        }
        next();
    } catch {
        return res.status(401).json({ message: 'Unauthorized extension call' });
    }
}
