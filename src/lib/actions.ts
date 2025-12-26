
// src/lib/actions.ts
import type {
  CartUpdateAction,
  TypeResourceIdentifier
} from '@commercetools/platform-sdk';

/** Set Cart key */
export function setCartKeyAction(key: string): CartUpdateAction {
  return { action: 'setKey', key };
} // Cart supports setKey update action.

/** Ensure LineItem has our Type before setting fields */
export function ensureLineItemType(
    idOrKey: { lineItemId?: string; lineItemKey?: string },
    type: { typeId: string; key: string }
): { action: string; lineItemId?: string; lineItemKey?: string; type: { typeId: string; key: string } } {
  return {
    action: 'setLineItemCustomType',
    ...idOrKey,
    type
  };
} // LineItem supports CustomFields via Type.

/** Set the lineItemSeq field */
export function setLineItemSeq(
    idOrKey: { lineItemId?: string; lineItemKey?: string },
    seq: number
): { action: string; lineItemId?: string; lineItemKey?: string; name: string; value: number } {
  return {
    action: 'setLineItemCustomField',
    ...idOrKey,
    name: 'lineItemSeq',
    value: seq
  };
}
