import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // atomic sequence generator

const router = Router();

/** ---------- Helpers ---------- */
function padSeq(n: number, width = 8): string {
  return n.toString().padStart(width, '0');
}

/**
 * Generate a numeric sequence per SKU.
 * Concatenate cartKey + occurrence count for this SKU.
 */
function generateLineItemSeq(cartKey: string, sku: string, cart: any): number {
  const existingCount = (cart.lineItems ?? []).filter(
      (li: any) => li.variant?.sku === sku
  ).length;
  return parseInt(`${cartKey}${existingCount + 1}`, 10);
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

    // Inject numeric identifiers into incoming addLineItem actions
    const incomingUpdates = payload?.resource?.actions ?? [];

    incomingUpdates.forEach((u: any) => {
      if (u.action === 'addLineItem') {
        const seqValue = generateLineItemSeq(cartKey!, u.sku, cart);

        result.push({
          ...u,
          // skip lineItem.key so commercetools merges quantities
          custom: {
            type: { key: 'line-item-seq-type' },
            fields: {
              lineItemSeq: seqValue,
            },
          },
        });
      } else {
        result.push(u);
      }
    });

    // Add numeric custom field for existing lineItems missing a key
    (cart.lineItems ?? []).forEach((li: any, index: number) => {
      if (!li.key && !li.custom?.fields?.lineItemSeq) {
        const seqValue = generateLineItemSeq(cartKey!, li.variant?.sku, cart);
        result.push({
          action: 'setLineItemCustomType',
          lineItemId: li.id,
          type: { key: 'line-item-seq-type' }, // must exist in your project
          fields: {
            lineItemSeq: seqValue,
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
