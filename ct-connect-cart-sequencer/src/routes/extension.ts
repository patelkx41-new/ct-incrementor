
import { Router } from "express";
import { nextCartSeq } from "./seq.js"; // atomic GLOBAL sequence generator (e.g. Custom Object) [3](https://stackoverflow.com/questions/72117361/how-to-examine-and-change-actions-on-commercetools-updatecart-query)

const router = Router();

/** ---------- Config ---------- */
const LINEITEM_CUSTOM_TYPE_KEY =
    process.env.LINEITEM_CUSTOM_TYPE_KEY || "order-lineitem-custom-type";
const LINEITEM_SEQ_FIELD = "lineItemSeq";
const CART_KEY_PAD_WIDTH = 8;

/** ---------- Helpers ---------- */
function padSeq(n: number, width = CART_KEY_PAD_WIDTH): string {
  return n.toString().padStart(width, "0");
}

function getLineItemSeq(li: any): number | undefined {
  const v = li?.custom?.fields?.[LINEITEM_SEQ_FIELD];
  return typeof v === "number" ? v : undefined;
}

/**
 * Compute the current maximum lineItemSeq in the cart
 * so we can assign new ones as max+1 (stable across updates).
 */
function getMaxLineItemSeq(lineItems: any[]): number {
  let max = 0;
  for (const li of lineItems) {
    const seq = getLineItemSeq(li);
    if (typeof seq === "number" && seq > max) max = seq;
  }
  return max;
}

/**
 * Skip processing if:
 * - cart.key is already set, AND
 * - all line items already have lineItemSeq
 */
function shouldSkipUpdate(cartObj: any): boolean {
  if (!cartObj?.key) return false;
  const lineItems: any[] = cartObj?.lineItems ?? [];
  for (const li of lineItems) {
    if (getLineItemSeq(li) === undefined) return false;
  }
  return true;
}

/** ---------- Core logic ---------- */
async function buildCartUpdateActions(payload: any, cartObj: any): Promise<any[]> {
  const result: any[] = [];
  const action = payload?.action;

  console.log(
      `buildCartUpdateActions invoked with action=${action}, cartKey=${cartObj?.key ?? "null"}`
  );

  // API extension is called for Create/Update triggers; ignore anything else. [2](https://docs.commercetools.com/learning-implement-carts-and-shopping-lists/implement-carts/update-carts)[1](https://docs.commercetools.com/api/releases/2025-10-14-changed-validation-for-removelineitem-update-action-quantity)
  if (action !== "Create" && action !== "Update") return [];

  // Fast no-op on Update to avoid reprocessing our own previous assignments
  if (action === "Update" && shouldSkipUpdate(cartObj)) {
    console.log("Skip: cart key exists and all line items already have lineItemSeq.");
    return [];
  }

  // 1) Ensure cart.key is set ONCE (global sequence)
  if (!cartObj?.key) {
    const seq = await nextCartSeq();
    const cartKey = padSeq(seq, CART_KEY_PAD_WIDTH);
    result.push({ action: "setKey", key: cartKey });
  }

  // 2) Assign lineItemSeq only to missing ones (idempotent)
  const lineItems: any[] = cartObj?.lineItems ?? [];
  let nextLocalSeq = getMaxLineItemSeq(lineItems) + 1;

  for (const li of lineItems) {
    // already has sequence -> do nothing
    if (getLineItemSeq(li) !== undefined) continue;

    const seqValue = nextLocalSeq++;
    if (li?.custom?.type?.id) {
      result.push({
        action: "setLineItemCustomField",
        lineItemId: li.id,
        name: LINEITEM_SEQ_FIELD,
        value: seqValue,
      });
    } else {
      result.push({
        action: "setLineItemCustomType",
        lineItemId: li.id,
        type: { typeId: "type", key: LINEITEM_CUSTOM_TYPE_KEY },
        fields: { [LINEITEM_SEQ_FIELD]: seqValue },
      });
    }

    // Safety: API Extensions can only add up to 100 update actions. [2](https://docs.commercetools.com/learning-implement-carts-and-shopping-lists/implement-carts/update-carts)
    // Each line item could add 1 action; if you add more actions later, watch this limit.
    if (result.length >= 100) {
      console.warn("⚠️ Reached 100 actions limit; remaining line items will not be processed.");
      break;
    }
  }

  console.log(`Final computed actions count=${result.length}`);
  return result;
}

/** ---------- Route ---------- */
router.post("/", async (req, res) => {
  const start = Date.now();
  console.log("--- Cart Extension Request ---");
  console.log("Incoming Payload:", JSON.stringify(req.body, null, 2));

  const payload = req.body;

  // Extension payload includes resource reference + expanded obj. [1](https://docs.commercetools.com/api/releases/2025-10-14-changed-validation-for-removelineitem-update-action-quantity)
  if (payload?.resource?.typeId !== "cart") {
    const duration = Date.now() - start;
    console.log(`Extension finished in ${duration} ms (non-cart request)`);
    return res.json({ actions: [] });
  }

  const cartObj = payload?.resource?.obj ?? {};

  try {
    const actions = await buildCartUpdateActions(payload, cartObj);
    const duration = Date.now() - start;

    console.log("Computed actions:", JSON.stringify(actions, null, 2));
    console.log(`Extension finished in ${duration} ms`);
    if (duration > 1500) {
      console.warn(`⚠️ Extension execution time ${duration} ms is close to timeout limit (2000 ms)`);
    }

    return res.json({ actions });
  } catch (err: any) {
    const duration = Date.now() - start;
    console.error(`Extension error after ${duration} ms:`, err?.message || err);

    // If you prefer not to block cart operations, you can return 200 with empty actions instead.
    return res.status(500).json({ actions: [], error: err?.message || String(err) });
  }
});

export default router;
