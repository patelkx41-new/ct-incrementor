import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // atomic sequence generator

const router = Router();

/** ---------- Helpers ---------- */
function padSeq(n: number, width = 8): string {
  return n.toString().padStart(width, '0');
}

function getOrCreateLineItemSeq(
    cartKey: string,
    sku: string,
    seqMap: Map<string, number>
): number {
  if (seqMap.has(sku)) {
    console.log(`Reusing existing lineItemSeq=${seqMap.get(sku)} for sku=${sku}`);
    return seqMap.get(sku)!;
  }
  const nextIndex = seqMap.size + 1;
  const seqValue = parseInt(`${cartKey}${nextIndex}`, 10);
  seqMap.set(sku, seqValue);
  console.log(`Generated new lineItemSeq=${seqValue} for sku=${sku}`);
  return seqValue;
}

/** ---------- Core logic ---------- */
async function buildCartUpdateActions(payload: any, cart: any): Promise<any[]> {
  const result: any[] = [];
  console.log(`buildCartUpdateActions invoked with action=${payload?.action}, cartKey=${cart.key}`);

  // CREATE
  if (payload?.action === 'Create') {
    const seq = await nextCartSeq();
    const cartKey = padSeq(seq, 8);
    console.log(`Generated new cartKey=${cartKey} for Create`);
    result.push({ action: 'setKey', key: cartKey });

    const seqMap = new Map<string, number>();
    (cart.lineItems ?? []).forEach((li: any) => {
      const sku = li.sku || li.variant?.sku;
      console.log(`Inspecting initial lineItem id=${li.id}, sku=${sku}, custom=${JSON.stringify(li.custom)}`);
      if (sku && !li.custom?.fields?.lineItemSeq) {
        const seqValue = getOrCreateLineItemSeq(cartKey, sku, seqMap);
        console.log(`Assigning lineItemSeq=${seqValue} to lineItem id=${li.id}`);
        result.push({
          action: 'setLineItemCustomType',
          lineItemId: li.id,
          type: { key: 'line-item-seq-type' },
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
      console.log(`Generated new cartKey=${cartKey} for Update`);
      result.push({ action: 'setKey', key: cartKey });
    }

    // Build SKU → lineItemSeq map
    const seqMap = new Map<string, number>();
    const skuMap = new Map<string, any>();
    (cart.lineItems ?? []).forEach((li: any) => {
      const sku = li.sku || li.variant?.sku;
      if (sku) {
        skuMap.set(sku, li);
        if (li.custom?.fields?.lineItemSeq) {
          seqMap.set(sku, li.custom.fields.lineItemSeq);
          console.log(`Reusing existing lineItemSeq=${li.custom.fields.lineItemSeq} for sku=${sku}`);
        } else {
          const seqValue = getOrCreateLineItemSeq(cartKey!, sku, seqMap);
          console.log(`Assigning new lineItemSeq=${seqValue} to lineItem id=${li.id}`);
          result.push({
            action: 'setLineItemCustomType',
            lineItemId: li.id,
            type: { key: 'line-item-seq-type' },
            fields: { lineItemSeq: seqValue },
          });
        }
      }
    });

    // Inspect incoming update actions
    const incomingUpdates = payload?.resource?.actions ?? [];
    console.log(`Incoming update actions count=${incomingUpdates.length}`);

    incomingUpdates.forEach((u: any, idx: number) => {
      console.log(`Processing incoming action[${idx}]: ${JSON.stringify(u)}`);
      if (u.action === 'addLineItem') {
        const sku = u.sku;
        const existing = skuMap.get(sku);

        if (existing) {
          // Intercept duplicate add → replace with changeLineItemQuantity
          const newQty = existing.quantity + (u.quantity ?? 1);
          console.log(`Duplicate add detected for sku=${sku}. Converting to changeLineItemQuantity. New qty=${newQty}`);
          result.push({
            action: 'changeLineItemQuantity',
            lineItemId: existing.id,
            quantity: newQty
          });
        } else {
          // First time add → attach custom seq
          const seqValue = getOrCreateLineItemSeq(cartKey!, sku, seqMap);
          console.log(`New SKU=${sku}, assigning lineItemSeq=${seqValue}`);
          result.push({
            ...u,
            custom: {
              type: { key: 'line-item-seq-type' },
              fields: { lineItemSeq: seqValue },
            },
          });
        }
      } else {
        console.log(`Forwarding non-addLineItem action: ${u.action}`);
        result.push(u);
      }
    });
  }

  console.log(`Final computed actions count=${result.length}`);
  return result;
}

/** ---------- Route ---------- */
router.post('/', async (req, res) => {
  const start = Date.now();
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
