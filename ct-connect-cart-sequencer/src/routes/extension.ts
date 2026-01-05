
// src/routes/extension.ts
import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // atomic sequence (DB/Redis or similar)

const router = Router();

/** ---------- Minimal types for clarity ---------- */
type AddLineItemAction = {
  action: 'addLineItem';
  sku?: string;
  productId?: string;
  variantId?: number;
  quantity?: number;
  key?: string; // we inject this
};
type GenericUpdateAction = AddLineItemAction | { action: string; [k: string]: any };

interface ExtensionPayload {
  action?: 'Create' | 'Update';
  // Note: some environments pass 'updates', others pass 'actions'.
  updates?: GenericUpdateAction[];
  actions?: GenericUpdateAction[];
  resource?: {
    typeId?: string;
    obj?: any;
  };
}
interface LineItem { id: string; key?: string; }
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

/** ---------- Core logic (inject keys into every addLineItem) ---------- */
async function buildCartUpdateActions(
    payload: ExtensionPayload,
    cart: Cart,
    nextCartSeqFn: () => Promise<number>
): Promise<GenericUpdateAction[]> {
  const result: GenericUpdateAction[] = [];

  if (payload?.action === 'Create') {
    // Ensure cart.key is set at creation so keys can be derived later
    const seq = await nextCartSeqFn();
    const cartKey = padSeq(seq, 8);
    result.push({ action: 'setKey', key: cartKey });
    return result;
  }

  if (payload?.action === 'Update') {
    // Normalize incoming update array: prefer 'updates'; else use 'actions'
    const incomingUpdates: GenericUpdateAction[] =
        Array.isArray(payload?.updates) ? payload.updates :
            Array.isArray(payload?.actions) ? payload.actions : [];

    const currentCount = cart.lineItems?.length ?? 0;

    // Ensure cart.key exists; if missing, set it first
    let keyForDerivation = cart.key;
    if (!keyForDerivation) {
      const seq = await nextCartSeqFn();
      keyForDerivation = padSeq(seq, 8);
      result.push({ action: 'setKey', key: keyForDerivation });
    }

    let addOffset = 0;
    const mutatedUpdates = incomingUpdates.map((u) => {
      if (u.action === 'addLineItem') {
        const add = u as AddLineItemAction;
        // Since customers never send keys, we always set one
        const position = currentCount + addOffset + 1; // stable within this update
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

/** ---------- Route with simple console logger ---------- */
router.post('/', async (req, res) => {
  // Basic request info (safe headers only)
  console.log('--- Cart Extension Request ---');
  console.log('Time:', new Date().toISOString());
  console.log('Method:', req.method, 'URL:', req.originalUrl);
  console.log('Headers:', {
    'content-type': req.headers['content-type'],
    'user-agent': req.headers['user-agent'],
    'x-correlation-id': req.headers['x-correlation-id'],
  });

  // Pretty-print the full payload once
  try {
    console.log('Incoming Payload:', JSON.stringify(req.body, null, 2));
  } catch {
    console.log('Incoming Payload: <unserializable>');
  }

  const payload: ExtensionPayload = req.body;

  // Only handle cart resource
  const typeId = payload?.resource?.typeId;
  if (typeId !== 'cart') {
    console.log('Not a cart resource; returning empty actions.');
    console.log('--- Cart Extension Response ---');
    console.log('actions: []');
    return res.json({ actions: [] });
  }

  // Snapshot cart info
  const cartObj = payload?.resource?.obj ?? {};
  const cart: Cart = {
    id: cartObj?.id,
    version: cartObj?.version,
    key: cartObj?.key,
    lineItems: (cartObj?.lineItems ?? []).map((li: any) => ({
      id: li.id, key: li.key,
    })),
  };

  console.log('Cart Snapshot:', {
    id: cart.id, version: cart.version, key: cart.key,
    lineItemsCount: cart.lineItems?.length ?? 0,
  });

  // Normalize and log updates/actions before processing
  const normalizedUpdates: GenericUpdateAction[] =
      Array.isArray(payload?.updates) ? payload.updates :
          Array.isArray(payload?.actions) ? payload.actions : [];
  console.log('Normalized updates:', JSON.stringify(normalizedUpdates, null, 2));

  try {
    const actions = await buildCartUpdateActions(payload, cart, nextCartSeq);

    // Log computed actions
    console.log('Computed actions:', JSON.stringify(actions, null, 2));
    console.log('--- Cart Extension Response ---');

    return res.json({ actions });
  } catch (err: any) {
    console.error('Extension error:', err?.message || err);
    return res.status(500).json({ actions: [], error: err?.message || String(err) });
  }
});

export default router;