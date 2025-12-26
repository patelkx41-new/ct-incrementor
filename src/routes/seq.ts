
// src/lib/seq.ts
import { apiRoot } from '../lib/ct.js';
const CONTAINER = 'seq';
/** Global cart sequence counter */
export async function nextCartSeq(): Promise<number> {
  return nextSeq('cart');
}

/** Per-cart line item sequence counter */
export async function nextLineItemSeq(cartId: string): Promise<number> {
  return nextSeq(`li/${cartId}`);
}

/** Optimistic concurrency safe increment with limited retries */
async function nextSeq(key: string, attempt = 0): Promise<number> {
  const MAX_ATTEMPTS = 6;

  // read
  const existing = await apiRoot
      .customObjects()
      .withContainerAndKey({ container: CONTAINER, key })
      .get()
      .execute()
      .then((r: { body: any; }) => r.body)
      .catch(() => null);

  const current = existing?.value?.n ?? 0;
  const next = current + 1;

  try {
    if (!existing) {
      const { body } = await apiRoot
          .customObjects()
          .post({ body: { container: CONTAINER, key, value: { n: next } } })
          .execute();
      return body.value.n;
    } else {

      const { body } = await apiRoot
          .customObjects()
          .post({
            body: {
              container: CONTAINER,
              key,
              version: existing.version,
              value: { n: next }
            }
          })
          .execute();
      return body.value.n;
    }
  } catch (e: any) {
    if (attempt < MAX_ATTEMPTS) return nextSeq(key, attempt + 1);
    throw e;
  }
}
