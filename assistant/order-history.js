const { getAssistantOrderHistory } = require('../queries');
const { getCatalog, itemLabel } = require('./catalog');

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const key = ({ id, category }) => category + ':' + id;
const orderLabel = (order) => order.order_no == null ? order.order_id : '#' + order.order_no;
const catalogIndex = (catalog) => new Map(catalog.map((item) => [key(item), item]));
const available = (item) => item?.availability && item.selling_price != null;
const validQuantity = (quantity) => Number.isSafeInteger(quantity) && quantity > 0;

async function recentOrders(uid) {
  const orders = (await getAssistantOrderHistory(uid)).slice(0, 5);
  if (!orders.length) return { message: 'You have no paid or completed orders to reorder yet.' };
  return {
    message: 'Choose a recent order to review its items at today’s prices.',
    orders: orders.map((order) => ({
      reference: orderLabel(order),
      title: 'Order ' + orderLabel(order),
      contents: order.items.map((item) => item.name).filter(Boolean).slice(0, 4).join(', '),
    })),
  };
}

async function reorderPlan(uid, reference) {
  const [order] = await getAssistantOrderHistory(uid, reference || null);
  if (!order) return { message: 'I couldn’t find a paid or completed order to reorder in your receipts.' };
  const catalog = catalogIndex(await getCatalog());
  const lines = [];
  const skipped = [];
  let hasLegacyOverlap = false;

  for (const line of order.items) {
    const item = catalog.get(key(line));
    if (!available(item) || !validQuantity(line.quantity)) {
      skipped.push(line.name || ('Item #' + line.id));
      continue;
    }
    hasLegacyOverlap ||= line.ambiguous;
    lines.push({ item, quantity: line.quantity });
  }
  if (!lines.length) return { message: 'None of the items recorded on that receipt are available to reorder.' };

  const subtotalPaise = lines.reduce(
    (sum, { item, quantity }) => sum + Math.round(Number(item.selling_price) * 100) * quantity, 0,
  );
  const body = lines.map(({ item, quantity }) =>
    quantity + ' × ' + itemLabel(item) + ' · ' + money.format(item.selling_price) + ' each',
  );
  body.push('Items subtotal ' + money.format(subtotalPaise / 100));
  if (skipped.length) body.push('Skipped unavailable items: ' + skipped.join(', '));
  if (hasLegacyOverlap) body.push('Older receipts may not distinguish combos from menu items. Check the item names before approving.');

  return {
    message: 'Review the available items from your receipt before adding them to your cart.',
    title: 'Reorder ' + orderLabel(order),
    body: body.join('\n'),
    action: {
      type: 'reorder',
      lines: lines.map(({ item, quantity }) => ({
        id: item.id, category: item.category, price: item.selling_price, quantity,
      })),
    },
  };
}

async function approveReorder(lines) {
  const catalog = catalogIndex(await getCatalog());
  const items = lines.map((line) => {
    const item = catalog.get(key(line));
    if (!available(item) || Number(item.selling_price) !== Number(line.price)) return null;
    return { item, quantity: line.quantity };
  });
  return items.every(Boolean) ? items : null;
}

async function personalizedMenu(uid, buyAgain) {
  const [orders, catalog] = await Promise.all([getAssistantOrderHistory(uid), getCatalog()]);
  const purchased = new Map();
  const categories = new Map();
  for (const order of orders) {
    for (const item of order.items) {
      if (!item.category || !validQuantity(item.quantity)) continue;
      const itemKey = key(item);
      purchased.set(itemKey, (purchased.get(itemKey) ?? 0) + 1);
      categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
    }
  }

  const current = catalog.filter(available);
  const rank = (item) => {
    if (buyAgain) return purchased.get(key(item)) ?? 0;
    return categories.get(item.category) ?? 0;
  };
  const picks = current.filter((item) => rank(item) > 0);
  if (!picks.length) {
    return { message: buyAgain
      ? 'None of your previously ordered items are available right now. Try a menu category.'
      : 'I don’t have enough order history to suggest items for you yet. Try a menu category.' };
  }
  picks.sort((first, second) => rank(second) - rank(first) ||
    Number(purchased.has(key(first))) - Number(purchased.has(key(second))));
  return {
    message: buyAgain ? 'Available items you order most often.' : 'Available picks from the categories you order most often.',
    items: picks.slice(0, 6).map((item) => ({
      id: item.id, category: item.category, name: item.name, price: money.format(item.selling_price),
    })),
  };
}

module.exports = { recentOrders, reorderPlan, approveReorder, personalizedMenu };
