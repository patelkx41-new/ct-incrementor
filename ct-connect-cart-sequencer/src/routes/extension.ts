import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // atomic sequence generator (DB/Redis/customObjects)

const router = Router();

/** ---------- Types ---------- */
type AddLineItemAction = {
  action: 'addLineItem';
  sku?: string;
  productId?: string;
  variantId?: number;
  quantity?: number;
  key?: string; // we inject this
};

type GenericUpdateAction =
    | AddLineItemAction
    | { action: string; [k: string]: any };

interface ExtensionPayload {
  action?: 'Create' | 'Update';
  updates?: GenericUpdateAction[];
  actions?: GenericUpdateAction[];
  resource?: {
    typeId?: string;
    obj?: any;
    updates?: GenericUpdateAction[];
    actions?: GenericUpdateAction[];
  };
  version?: number;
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

function generateLineItemKey(cartKey: string, sku?: string): string {
  console.log('generateLineItemKey');

  // Example: CARTKEY-SKU-<timestamp>
  return sku ? `${sku}` : `Test`;
}


function findIncomingUpdates(payload: ExtensionPayload, reqBody: any): GenericUpdateAction[] {
  // Log the full payload for debugging
  console.log('[findIncomingUpdates] Full payload:', JSON.stringify(payload, null, 2));

  const candidates: (GenericUpdateAction[] | undefined)[] = [
    payload?.updates,
    payload?.actions,
    payload?.resource?.updates,
    payload?.resource?.actions,
    Array.isArray(reqBody?.actions) ? reqBody.actions : undefined,
  ];

  for (const [index, c] of candidates.entries()) {
    if (Array.isArray(c)) {
      console.log(`[findIncomingUpdates] Selected candidate index ${index}`);
      console.log(`[findIncomingUpdates] Updates:`, JSON.stringify(c, null, 2));
      return c;
    }
  }

  console.log('[findIncomingUpdates] No updates found in payload or reqBody');
  return [];
}



/** ---------- Core logic ---------- */
async function buildCartUpdateActions(
    payload: ExtensionPayload,
    cart: Cart,
    nextCartSeqFn: () => Promise<number>
): Promise<GenericUpdateAction[]> {
  const result: GenericUpdateAction[] = [];

  // CREATE: ensure cart.key exists
  if (payload?.action === 'Create') {
    console.log('Create 75');
    const seq = await nextCartSeqFn();
    const cartKey = padSeq(seq, 8);
    result.push({ action: 'setKey', key: cartKey });
    return result;
  }

  // UPDATE (or direct body with version)
  if (payload?.action === 'Update' || payload?.version) {
    console.log('Update 83');
    const incomingUpdates = findIncomingUpdates(payload, payload);
    console.log('Update 84');

    // Ensure cart.key exists; if missing, set it first
    let cartKey = cart.key;
    console.log('cartKey:'+cartKey+'85');

    if (!cartKey) {
      const seq = await nextCartSeqFn();
      cartKey = padSeq(seq, 8);
      result.push({ action: 'setKey', key: cartKey });
    }
    console.log('86');

    const mutatedUpdates = incomingUpdates.map((u) => {
      if (u.action === 'addLineItem') {
        console.log('addLineItem 95');
        return {
          ...u,
          key: generateLineItemKey(cartKey!, u.sku),
        };
      }
      return u;
    });

    console.log('117');


    result.push(...mutatedUpdates);
  }

  return result;
}

/** ---------- Route ---------- */
router.post('/', async (req, res) => {
  console.log('--- Cart Extension Request ---');
  console.log('Time:', new Date().toISOString());
  console.log('Headers:', {
    'content-type': req.headers['content-type'],
    'user-agent': req.headers['user-agent'],
    'x-correlation-id': req.headers['x-correlation-id'],
  });

  const payload: ExtensionPayload = req.body;

  // Only handle cart resource
  const typeId = payload?.resource?.typeId;
  if (typeId !== 'cart') {
    return res.json({ actions: [] });
  }

  const cartObj = payload?.resource?.obj ?? {};
  const cart: Cart = {
    id: cartObj?.id,
    version: cartObj?.version,
    key: cartObj?.key,
    lineItems: (cartObj?.lineItems ?? []).map((li: any) => ({
      id: li.id, key: li.key,
    })),
  };

  try {
    const actions = await buildCartUpdateActions(payload, cart, nextCartSeq);
    return res.json({ actions });
  } catch (err: any) {
    console.error('Extension error:', err?.message || err);
    return res.status(500).json({ actions: [], error: err?.message || String(err) });
  }
});

export default router;
