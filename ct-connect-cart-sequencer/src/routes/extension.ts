
// src/routes/extension.ts
import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // your atomic sequence function

const router = Router();

/** ---------- Simple console logger middleware ---------- */
router.use((req, _res, next) => {
  const start = Date.now();
  // Basic correlation id – use request header if present else generate
  const correlationId =
      (req.headers['x-correlation-id'] as string) ||
      `cid-${Math.random().toString(36).slice(2, 10)}`;

  // Pick a few headers to log; mask any secrets if needed
  const headersToLog = {
    'content-type': req.headers['content-type'],
    'x-correlation-id': req.headers['x-correlation-id'],
    'user-agent': req.headers['user-agent'],
  };

  console.log(
      `[${new Date().toISOString()}] [${correlationId}] >> ${req.method} ${req.originalUrl}`
  );
  console.log(`[${correlationId}] headers:`, headersToLog);

  // Body is already parsed by express.json(); if you need raw, add a raw parser earlier.
  try {
    console.log(`[${correlationId}] body:`, JSON.stringify(req.body, null, 2));
  } catch {
    console.log(`[${correlationId}] body: <unserializable>`);
  }

  // Attach to request for downstream logs
  (req as any)._log = { start, correlationId };
  next();
});

/** ---------- Types (kept minimal) ---------- */
type AddLineItemAction = {
  action: 'addLineItem';
  productId?: string;
  variantId?: number;
  sku?: string;
  quantity?: number;
  key?: string;
};
type GenericUpdateAction = AddLineItemAction | { action: string; [k: string]: any };

interface ExtensionPayload {
  action?: 'Create' | 'Update';
  updates?: GenericUpdateAction[];
}
interface LineItem {
  id: string;
  key?: string;
}
interface Cart {
  id: string;
  version: number;
  key?: string;
  lineItems?: LineItem[];
}

/** ---------- Helpers ---------- */
function padSeq(n: number, width = 8): string {
  return n.toString().padStart(width, '0');
}
function deriveLineItemKey(cartKey: string, position: number): string {
  return `${cartKey}${position}`;
}

/** ---------- Core logic (always inject key on addLineItem) ---------- */
async function buildCartUpdateActions(
    payload: ExtensionPayload,
    cart: Cart,
    nextCartSeqFn: () => Promise<number>
): Promise<GenericUpdateAction[]> {
  const result: GenericUpdateAction[] = [];


// Log the entire incoming payload
  console.log('Incoming Payload:', JSON.stringify(payload, null, 2));

  if (payload?.action === 'Create') {
    console.log('in Create action');
    const seq = await nextCartSeqFn();
    const cartKey = padSeq(seq, 8);
    result.push({ action: 'setKey', key: cartKey });
    return result;
  }

  if (payload?.action === 'Update') {
    console.log('in Update action');
    const updates = Array.isArray(payload?.updates) ? payload.updates : [];
    const currentCount = cart.lineItems?.length ?? 0;

    // Ensure cart.key exists; if not, set it first
    let keyForDerivation = cart.key;
    if (!keyForDerivation) {
      const seq = await nextCartSeqFn();
      keyForDerivation = padSeq(seq, 8);
      result.push({ action: 'setKey', key: keyForDerivation });
    }

    let addOffset = 0;
    const mutatedUpdates = updates.map((u) => {
      if (u.action === 'addLineItem') {
        const add = u as AddLineItemAction;
        const position = currentCount + addOffset + 1;
        add.key = deriveLineItemKey(keyForDerivation!, position);
        addOffset += 1;
        return add;
      }
      return u;
    });

    result.push(...mutatedUpdates);
  }

  return result;
}

/** ---------- Route ---------- */
router.post('/', async (req, res) => {
  const { correlationId, start } = (req as any)._log ?? {
    correlationId: 'cid-unknown',
    start: Date.now(),
  };

  const payload = req.body;

  // Only handle carts
  if (payload?.resource?.typeId !== 'cart') {
    console.log(`[${correlationId}] resource not a cart. Returning empty actions.`);
    const status = 200;
    console.log(
        `[${correlationId}] << ${status} in ${Date.now() - start}ms actions: []`
    );
    return res.status(status).json({ actions: [] });
  }

  const cart: Cart = {
    id: payload?.resource?.obj?.id,
    version: payload?.resource?.obj?.version,
    key: payload?.resource?.obj?.key,
    lineItems:
        payload?.resource?.obj?.lineItems?.map((li: any) => ({
          id: li.id,
          key: li.key,
        })) ?? [],
  };

  const extPayload: ExtensionPayload = {
    action: payload?.action,
    updates: payload?.updates,
  };

  console.log(`[${correlationId}] cart snapshot:`, {
    id: cart.id,
    version: cart.version,
    key: cart.key,
    lineItemsCount: cart.lineItems?.length ?? 0,
  });
  console.log(`[${correlationId}] incoming updates:`, extPayload.updates);

  try {
    const actions = await buildCartUpdateActions(extPayload, cart, nextCartSeq);

    // Log computed actions before returning
    console.log(
        `[${correlationId}] computed actions:`,
        JSON.stringify(actions, null, 2)
    );

    const status = 200;
    console.log(
        `[${correlationId}] << ${status} in ${Date.now() - start}ms`
    );
    return res.status(status).json({ actions });
  } catch (err: any) {
    const status = 500;
    console.error(
        `[${correlationId}] ERROR << ${status} in ${Date.now() - start}ms:`,
        err?.message || err
    );
    return res.status(status).json({
      message: 'Extension failed',
      error: err?.message || String(err),
      actions: [],
    });
  }
});

export default router;
