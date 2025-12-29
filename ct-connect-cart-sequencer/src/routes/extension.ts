
// src/routes/extension.ts
import { Router } from 'express';
import { nextCartSeq, nextLineItemSeq } from './seq.js';
import { setCartKeyAction, ensureLineItemType, setLineItemSeq } from '../lib/actions.js';

const router = Router();

/**
 * Expected payload shape (simplified):
 * {
 *   action: "Create" | "Update",
 *   resource: { typeId: "cart", obj: Cart },
 *   updates?: [{ action: "addLineItem", ... }, ...] // optional, CT includes update actions in extension payload context
 * }
 * NOTE: Exact shape may vary; CT supplies the resource snapshot in `resource.obj`
 */
router.post('/', async (req, res) => {
  const payload = req.body;
  const resultActions: any[] = [];

  // Guard: only handle carts
  if (payload?.resource?.typeId !== 'cart') {
    return res.json({ actions: [] });
  }

  const cart = payload?.resource?.obj;

  // A) Cart Create -> set a unique key
  if (payload?.action === 'Create') {
    const seq = await nextCartSeq();
    const key = `C-${seq.toString().padStart(6, '0')}`;
    resultActions.push(setCartKeyAction(key));
  }

  // B) Cart Update with addLineItem -> assign lineItemSeq
  if (payload?.action === 'Update') {
    const requestedAdds = Array.isArray(payload?.updates)
        ? payload.updates.filter((a: any) => a?.action === 'addLineItem')
        : [];

    if (requestedAdds.length > 0 && cart?.lineItems?.length) {
      // Type reference for our LineItem custom field
      const typeRef = { typeId: 'type', key: 'line-item-seq-type' };

      // For each line item lacking the field, stamp sequence
      // (CT merges items by rules incl. lineItemKey & SKU etc.)
      for (const li of cart.lineItems) {
        const hasSeq = li?.custom?.fields?.lineItemSeq !== undefined;
        if (!hasSeq) {
          const idOrKey = li.key ? { lineItemKey: li.key } : { lineItemId: li.id };
          resultActions.push(ensureLineItemType(idOrKey, typeRef));

          // per-cart increasing number
          const nextSeq = await nextLineItemSeq(cart.id);
          resultActions.push(setLineItemSeq(idOrKey, nextSeq));
        }
      }
    }
  }

  // Return actions to CT (it will apply before persisting)
  return res.json({ actions: resultActions });
});

export default router;
