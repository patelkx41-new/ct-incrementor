import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // atomic sequence generator

const router = Router();

/** ---------- Helpers ---------- */
function padSeq(n: number, width = 8): string {
  return n.toString().padStart(width, '0');
}

function generateLineItemKey(cartKey: string, index: number): string {
  return `${cartKey}-${index}`;
}

/** ---------- Core logic ---------- */
async function buildCartUpdateActions(payload: any, cart: any): Promise<any[]> {
  const result: any[] = [];

  // CREATE: ensure cart.key exists
  if (payload?.action === 'Create') {
    const seq = await nextCartSeq();
    const cartKey = padSeq(seq, 8);
    result.push({ action: 'setKey', key: cartKey });
    return result;
  }

  // UPDATE
  if (payload?.action === 'Update' || payload?.version) {
    let cartKey = cart.key;
    if (!cartKey) {
      const seq = await nextCartSeq();
      cartKey = padSeq(seq, 8);
      result.push({ action: 'setKey', key: cartKey });
    }

    // Inject keys into incoming addLineItem actions
    const incomingUpdates = payload?.resource?.actions ?? [];
    let counter = (cart.lineItems?.length ?? 0) + 1;

    incomingUpdates.forEach((u: any) => {
      if (u.action === 'addLineItem') {
        result.push({
          ...u,
          key: generateLineItemKey(cartKey!, counter++),
        });
      } else {
        result.push(u);
      }
    });

    // Add custom field for existing lineItems missing a key
    (cart.lineItems ?? []).forEach((li: any, index: number) => {
      if (!li.key) {
        // Ensure the line item has the custom type assigned
        result.push({
          action: 'setLineItemCustomType',
          lineItemId: li.id,
          type: { key: 'line-item-seq-type' }, // must be created in your project
          fields: {
            lineItemSeq: generateLineItemKey(cartKey!, index + 1),
          },
        });
      }
    });
  }

  return result;
}

/** ---------- Route ---------- */
router.post('/', async (req, res) => {
  console.log('--- Cart Extension Request ---');
  console.log('Incoming Payload:', JSON.stringify(req.body, null, 2));

  const payload = req.body;

  if (payload?.resource?.typeId !== 'cart') {
    return res.json({ actions: [] });
  }

  const cartObj = payload?.resource?.obj ?? {};
  const cart = {
    id: cartObj?.id,
    version: cartObj?.version,
    key: cartObj?.key,
    lineItems: cartObj?.lineItems ?? [],
  };

  try {
    const actions = await buildCartUpdateActions(payload, cart);
    console.log('Computed actions:', JSON.stringify(actions, null, 2));
    return res.json({ actions });
  } catch (err: any) {
    console.error('Extension error:', err?.message || err);
    return res.status(500).json({ actions: [], error: err?.message || String(err) });
  }
});

export default router;
