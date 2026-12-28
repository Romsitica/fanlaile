export const fmtMoney = (cents) => '¥' + (Number(cents || 0) / 100).toFixed(2);

export const centsToYuan = (cents) => (Number(cents || 0) / 100).toFixed(2);

export const yuanToCents = (yuan) => {
  const num = Number(yuan);
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
};

export const qs = (params) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const text = search.toString();
  return text ? '?' + text : '';
};
