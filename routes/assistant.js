const express = require('express');
const { randomBytes } = require('node:crypto');
const verifyToken = require('../middleware/authMiddleware');
const { getUserOrders, submitContactMessage } = require('../queries');
const { classify } = require('../assistant/model');
const { createApproval, readApproval } = require('../assistant/approval');
const { getCatalog, matchItems, itemLabel, categoryKey } = require('../assistant/catalog');
const { recentOrders, reorderPlan, approveReorder, personalizedMenu } = require('../assistant/order-history');
const { answerAccountQuestion, accountQuestionHelp } = require('../assistant/account-summary');

const router = express.Router();
const approvalKey = process.env.ASSISTANT_APPROVAL_SECRET?.trim() || process.env.AI_API_KEY?.trim() || randomBytes(32);
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const reply = (message) => ({ message });
const categories = { meal: 'meals', beverage: 'beverages', snack: 'snacks', combo: 'combos' };
const itemLimit = 6;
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

function propose(user, action, message, details) {
  return { message, proposal: { token: createApproval(user.uid, action, approvalKey), ...details } };
}

async function browseMenu(intent) {
  const category = categoryKey(text(intent.category, 60));
  const label = category ? (Object.hasOwn(categories, category) && categories[category]) : 'menu items';
  if (!label) return reply('Choose meals, beverages, snacks, or combos.');
  const { budget } = intent;
  const exclusive = intent.budgetExclusive === true;
  if (budget != null && (!Number.isFinite(budget) || budget < 0)) {
    return reply('Enter a valid budget in rupees.');
  }
  const catalog = await getCatalog();
  const available = catalog.filter((item) =>
    item.availability && item.selling_price != null &&
    (!category || categoryKey(item.category) === category) &&
    (budget == null || (exclusive ? Number(item.selling_price) < budget : Number(item.selling_price) <= budget)),
  );
  const description = budget == null ? label : `${label} ${exclusive ? 'under' : 'up to'} ${money.format(budget)}`;
  if (!available.length) return reply(`There are no available ${description} right now.`);
  if (budget != null) available.sort((first, second) => Number(first.selling_price) - Number(second.selling_price));
  return {
    message: `Showing ${Math.min(itemLimit, available.length)} of ${available.length} available ${description}.`,
    items: available.slice(0, itemLimit).map((item) => ({
      id: item.id, category: item.category, name: item.name, price: money.format(item.selling_price),
    })),
  };
}

async function itemRequest(intent, cart, user) {
  const { action } = intent;
  const name = text(intent.item, 180);
  const category = text(intent.category, 60);
  if (!name && intent.id == null) return reply('Which item or combo do you mean?');

  const source = action === 'remove' ? readCart(cart) : await getCatalog();
  const matches = intent.id == null ? matchItems(source, name, category) : source.filter(
    (item) => item.id === intent.id && item.category === category,
  );
  if (!matches.length) {
    if (intent.id != null) return reply('That item is no longer available for this action.');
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
  return propose(user, approvedAction, 'Review this cart change.', {
    title: `${removing ? 'Remove' : 'Add'} ${quantity} × ${label}`,
    body: removing ? '' : `${money.format(item.selling_price)} each`,
  });
}

function contactRequest(intent, user) {
  const subject = text(intent.subject, 160) || 'EasyEats support';
  const message = text(intent.message, 6000);
  if (!message) return reply('What would you like to tell the Contact Us team?');
  const email = text(user.email, 320);
  if (!email) return reply('Your signed-in account needs an email address to send a Contact Us message.');
  const name = text(user.name, 160) || email.split('@')[0];
  const action = { type: 'contact', name, email, subject, message };
  return propose(user, action, 'Review your Contact Us message.', {
    title: subject, body: message, sender: `${name} <${email}>`,
  });
}

router.use(verifyToken, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/chat', async (req, res) => {
  const messages = req.body?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 8 ||
      messages.some((message) => typeof message !== 'string' || !message.trim() || message.length > 2000)) {
    return res.status(400).json(reply('Enter a message of up to 2,000 characters.'));
  }
  try {
    const { selection, cart } = req.body;
    if (selection != null) {
      const { action, id, category } = selection;
      if (!['add', 'remove'].includes(action) || !Number.isSafeInteger(id) || id < 1 ||
          !['Meals', 'Snacks', 'Beverages', 'combo'].includes(category)) {
        return res.status(400).json(reply('Choose an item from the menu or cart again.'));
      }
      return res.json(await itemRequest({ action, id, category }, cart, req.user));
    }

    const intent = await classify(messages);
    switch (intent.action) {
      case 'account_summary':
        return res.json(reply(await answerAccountQuestion(req.user.uid, intent)));
      case 'account_help':
        return res.json(reply(accountQuestionHelp));
      case 'general':
        return res.json(reply(intent.answer));
      case 'general_unavailable':
        return res.json(reply('Open-ended questions need a working model connection. You can still ask about your EasyEats spending, orders, or menu.'));
      case 'recent_orders':
      case 'reorder_help':
        return res.json(await recentOrders(req.user.uid));
      case 'reorder': {
        const reference = text(intent.order, 120).replace(/^#/, '');
        const { action, message, title, body } = await reorderPlan(req.user.uid, reference);
        return res.json(action ? propose(req.user, action, message, { title, body }) : reply(message));
      }
      case 'buy_again':
      case 'recommend':
        return res.json(await personalizedMenu(req.user.uid, intent.action === 'buy_again'));
      case 'browse':
        return res.json(await browseMenu(intent));
      case 'availability':
      case 'add':
      case 'remove':
        return res.json(await itemRequest({
          action: intent.action, item: intent.item, category: intent.category, quantity: intent.quantity,
        }, cart, req.user));
      case 'payments':
        return res.json(await payments(req.user.uid, intent.order));
      case 'contact':
        return res.json(contactRequest(intent, req.user));
      default:
        return res.json(reply('Try “How much did I spend this month?”, “Reorder my last order”, “For you”, “Suggest meals under ₹150”, “Show my cart”, or “Show my pending payments”.'));
    }
  } catch (error) {
    console.error('Assistant chat failed:', error.name);
    return res.status(502).json(reply('The assistant could not answer right now. Please try again.'));
  }
});

router.post('/approve', async (req, res) => {
  const approval = readApproval(req.body?.token, req.user.uid, approvalKey);
  if (!approval) {
    return res.status(410).json(reply('This approval has expired or is invalid. Please ask again.'));
  }
  const { action, id } = approval;
  try {
    switch (action.type) {
      case 'reorder': {
        const items = await approveReorder(action.lines);
        if (!items) return res.status(409).json(reply('An item’s price or availability changed. Please review the reorder again.'));
        return res.json({ cartAction: { type: 'reorder', items } });
      }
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
