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
    return seqMap.get(sku)!;
  }
  const nextIndex = seqMap.size + 1;
  const seqValue = parseInt(`${cartKey}${nextIndex}`, 10);
  seqMap.set(sku, seqValue);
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
    result.push({ action: 'setKey', key: cartKey });

    const seqMap = new Map<string, number>();
    (cart.lineItems ?? []).forEach((li: any) => {
      const sku = li.sku || li.variant?.sku;
      if (sku) {
        const seqValue = getOrCreateLineItemSeq(cartKey, sku, seqMap);
        const currentTypeKey = li?.custom?.type?.key;
        console.log(`currentTypeKey2=${currentTypeKey}`);
        if (currentTypeKey === 'order-lineitem-custom-type') {
          result.push({
            action: 'setLineItemCustomField',
            lineItemId: li.id,
            name: 'lineItemSeq',
            value: seqValue,
          });
        } else {
          result.push({
            action: 'setLineItemCustomType',
            lineItemId: li.id,
            type: {key: 'order-lineitem-custom-type'},
            fields: { lineItemSeq: seqValue }
          });
        }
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

    const seqMap = new Map<string, number>();
    const skuMap = new Map<string, any>();

    // Walk current line items
    (cart.lineItems ?? []).forEach((li: any) => {
      const sku = li.sku || li.variant?.sku;
      if (!sku) return;

      if (skuMap.has(sku)) {
        // Duplicate SKU → collapse into canonical
        const existing = skuMap.get(sku);
        const newQty = existing.quantity + li.quantity;

        // Update canonical quantity
        result.push({
          action: 'changeLineItemQuantity',
          lineItemId: existing.id,
          quantity: newQty,
        });

        // Remove duplicate line item
        result.push({
          action: 'removeLineItem',
          lineItemId: li.id,
        });
      } else {
        // First time SKU → ensure sequence
        const seqValue = getOrCreateLineItemSeq(cartKey!, sku, seqMap);
        const currentTypeKey = li?.custom?.type?.key;
        console.log(`currentTypeKey3=${currentTypeKey}`);

        if (currentTypeKey === 'order-lineitem-custom-type') {
          result.push({
            action: 'setLineItemCustomField',
            lineItemId: li.id,
            name: 'lineItemSeq',
            value: seqValue,
          });
        } else {
          result.push({
            action: 'setLineItemCustomType',
            lineItemId: li.id,
            type: {key: 'order-lineitem-custom-type'},
            fields: li?.custom?.fields ?? {}
          });
        }
        skuMap.set(sku, li);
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
