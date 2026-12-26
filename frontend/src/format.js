const CURRENCY = 'INR';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: CURRENCY });
const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export const formatMoney = (minorUnits) => money.format(minorUnits / 100);
export const formatTime = (iso) => time.format(new Date(iso));
export const formatDateTime = (iso) => dateTime.format(new Date(iso));
export const shortId = (id) => id.slice(0, 8).toUpperCase();
export const sentence = (code) => code[0] + code.slice(1).toLowerCase().replaceAll('_', ' ');
