const periods = {
  today: /\btoday\b/i,
  yesterday: /\byesterday\b/i,
  this_week: /\b(?:this|current) week\b/i,
  last_week: /\b(?:last|previous) week\b/i,
  this_month: /\b(?:this|current) month\b|\bmonth to date\b/i,
  last_month: /\b(?:last|previous) month\b/i,
  this_year: /\b(?:this|current) year\b|\byear to date\b/i,
  last_year: /\b(?:last|previous) year\b/i,
  last_7_days: /\b(?:last|past) 7 days\b/i,
  last_30_days: /\b(?:last|past) 30 days\b/i,
  all_time: /\b(?:all time|ever|overall|to date)\b/i,
};

function metricFor(command) {
  const accountContext = /\b(?:my|i|easyeats|order count|(?:paid|pending|completed) orders|average paid order)\b/i.test(command) ||
    Object.values(periods).some((pattern) => pattern.test(command));
  if (!accountContext) return null;
  if (/\b(?:average|typical)\b.*\b(?:spend|spent|orders?|paid)\b/i.test(command)) return 'average';
  if (/\b(?:largest|biggest|most expensive|highest.value)\b.*\border\b/i.test(command)) return 'largest';
  if (/\b(?:how many|number of|count|total)\b.*\borders\b|\border count\b/i.test(command)) return 'count';
  if (/\b(?:my spend(?:ing)?|total spend(?:ing)?|(?:total|amount) paid|compare (?:my )?spend(?:ing)?|how much\b.*\bi (?:spend|spent|pay|paid))\b/i.test(command) &&
      !/\bspen[dt]\b[^?]*\btime\b/i.test(command.replace(/\ball time\b/ig, ''))) return 'spending';
  return null;
}

function accountIntent(messages) {
  const command = messages.at(-1);
  const period = Object.keys(periods).find((name) => periods[name].test(command));
  let metric = metricFor(command);
  const followUp = period && /^(?:(?:and|for|what about|how about|same for)\s+)?(?:this|current|last|previous|today|yesterday|past|all time|overall)\b/i.test(command);
  if (!metric && followUp) metric = metricFor(messages.at(-2) || '');
  if (!metric && /^compare (?:this month (?:to|with|and) last month|last month (?:to|with|and) this month)[?.!]?$/i.test(command)) metric = 'spending';
  if (!metric) return null;

  const supportedPeriods = Object.keys(periods).filter((name) => periods[name].test(command));
  if (metric === 'spending' && /\b(?:compare|vs\.?|versus|compared to|compared with)\b/i.test(command)) {
    return supportedPeriods.every((name) => name === 'this_month' || name === 'last_month') &&
      !/\b(?:week|year|quarter|days|weeks|years)\b/i.test(command)
      ? { action: 'account_summary', metric: 'compare', period: 'this_month' }
      : { action: 'account_help' };
  }
  if (supportedPeriods.length > 1 && !/\b(?:month|year) to date\b/i.test(command)) return { action: 'account_help' };
  if ((!period && /\b(?:week|month|year|quarter|days|weeks|months|years|between|since|during|before|after|in (?:january|february|march|april|may|june|july|august|september|october|november|december))\b/i.test(command)) ||
      (metric !== 'count' && /\bon\b/i.test(command.replace(/\bon EasyEats\b/ig, '').replace(/\bon (?:this|last|today)\b/ig, '')))) {
    return { action: 'account_help' };
  }
  const statusText = followUp && !metricFor(command) ? (messages.at(-2) || '') : command;
  const status = statusText.match(/\b(pending|completed|paid) orders\b|\borders?\b[^?]*\b(pending|completed|paid)\b/i);
  return { action: 'account_summary', metric, period: period || 'all_time', status: (status?.[1] || status?.[2])?.toLowerCase() };
}

function needsAccountRecords(message) {
  return /\bmy (?:recent |previous |last |latest |pending |paid |completed )?(?:spending|orders?|receipts?|payments?|refunds?|balance|transactions?|purchases?|cart|account)\b/i.test(message) ||
    /\b(?:did|have|had) i (?:spend|spent|pay|paid|order|ordered|buy|bought|purchase|purchased)\b/i.test(message);
}

module.exports = { accountIntent, needsAccountRecords };
