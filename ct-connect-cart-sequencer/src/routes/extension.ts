
// src/routes/extension.ts
import { Router } from 'express';
import { nextCartSeq } from './seq.js'; // must be atomic (DB sequence / Redis INCR)

const router = Router();

/** Types kept minimal for clarity. Extend as needed. */
type AddLineItemAction = {
  action: 'addLineItem';
  productId?: string;
  variantId?: number;
  sku?: string;
  quantity?: number;
  key?: string; // we'll set this (clients never send it)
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

/** Pads numeric sequence to fixed width (default 8). */
function padSeq(n: number, width = 8): string {
  return n.toString().padStart(width, '0');
}

/** cart.key + 1-based position => deterministic line item key */
function deriveLineItemKey(cartKey: string, position: number): string {
  return `${cartKey}${position}`;
}

/** Core logic */
async function buildCartUpdateActions(
    payload: ExtensionPayload,
    cart: Cart,
    nextCartSeqFn: () => Promise<number>
): Promise<GenericUpdateAction[]> {
  const actions: GenericUpdateAction[] = [];

  if (payload?.action === 'Create') {
    // Always set cart.key at creation so we can derive line item keys later
    const seq = await nextCartSeqFn();
    const cartKey = padSeq(seq, 8);
    actions.push({ action: 'setKey', key: cartKey });
    return actions;
  }

  if (payload?.action === 'Update') {
    const updates = Array.isArray(payload?.updates) ? payload.updates : [];
    const cartKey = cart.key;

    // If cart.key is missing (e.g., cart was created outside extension), set it now.
    // This ensures we can derive deterministic keys for adds.
    if (!cartKey) {
      const seq = await nextCartSeqFn();
      const newKey = padSeq(seq, 8);
      actions.push({ action: 'setKey', key: newKey });
    }

    const keyForDerivation = cartKey ?? (actions.find(a => a.action === 'setKey') as any)?.key ?? '';
    const currentCount = cart.lineItems?.length ?? 0;

    // Inject key for every addLineItem (clients never send keys)
    let addOffset = 0;
    const mutatedUpdates = updates.map((u) => {
      if (u.action === 'addLineItem') {
        const add = u as AddLineItemAction;
        const position = currentCount + addOffset + 1;
        add.key = deriveLineItemKey(keyForDerivation, position);
        addOffset += 1;
        return add;
      }
      return u;
    });

    actions.push(...mutatedUpdates);
    return actions;
  }

  return actions;
}

/** Express route */
router.post('/', async (req, res) => {
  const payload = req.body;

  // Only handle carts
  if (payload?.resource?.typeId !== 'cart') {
    return res.json({ actions: [] });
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

  const actions = await buildCartUpdateActions(extPayload, cart, nextCartSeq);

  return res.json({ actions });
});

export default router;
