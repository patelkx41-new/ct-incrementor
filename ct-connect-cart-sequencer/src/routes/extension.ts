
import { Router } from 'express';
import { nextCartSeq, nextLineItemSeq } from './seq.js'; // both backed by Custom Objects (OCC)

const router = Router();

/** Extract addLineItem actions from payload, with backward compatibility */
function getAddLineItemActions(payload: any): any[] {
  // Primary: payload.updates (matches your example)
  const updates = payload?.updates;

  // Backward compatibility: some implementations name it `actions`
  const actions = payload?.actions;

  // Normalize to array (prefer updates if present)
  const list = Array.isArray(updates)
      ? updates
      : Array.isArray(actions)
          ? actions
          : [];

  return list.filter((a: any) => a?.action === 'addLineItem');
}


/**
 * Match the line item created/affected by an addLineItem action.
 * Prefer SKU when available; fallback to productId+variantId.
 */
function findLineItemForAdd(cart: any, add: any) {
  const items = Array.isArray(cart?.lineItems) ? cart.lineItems : [];

  if (add?.sku) {
    return items.find((li: any) => (li.sku || li.variant?.sku) === add.sku);
  }
  if (add?.productId && typeof add?.variantId === 'number') {
    return items.find((li: any) => li.productId === add.productId && li.variant?.id === add.variantId);
  }
  return undefined;
}

/** ---------- Core logic ---------- */
async function buildCartUpdateActions(payload: any, cart: any): Promise<any[]> {
  const result: any[] = [];

  // CREATE: Assign cart key only
  if (payload?.action === 'Create') {
    if (!cart.key) {
      const cartKey = await nextCartSeq();
      result.push({ action: 'setKey', key: cartKey });
    }
    return result;
  }

  // UPDATE: For each addLineItem in request, set custom field "lineItemKey" with incremental value
  if (payload?.action === 'Update' || payload?.version) {
    const addActions = getAddLineItemActions(payload);
    if (addActions.length === 0) return result;

    for (const add of addActions) {
      const li = findLineItemForAdd(cart, add);
      if (!li) continue;

      // If already has the field, skip (idempotent)
      const existing = li?.custom?.fields?.lineItemKey;
      if (existing !== undefined && existing !== null && String(existing).trim() !== '') {
        continue;
      }

      // Ensure line item has correct custom type (optional but recommended)
      // If your system guarantees the type exists already, you can REMOVE this block.
      const currentTypeKey = li?.custom?.type?.key;
      if (currentTypeKey !== 'order-lineitem-custom-type') {
        result.push({
          action: 'setLineItemCustomType',
          lineItemId: li.id,
          type: { key: 'order-lineitem-custom-type' },
          fields: li?.custom?.fields ?? {}
        });
      }

      // Generate incremental key (from Custom Object sequence)
      const liKey = await nextLineItemSeq(); // global or per-cart sequence - your choice

      // Set the custom field
      result.push({
        action: 'setLineItemCustomField',
        lineItemId: li.id,
        name: 'lineItemSeq',
        value: liKey,
      });
    }
  }

  return result;
}

/** ---------- Route ---------- */
router.post('/', async (req, res) => {
  const start = Date.now();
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
    const duration = Date.now() - start;

    return res.json({ actions });
  } catch (err: any) {
    // Extensions should return structured errors (not 500) to the platform
    return res.status(200).json({
      errors: [{ code: 'ExtensionBadRequest', message: err?.message || String(err) }],
    });
  }
});

export default router;