import { getOrder, getProducts, setItems, itemsText } from '../orders.js';
import { update } from '../db.js';
import { text, spokenTaka } from '../util.js';

const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const TOOLS = [
  {
    name: 'update_items',
    description: 'Replace the full list of items in the order. Call it when the customer changes a quantity, adds or removes something, or places a new order. Send every item that should remain, not only the changed one. Names must come from the current order or the product list. Returns the new total.',
    input_schema: obj({ items: { type: 'array', items: obj({ name: { type: 'string' }, qty: { type: 'integer' } }) } }),
  },
  {
    name: 'update_delivery',
    description: "Save the customer's name and delivery address. Send the complete values, repeating whichever one did not change.",
    input_schema: obj({ customer_name: { type: 'string' }, address: { type: 'string' } }),
  },
  {
    name: 'confirm_order',
    description: 'Mark the order confirmed. Only after the customer has clearly agreed to the items, the total and the address, and has no further question. The call ends after your next sentence.',
    input_schema: obj({}),
  },
  {
    name: 'cancel_order',
    description: 'Cancel the order. Only after the customer has clearly said they do not want it. The call ends after your next sentence.',
    input_schema: obj({ reason: { type: 'string', description: 'Short reason in Bangla, for the shop owner' } }),
  },
  {
    name: 'call_back_later',
    description: 'The customer is busy and wants a call later. The call ends after your next sentence.',
    input_schema: obj({ minutes: { type: 'integer', description: 'Minutes from now, 5 to 1440' } }),
  },
  {
    name: 'hand_to_human',
    description: 'Pass the order to the shop owner: the customer asks for a person, has a complaint, it is a wrong number, or you cannot settle something. The call ends after your next sentence.',
    input_schema: obj({ reason: { type: 'string', description: 'What the owner needs to know, in Bangla' } }),
  },
].map((t) => ({ ...t, strict: true }));

const key = (s) => String(s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Runs a tool. Prices always come from our own records, never from the conversation. */
export function runTool(orderId, name, input) {
  const order = getOrder(orderId);
  switch (name) {
    case 'update_items': {
      const known = new Map([...getProducts(order.store_id), ...order.items].map((p) => [key(p.name), p]));
      const items = [];
      for (const { name: n, qty } of input.items) {
        const p = known.get(key(n));
        if (!p) return { error: `"${n}" is not in the order or the product list. Available: ${[...known.values()].map((x) => x.name).join('; ') || 'none'}` };
        if (!Number.isInteger(qty) || qty < 1 || qty > 1000) return { error: 'qty must be between 1 and 1000' };
        const details = p.details || p.info;
        items.push({ name: p.name, price: p.price, qty, ...(details && { details }) });
      }
      if (!items.length) return { error: 'The list is empty. To drop the whole order use cancel_order.' };
      setItems(order, items);
      return { result: `Saved: ${itemsText(items)}. New total: ${spokenTaka(getOrder(orderId).total)}` };
    }
    case 'update_delivery': {
      const customer_name = text(input.customer_name, 120), address = text(input.address, 400);
      update('orders', order.id, { customer_name, address, updated_at: Date.now() });
      return { result: `Saved. Name: ${customer_name || '(missing)'}. Address: ${address || '(missing)'}` };
    }
    case 'confirm_order': {
      const missing = [!order.items.length && 'items', !order.customer_name && 'customer name', !order.address && 'address'].filter(Boolean);
      if (missing.length) return { error: `Cannot confirm yet. Missing: ${missing.join(', ')}. Ask the customer.` };
      return { outcome: { type: 'confirmed' }, result: 'Confirmed. Thank the customer and say goodbye in one sentence.' };
    }
    case 'cancel_order':
      return { outcome: { type: 'cancelled', note: text(input.reason, 200) }, result: 'Cancelled. Say goodbye in one sentence.' };
    case 'call_back_later':
      return { outcome: { type: 'callback', minutes: Math.min(1440, Math.max(5, input.minutes || 30)) }, result: 'Scheduled. Say goodbye in one sentence.' };
    case 'hand_to_human':
      return { outcome: { type: 'review', note: text(input.reason, 200) }, result: 'The shop owner will follow up. Say so and say goodbye in one sentence.' };
    default:
      return { error: `Unknown tool ${name}` };
  }
}
