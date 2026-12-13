const { accountIntent } = require('./account-intent');

const contactCommand = /^(?:(?:draft|write|send)\s+(?:an?\s+)?(?:contact\s+us(?:\s+message)?|(?:message|note)\s+to\s+(?:support|contact\s+us))|contact\s+(?:us|support)|(?:tell|message)\s+(?:support|the\s+contact\s+us\s+team))\b/i;
const paymentCommand = /\b(?:payments?|paid|receipts?|pending|outstanding|owe|dues?|checkout status|order\s+status)\b/i;
const orderReference = /\border_[a-z\d_-]+\b|\border\s*(?:id|number|no\.?)?\s*#?\s*(\d+)\b|#(\d+)\b/i;
const cartCommand = /^(add|remove|delete|take out|put)\b/i;
const availabilityCommand = /^(?:check(?:\s+(?:if|whether|the\s+availability\s+(?:of|for)|availability(?:\s+(?:of|for))?))?|(?:do\s+you|can\s+i)\s+have|is|are)\b/i;
const shortReply = /^(?:yes|no|approve|confirm|cancel|okay|ok|hello|hi|hey|help|thanks|thank you|send it)$/i;
const quantities = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const quantityPrefix = /^(-?\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|a|an|all)\s+(?:[×x]\s+)?/i;
const menuCategories = [
  ['Meals', /\bmeals?\b/i],
  ['Beverages', /\b(?:beverages?|drinks?)\b/i],
  ['Snacks', /\bsnacks?\b/i],
  ['combo', /\bcombos?\b/i],
];

function clean(value) {
  return value.trim().replace(/[?.!]+$/, '').trim();
}

function commandText(value) {
  return clean(value).replace(/^(?:(?:can|could|would)\s+you\s+|(?:please|kindly)\s+)+/i, '');
}

function browseIntent(value) {
  const command = commandText(value);
  const category = menuCategories.find(([, pattern]) => pattern.test(command))?.[0];
  const budget = command.match(/\b(under|below|up to|within|at most)\s*(?:₹\s*|(?:rs\.?|inr)\s*)?(-?\d[\d,]*(?:\.\d{1,2})?)(?![\d.,])/i);
  const browse = /^(?:show|browse|list|suggest|recommend|find|what)\b/i.test(command);
  const categoryOnly = /^(?:meals?|beverages?|drinks?|snacks?|combos?)$/i.test(command);
  const menu = /^(?:menu|(?:show|browse|list)(?: me)? (?:the )?menu)$/i.test(command);
  if (!menu && !categoryOnly && !(category && budget) &&
      !(browse && (category || budget || /\b(menu|suggestions)\b/i.test(command)))) {
    return null;
  }
  return {
    action: 'browse', category,
    budget: budget ? Number(budget[2].replace(/,/g, '')) : undefined,
    budgetExclusive: budget ? /^(under|below)$/i.test(budget[1]) : undefined,
  };
}

