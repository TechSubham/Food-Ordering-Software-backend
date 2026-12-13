const express = require('express');
const verifyToken = require('../middleware/authMiddleware');
const { getUserOrders, submitContactMessage } = require('../queries');
const { classify } = require('../assistant/model');
const { createApproval, readApproval } = require('../assistant/approval');
const { getCatalog, matchItems, itemLabel } = require('../assistant/catalog');

const router = express.Router();
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const reply = (message) => ({ message });
const totalPaise = (order) =>
  Math.round(Number(order.price) * 100) + Math.round(Number(order.service_charge || 0) * 100);

async function payments(uid, reference) {
  const orders = await getUserOrders(uid);
  const pending = orders.filter((order) => order.order_status === 'PENDING');
  const total = pending.reduce((sum, order) => sum + totalPaise(order), 0);
  const summary = `Pending payment total: ${money.format(total / 100)} (${pending.length} pending ${pending.length === 1 ? 'order' : 'orders'}).`;
  const id = text(reference, 120).replace(/^#/, '').toLowerCase();
  const selected = id
    ? orders.filter((order) => order.order_id.toLowerCase() === id || String(order.order_no) === id)
    : orders.slice(0, 5);
  if (id && selected.length === 0) return reply(`I couldn't find that order in your receipts.\n\n${summary}`);
  if (!orders.length) return reply(`${summary}\nYou have no recorded orders.`);
  const lines = selected.map((order) => {
    const status = {
      PENDING: 'Pending payment',
      PAID: 'Marked paid',
      COMPLETE: 'Order completed',
    }[order.order_status] || 'Status unavailable';
    return `${order.order_no == null ? order.order_id : `Order #${order.order_no}`}: ${status} · ${money.format(totalPaise(order) / 100)}`;
  });
  const heading = id ? '' : 'Recent orders\n';
  return reply(`${summary}\n\n${heading}${lines.join('\n')}\n\nStatuses come from EasyEats order records.`);
}

function readCart(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 250).flatMap((item) => {
    const name = text(item?.name, 180);
    const category = text(item?.category, 60);
    if (!Number.isSafeInteger(item?.id) || !Number.isSafeInteger(item?.quantity) ||
        item.quantity < 1 || !name || !category) return [];
    return [{ id: item.id, category, name, quantity: item.quantity }];
  });
}

function propose(user, key, action, message, details) {
  return { message, proposal: { token: createApproval(user.uid, action, key), ...details } };
}

async function itemRequest(intent, cart, user, key) {
  const { action } = intent;
  const name = text(intent.item, 180);
  if (!name) return reply('Which item or combo do you mean?');

  const source = action === 'remove' ? readCart(cart) : await getCatalog();
  const matches = matchItems(source, name, text(intent.category, 60));
  if (!matches.length) {
    return reply(`I couldn't find “${name}” ${action === 'remove' ? 'in your cart' : 'on the menu'}.`);
  }
  if (matches.length > 1) {
    return reply(`Which item do you mean?\n${matches.slice(0, 8).map(itemLabel).join('\n')}`);
  }

  const [item] = matches;
  const label = itemLabel(item);
  if (action === 'availability') {
    return reply(item.availability
      ? `${label} is available for ${money.format(item.selling_price)}.`
      : `${label} is currently unavailable.`);
  }
  if (action === 'add' && !item.availability) return reply(`${label} is currently unavailable.`);
  if (intent.quantity != null && (!Number.isSafeInteger(intent.quantity) || intent.quantity < 1 ||
      intent.quantity > 99)) return reply('Please enter a quantity from 1 to 99.');

  const removing = action === 'remove';
  const quantity = intent.quantity ?? (removing ? item.quantity : 1);
  if (removing && quantity > item.quantity) {
    return reply(`You have ${item.quantity} × ${label} in your cart. How many should I remove?`);
  }
  const approvedAction = {
    type: action, id: item.id, category: item.category, quantity,
    ...(removing ? { previousQuantity: item.quantity } : { price: item.selling_price }),
  };
  return propose(user, key, approvedAction, 'Review this cart change.', {
    title: `${removing ? 'Remove' : 'Add'} ${quantity} × ${label}`,
    body: removing ? '' : `${money.format(item.selling_price)} each`,
  });
}

function contactRequest(intent, user, key) {
  const subject = text(intent.subject, 160) || 'EasyEats support';
  const message = text(intent.message, 6000);
  if (!message) return reply('What would you like to tell the Contact Us team?');
  const email = text(user.email, 320);
  if (!email) return reply('Your signed-in account needs an email address to send a Contact Us message.');
  const name = text(user.name, 160) || email.split('@')[0];
  const action = { type: 'contact', name, email, subject, message };
  return propose(user, key, action, 'Review your Contact Us message.', {
    title: subject, body: message, sender: `${name} <${email}>`,
  });
}

router.use(verifyToken, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!process.env.AI_API_KEY) return res.status(503).json(reply('The assistant is awaiting its API key.'));
  next();
});

router.post('/chat', async (req, res) => {
  const messages = req.body?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 8 ||
      messages.some((message) => typeof message !== 'string' || !message.trim() || message.length > 2000)) {
    return res.status(400).json(reply('Enter a message of up to 2,000 characters.'));
  }
  const key = process.env.AI_API_KEY;
  try {
    const intent = await classify(messages.map((content) => ({ role: 'user', content })), key);
    switch (intent.action) {
      case 'availability':
      case 'add':
      case 'remove':
        return res.json(await itemRequest(intent, req.body.cart, req.user, key));
      case 'payments':
        return res.json(await payments(req.user.uid, intent.order));
      case 'contact':
        return res.json(contactRequest(intent, req.user, key));
      default:
        return res.json(reply('I can check menu availability, propose a cart change, look up payments, or draft a Contact Us message. What would you like to do?'));
    }
  } catch (error) {
    console.error('Assistant chat failed:', error.name);
    return res.status(502).json(reply('The assistant could not answer right now. Please try again.'));
  }
});

router.post('/approve', async (req, res) => {
  const approval = readApproval(req.body?.token, req.user.uid, process.env.AI_API_KEY);
  if (!approval) {
    return res.status(410).json(reply('This approval has expired or is invalid. Please ask again.'));
  }
  const { action, id } = approval;
  try {
    switch (action.type) {
      case 'add': {
        const catalog = await getCatalog();
        const item = catalog.find((entry) => entry.id === action.id && entry.category === action.category);
        if (!item?.availability || Number(item.selling_price) !== Number(action.price)) {
          return res.status(409).json(reply('The item availability or price changed. Please ask again.'));
        }
        return res.json({ cartAction: { type: 'add', item, quantity: action.quantity } });
      }
      case 'remove':
        return res.json({ cartAction: action });
      case 'contact':
        await submitContactMessage(action.name, action.email, action.subject, action.message, id);
        return res.json(reply('Your Contact Us message was sent.'));
      default:
        return res.status(400).json(reply('This action is unavailable.'));
    }
  } catch (error) {
    console.error('Assistant approval failed:', error.name);
    return res.status(500).json(reply('The action could not be confirmed. You can retry this approval.'));
  }
});

module.exports = router;
