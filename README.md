# EasyEats backend

## Shopping assistant

The assistant uses `openai/gpt-oss-120b` through Groq by default. The model interprets the user's chat text. The backend looks up availability and order status from PostgreSQL. The frontend uses the existing Redux cart.

1. Install dependencies with `npm ci` and use Node.js 18 or newer.
2. Run [the assistant migration](migrations/assistant-contact-approval.sql) on the existing PostgreSQL database. It adds a nullable approval ID to `contact_us` so retrying an approved request cannot create a duplicate message.
3. Set `AI_API_KEY` in the backend's deployment environment, or create a local `.env.assistant` beside `index.js` with `AI_API_KEY=your_provider_key`. For another OpenAI-compatible provider serving this exact model ID, also set `AI_API_BASE_URL` to its API root. With Groq, the default root is `https://api.groq.com/openai/v1`.
4. Restart the backend and sign in to the frontend. Open **Ask EasyEats** to use the assistant.

Cart changes and Contact Us submissions require clicking the approval button for the displayed item, quantity, or message. Approvals expire after 10 minutes. Contact Us submissions go to the same database table as the existing form.

Pending totals include service charges and sum orders recorded as `PENDING`. Other payment responses show the recorded order status. The current checkout marks successful order submissions as `PAID` in its own records.