function itemFields(value) {
  const [name, category] = clean(value).split(/\s*\((beverages?|meals?|snacks?|combos?)\)$/i);
  const item = name.replace(/^["“']|["”']$/g, '').trim();
  return { item: /^(?:(?:an?|the|this|that)\s+)?(?:items?|combos?|it|one|something)(?:\s+availability)?$/i.test(item) ? '' : item, category };
}

function contactFields(value) {
  const content = value.replace(/^[:\s]+/, '').trim();
  const labeled = content.match(/^subject\s*:\s*([^\r\n;]+)[\r\n;]+\s*(?:message\s*:\s*)?([\s\S]+)$/i);
  return labeled
    ? { action: 'contact', subject: labeled[1].trim(), message: labeled[2].trim() }
    : { action: 'contact', message: content.replace(/^(?:saying|that|about)\s+/i, '') };
}

function classifyBasic(messages) {
  const current = messages.at(-1).trim();
  const command = commandText(current);
  if (shortReply.test(command)) return { action: 'clarify' };

  const contact = command.match(contactCommand);
  if (contact) {
    const offset = current.toLowerCase().indexOf(contact[0].toLowerCase()) + contact[0].length;
    return contactFields(current.slice(offset));
  }

  const reference = command.match(orderReference);
  const account = accountIntent([...messages.slice(0, -1), command]);
  if (account) return account;
  if (/^(?:reorder|repeat)\b/i.test(command) ||
      /^(?:order|buy)\b.*\bagain$/i.test(command) && (reference || /\b(?:last|previous|latest)\b/i.test(command))) {
    const order = reference
      ? (reference[1] || reference[2] || reference[0])
      : command.match(/^(?:reorder|repeat) (\d+)$/i)?.[1] ?? null;
    if (order || /^(?:reorder|repeat)(?: (?:my )?(?:last|previous|latest)(?: order)?)?$/i.test(command) ||
        /\b(?:last|previous|latest) order\b/i.test(command)) return { action: 'reorder', order };
    return { action: 'reorder_help' };
  }
  if (/^(?:(?:show|list|view)(?: me)? )?(?:my )?(?:recent orders|orders|order history)$/i.test(command)) {
    return { action: 'recent_orders' };
  }
  if (/^(?:buy again|(?:show )?(?:my )?(?:usuals|frequent items|frequently ordered items))$/i.test(command)) {
    return { action: 'buy_again' };
  }
  if (/^(?:for you|(?:suggest|recommend) (?:something|food|items|a meal) for me)$/i.test(command)) {
    return { action: 'recommend' };
  }

  const browse = browseIntent(command);
  if (browse) return browse;

  const previous = commandText(messages.at(-2) || '');
  if (contactCommand.test(previous) && !previous.replace(contactCommand, '').replace(/^[:\s]+/, '')) {
    return contactFields(current);
  }

  const cart = command.match(cartCommand);
  if (cart) {
    const action = /^(add|put)$/i.test(cart[0]) ? 'add' : 'remove';
    let item = command.slice(cart[0].length)
      .replace(/\s+(?:to|from|in|into)\s+(?:(?:the|my)\s+)?cart(?:\s+please)?$/i, '').trim();
    const prefix = item.match(quantityPrefix)?.[1]?.toLowerCase();
    let quantity;
    if (/^-?\d+$/.test(prefix || '')) quantity = Number(prefix);
    else if (quantities.includes(prefix)) quantity = quantities.indexOf(prefix);
    item = item.replace(quantityPrefix, '');
    return { action, quantity, ...itemFields(item) };
  }

  const availability = command.match(availabilityCommand);
  if (availability && (/\b(?:available|availability|in stock|sold out)\b/i.test(command) ||
    /^(?:do you|can i) have$/i.test(availability[0]))) {
    const item = command.slice(availability[0].length).trim()
      .replace(/^if\s+|^whether\s+/i, '')
      .replace(/^(?:is|are)\s+/i, '')
      .replace(/\s+(?:(?:is|are|currently)\s+)*(?:available|in stock|sold out)(?:\s+or\s+not)?$/i, '');
    return { action: 'availability', ...itemFields(item) };
  }

  if (reference || paymentCommand.test(command)) {
    return { action: 'payments', order: reference && (reference[1] || reference[2] || reference[0]) };
  }

  const priorCart = previous.match(cartCommand);
  if (priorCart && !classifyBasic([previous]).item) {
    return classifyBasic([priorCart[0] + ' ' + current]);
  }
  if (/^check\b/i.test(availability?.[0] || '') || (availabilityCommand.test(previous) && !classifyBasic([previous]).item)) {
    const item = availability ? command.slice(availability[0].length) : command;
    return { action: 'availability', ...itemFields(item) };
  }
  return { action: 'clarify' };
}

module.exports = { classifyBasic };
