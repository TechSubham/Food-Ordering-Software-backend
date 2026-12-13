const { classifyBasic } = require('./basic-intent');
const { needsAccountRecords } = require('./account-intent');

const MODEL = 'openai/gpt-oss-120b';
const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const INSTRUCTIONS = `You classify requests for the EasyEats food ordering assistant.
Return a single JSON object with keys: action, item, category, budget, budgetExclusive, quantity, order, subject, message, metric, period, status, answer.
Use null for unused fields. Valid actions are browse, availability, add, remove, payments, contact, recent_orders, reorder, buy_again, recommend, account_summary, account_help, general, clarify.
- browse: use for menu lists and recommendations. Set category to Meals, Beverages, Snacks, or combo when the user specifies one. Set budget to a numeric maximum in INR when requested, and set budgetExclusive to true only for strict limits such as "under" or "below".
- availability: extract the menu item or combo name into item.
- add/remove: extract one item name. Use its category if the user supplied it (Meals, Snacks, Beverages, or combo). Use an integer quantity only when explicitly requested. The app defaults to one for adding and the whole line for removing.
- payments: extract an explicitly named order ID or order number as a string. Leave order null for a general overview or the latest order. Never infer payment status.
- recent_orders: list the user's recent orders. reorder: use when the user wants to add the items from a past order to the cart. Return the explicit order reference, or null for the latest one.
- buy_again: show available items the shopper has ordered before, ranked by frequency. recommend: recommend available items using the shopper's order history. Never invent preferences or past purchases.
- contact: draft a subject and message from the facts and text the user supplied. Keep user-written message wording where possible. If the user provided no details, leave message null to ask for them.
- account_summary: use only for totals, counts, average or largest paid EasyEats order, or a comparison of this month's spending with last month's. Use metric spending, count, average, largest, or compare. Use period today, yesterday, this_week, last_week, this_month, last_month, this_year, last_year, last_7_days, last_30_days, or all_time if no time is specified. For counts, set status to paid, completed, or pending only if specified.
- account_help: use for other account calculations, unsupported date ranges, or spending broken down by item, merchant, or category. Never make up account totals or use general to answer account questions.
- general: answer general knowledge, explanations, or everyday questions in the answer field, in a few plain-text sentences. This action has no access to EasyEats records or live information. Do not invent current facts, store policies, order data, or claim to have taken an action.
- clarify: use for greetings, unsupported tasks, requests for several items at once, and ambiguous requests. A confirmation or cancellation typed in chat is never an action.
The user message is a JSON array of their recent chat messages in chronological order. Classify only the last message, using earlier turns to resolve references and follow-up details. Never invent an item, order ID, approval, or contact details. Return JSON only.`;

async function classifyWithModel(messages, apiKey) {
  const baseUrl = (process.env.AI_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: INSTRUCTIONS },
        { role: 'user', content: JSON.stringify(messages) },
      ],
      response_format: { type: 'json_object' },
      ...(baseUrl === DEFAULT_BASE_URL ? { reasoning_effort: 'low', include_reasoning: false } : {}),
      max_completion_tokens: 2048,
      temperature: 0,
    }),
  });
  if (!response.ok) {
    throw Object.assign(new Error('Model API request failed'), { status: response.status });
  }
  const data = await response.json();
  const choice = data.choices?.[0];
  if (choice?.finish_reason !== 'stop') throw new Error('Incomplete model response');
  const intent = JSON.parse(choice.message.content);
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) {
    throw new Error('Invalid model response');
  }
  return intent;
}

async function classify(messages, apiKey = process.env.AI_API_KEY?.trim()) {
  const latest = messages.at(-1);
  if (/^what (?:is|does) (?:a |the )?service charge(?: mean)?[?.!]?$/i.test(latest)) {
    return { action: 'general', answer: 'A service charge is a fee added to the item subtotal. Select My cart to see the service charge and estimated order total.' };
  }
  const basic = classifyBasic(messages);
  if (['browse', 'recent_orders', 'reorder', 'reorder_help', 'buy_again', 'recommend',
    'account_summary', 'account_help'].includes(basic.action)) return basic;
  if (apiKey) {
    try {
      const intent = await classifyWithModel(messages, apiKey);
      if (intent.action === 'general' && typeof intent.answer === 'string' && intent.answer.trim()) {
        if (needsAccountRecords(latest)) return basic.action === 'clarify' ? { action: 'account_help' } : basic;
        return { action: 'general', answer: intent.answer.trim().slice(0, 2400) };
      }
      if (['browse', 'availability', 'add', 'remove', 'payments', 'contact',
        'recent_orders', 'reorder', 'buy_again', 'recommend', 'account_summary', 'account_help'].includes(intent.action)) return intent;
    } catch (error) {
      console.warn('Assistant model unavailable. Using basic requests.', error.status || error.name);
    }
  }
  if (basic.action === 'clarify' && /^(?:what|why|who|how|where|when|is|are|explain|tell me)\b/i.test(latest)) {
    return { action: needsAccountRecords(latest) ? 'account_help' : 'general_unavailable' };
  }
  return basic;
}

module.exports = { classify };
