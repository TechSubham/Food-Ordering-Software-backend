const MODEL = 'openai/gpt-oss-120b';
const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const INSTRUCTIONS = `You classify requests for the EasyEats food ordering assistant.
Return a single JSON object with keys: action, item, category, quantity, order, subject, message.
Use null for unused fields. Valid actions are availability, add, remove, payments, contact, clarify.
- availability: extract the menu item or combo name into item.
- add/remove: extract one item name. Use its category if the user supplied it (Meals, Snacks, Beverages, or combo). Use an integer quantity only when explicitly requested. The app defaults to one for adding and the whole line for removing.
- payments: extract an explicitly named order ID or order number as a string. Leave order null for a general overview or the latest order. Never infer payment status.
- contact: draft a subject and message from the facts and text the user supplied. Keep user-written message wording where possible. If the user provided no details, leave message null to ask for them.
- clarify: use for greetings, unsupported tasks, requests for several items at once, and ambiguous requests. A confirmation or cancellation typed in chat is never an action.
Use prior user turns only to resolve references and follow-up details. Never invent an item, order ID, approval, or contact details. Return JSON only.`;

async function classify(messages, apiKey) {
  const baseUrl = (process.env.AI_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'system', content: INSTRUCTIONS }, ...messages],
      response_format: { type: 'json_object' },
      max_completion_tokens: 2048,
      temperature: 0,
    }),
  });
  if (!response.ok) throw new Error(`Model API returned HTTP ${response.status}`);
  const data = await response.json();
  const choice = data.choices?.[0];
  if (choice?.finish_reason !== 'stop') throw new Error('Incomplete model response');
  const intent = JSON.parse(choice.message.content);
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) {
    throw new Error('Invalid model response');
  }
  return intent;
}

module.exports = { classify };
