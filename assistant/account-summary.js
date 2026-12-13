const { getAssistantOrderSummary } = require('../queries');

const calendar = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: 'numeric', day: 'numeric',
});
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const isoDate = (value) => value == null ? null : new Date(value).toISOString().slice(0, 10);

const help = 'Ask about total spending, order count, average paid order, or largest paid order. Try today, yesterday, this week, last week, this month, last month, this year, last year, the last 7 or 30 days, or all time. I can also compare this month with last month.';

function dateRange(period, now) {
  const { year, month, day } = Object.fromEntries(
    calendar.formatToParts(now).map(({ type, value }) => [type, Number(value)]),
  );
  const date = (y, m, d) => Date.UTC(y, m, d);
  const fromToday = (offset) => date(year, month - 1, day + offset);
  const weekday = (new Date(fromToday(0)).getUTCDay() + 6) % 7;
  const ranges = {
    today: ['today', fromToday(0), fromToday(1)],
    yesterday: ['yesterday', fromToday(-1), fromToday(0)],
    this_week: ['this week', fromToday(-weekday), fromToday(7 - weekday)],
    last_week: ['last week', fromToday(-7 - weekday), fromToday(-weekday)],
    this_month: ['this month so far', date(year, month - 1, 1), date(year, month, 1)],
    last_month: ['last month', date(year, month - 2, 1), date(year, month - 1, 1)],
    this_year: ['this year so far', date(year, 0, 1), date(year + 1, 0, 1)],
    last_year: ['last year', date(year - 1, 0, 1), date(year, 0, 1)],
    last_7_days: ['over the last 7 days', fromToday(-6), fromToday(1)],
    last_30_days: ['over the last 30 days', fromToday(-29), fromToday(1)],
    all_time: ['across your order history', null, null],
  };
  if (!Object.hasOwn(ranges, period)) return null;
  const [label, start, end] = ranges[period];
  return { label, start: isoDate(start), end: isoDate(end) };
}

async function answerAccountQuestion(uid, { metric, period, status }, now = new Date()) {
  if (metric === 'compare') {
    const current = dateRange('this_month', now);
    const previous = dateRange('last_month', now);
    const [thisMonth, lastMonth] = await Promise.all([
      getAssistantOrderSummary(uid, current.start, current.end),
      getAssistantOrderSummary(uid, previous.start, previous.end),
    ]);
    return `You spent ${money.format(thisMonth.spent)} this month so far and ${money.format(lastMonth.spent)} during the full previous month. I included service charges and counted orders recorded as paid or completed.`;
  }

  const range = dateRange(period, now);
  if (!range || !['spending', 'count', 'average', 'largest'].includes(metric)) return help;
  const summary = await getAssistantOrderSummary(uid, range.start, range.end);
  if (metric === 'count') {
    const counts = { paid: summary.paid_orders, completed: summary.completed_orders, pending: summary.pending_orders };
    const count = Object.hasOwn(counts, status) ? Number(counts[status]) : Number(summary.total_orders);
    const description = Object.hasOwn(counts, status) ? status + ' ' : '';
    return `You had ${count} ${description}${count === 1 ? 'order' : 'orders'} ${range.label}.`;
  }
  if (metric === 'spending') {
    const count = Number(summary.paid_orders);
    return `You spent ${money.format(summary.spent)} ${range.label} across ${count} ${count === 1 ? 'order' : 'orders'} recorded as paid or completed, including service charges.`;
  }
  if (summary[metric] == null) return `You had no orders recorded as paid or completed ${range.label}.`;
  const label = metric === 'average' ? 'average paid order' : 'largest paid order';
  return `Your ${label} ${range.label} was ${money.format(summary[metric])}, including service charges.`;
}

module.exports = { answerAccountQuestion, dateRange, accountQuestionHelp: help };
