import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // atomic sequence generator

const router = Router();

/** ---------- Helpers ---------- */
function padSeq(n: number, width = 8): string {
  return n.toString().padStart(width, '0');
}

/**
 * Maintain a mapping of SKU → lineItemSeq.
 * If SKU already has a sequence, reuse it.
 * Otherwise assign a new one based on how many SKUs we’ve seen.
 */
function getOrCreateLineItemSeq(
    cartKey: string,
    sku: string,
    seqMap: Map<string, number>
): number {
  if (seqMap.has(sku)) {
    return seqMap.get(sku)!; // reuse existing seq for same SKU
  }
  const nextIndex = seqMap.size + 1;
  const seqValue = parseInt(`${cartKey}${nextIndex}`, 10);
  seqMap.set(sku, seqValue);
  return seqValue;
}

/** ---------- Core logic ---------- */
async function buildCartUpdateActions(payload: any, cart: any): Promise<any[]> {
  const result: any[] = [];

  // CREATE: ensure cart.key exists and assign lineItemSeq to initial line items
  if (payload?.action === 'Create') {
    const seq = await nextCartSeq();
    const cartKey = padSeq(seq, 8);
    result.push({ action: 'setKey', key: cartKey });

    const seqMap = new Map<string, number>();
    (cart.lineItems ?? []).forEach((li: any) => {
      const sku = li.sku || li.variant?.sku;
      if (sku && !li.custom?.fields?.lineItemSeq) {
        const seqValue = getOrCreateLineItemSeq(cartKey, sku, seqMap);
        result.push({
          action: 'setLineItemCustomType',
          lineItemId: li.id,
          type: { key: 'line-item-seq-type' }, // must exist in your project
          fields: { lineItemSeq: seqValue },
        });
      }
    });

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

    // Build a SKU → lineItemSeq map from existing line items
    const seqMap = new Map<string, number>();
    (cart.lineItems ?? []).forEach((li: any) => {
      const sku = li.sku || li.variant?.sku;
      if (sku) {
        if (li.custom?.fields?.lineItemSeq) {
          seqMap.set(sku, li.custom.fields.lineItemSeq);
        } else {
          // Assign if missing
          const seqValue = getOrCreateLineItemSeq(cartKey!, sku, seqMap);
          result.push({
            action: 'setLineItemCustomType',
            lineItemId: li.id,
            type: { key: 'line-item-seq-type' },
            fields: { lineItemSeq: seqValue },
          });
        }
      }
    });

    // Inject numeric identifiers into incoming addLineItem actions
    const incomingUpdates = payload?.resource?.actions ?? [];
    incomingUpdates.forEach((u: any) => {
      if (u.action === 'addLineItem') {
        const sku = u.sku;
        const existingSeq = seqMap.get(sku);

        if (existingSeq) {
          // SKU already has a lineItemSeq → omit custom so commercetools merges
          result.push({ ...u });
        } else {
          // New SKU → assign custom
          const seqValue = getOrCreateLineItemSeq(cartKey!, sku, seqMap);
          result.push({
            ...u,
            custom: {
              type: { key: 'line-item-seq-type' },
              fields: { lineItemSeq: seqValue },
            },
          });
        }
      } else {
        result.push(u);
      }
    });
  }

  return result;
}

/** ---------- Route ---------- */
router.post('/', async (req, res) => {
  const start = Date.now(); // start timer

  console.log('--- Cart Extension Request ---');
  console.log('Incoming Payload:', JSON.stringify(req.body, null, 2));

  const payload = req.body;

  if (payload?.resource?.typeId !== 'cart') {
    const duration = Date.now() - start;
    console.log(`Extension finished in ${duration} ms (non-cart request)`);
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
    const duration = Date.now() - start;

    console.log('Computed actions:', JSON.stringify(actions, null, 2));
    console.log(`Extension finished in ${duration} ms`);

    // Warn if close to timeout
    if (duration > 1500) {
      console.warn(`⚠️ Extension execution time ${duration} ms is close to timeout limit (2000 ms)`);
    }

    return res.json({ actions });
  } catch (err: any) {
    const duration = Date.now() - start;
    console.error(`Extension error after ${duration} ms:`, err?.message || err);
    return res.status(500).json({ actions: [], error: err?.message || String(err) });
  }
});

export default router;
