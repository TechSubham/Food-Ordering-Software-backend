# EasyEats backend

## Shopping assistant

The assistant uses `openai/gpt-oss-120b` through Groq by default. The model interprets the user's chat text. The backend looks up availability and order status from PostgreSQL. The frontend uses the existing Redux cart.

1. Install dependencies with `npm ci` and use Node.js 18 or newer.
2. Run [the assistant migration](migrations/assistant-contact-approval.sql) on the existing PostgreSQL database. It adds a nullable approval ID to `contact_us` so retrying an approved request cannot create a duplicate message.
3. Set `AI_API_KEY` in the backend's deployment environment, or create a local `.env.assistant` beside `index.js` with `AI_API_KEY=your_provider_key`. For another OpenAI-compatible provider serving this exact model ID, also set `AI_API_BASE_URL` to its API root. With Groq, the default root is `https://api.groq.com/openai/v1`.
4. Run `npm start` in this directory and `npm run dev` in the frontend directory. The local frontend proxies API requests to port 5050. Set `VITE_API_BASE_URL` in the frontend's build environment when deploying.
5. Sign in to the frontend and open **Ask EasyEats**.

When the model key is missing or the provider is unavailable, basic English requests still work. Try “Is cold coffee available?”, “Add 2 cold coffees to my cart”, “Remove 1 cold coffee”, “Show my pending payments”, “Payment status for order #125”, or “Draft a Contact Us message”.

Use the Meals, Beverages, Snacks, and Combos buttons to browse available items. You can also ask for suggestions within a budget, for example “Meals under ₹150”. **My cart** shows the current items, subtotal, service charge, and total. Adding from a suggestion or removing from the cart summary opens the usual approval prompt.

**Recent orders** lets you choose a paid or completed receipt to reorder. You can also ask “Reorder my last order” or “Reorder order #125”. Review the receipt items and their current prices before adding them to your cart. Older receipt records may not distinguish combos from individual items. **Buy again** shows frequently purchased items that are available, and **For you** suggests available items from the categories you order most often. **Clear chat** clears the local conversation and any unapproved draft.

**This month’s spending** and questions such as “How many orders did I place last week?”, “What was my average order this year?”, and “Compare my spending this month with last month” use the signed-in user’s order history. Date ranges use India time and weeks start on Monday. Spending includes service charges on orders recorded as paid or completed. A model key is optional for these account summaries and is required for open-ended general questions. General answers have no live web access or direct account access.

Run any backend replicas with the same `ASSISTANT_APPROVAL_SECRET` to keep approval links valid across instances. If unset, the backend uses the model key or generates a secret for the running process.

Cart changes and Contact Us submissions require clicking the approval button for the displayed item, quantity, or message. Approvals expire after 10 minutes. Contact Us submissions go to the same database table as the existing form.

Pending totals include service charges and sum orders recorded as `PENDING`. Other payment responses show the recorded order status. The current checkout marks successful order submissions as `PAID` in its own records.
