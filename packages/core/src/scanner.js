// 第 0 章第一道防线：写入前的秘密扫描与三级分级。
// 一期实现设计三层中的前两层（模式库 + 正则）；模型复核层在 core 里留有接口位。
// 铁律：绝密级命中 → 整条拒绝落盘，只记指针；本模块对绝密，只返回类别。

export const SECRET = 'secret';
export const CONTROLLED = 'controlled';
export const PUBLIC = 'public';

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK = '10X98765432';

export function luhnValid(digits) {
if (!/^\d{13,19}$/.test(digits)) return false;
let sum = 0, dbl = false;
for (let i = digits.length - 1; i >= 0; i--) {
let d = digits.charCodeAt(i) - 48;
if (dbl) { d *= 2; if (d > 9) d -= 9;}
sum += d; dbl =!dbl;
}
return sum % 10 === 0;
}

export function idCardValid(s) {
if (!/^\d{17}[\dXx]$/.test(s)) return false;
let sum = 0;
for (let i = 0; i < 17; i++) sum += (s.charCodeAt(i) - 48) * ID_WEIGHTS[i];
return ID_CHECK[sum % 11] === s[17].toUpperCase();
}

function birthdatePlausible(id) {
const y = Number(id.slice(6, 10)), mo = Number(id.slice(10, 12)), d = Number(id.slice(12, 14));
if (y < 1900 || y > new Date().getFullYear()) return false;
if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
const dt = new Date(y, mo - 1, d);
return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

// 已知形态的密钥/令牌（模式库层）
const SECRET_PATTERNS = [
{ category: 'private_key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH)?PRIVATE KEY-----/},
{ category: 'token', re: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/}, // JWT
{ category: 'api_key', re: /\bsk-[A-Za-z0-9_-]{16,}/}, // OpenAI 风格
{ category: 'api_key', re: /\bAKIA[0-9A-Z]{16}\b/}, // AWS Access Key
{ category: 'api_key', re: /\bghp_[A-Za-z0-9]{30,}\b/}, // GitHub PAT（经典）
{ category: 'api_key', re: /\bgithub_pat_[A-Za-z0-9_]{20,}/}, // GitHub PAT（细粒度）
{ category: 'token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/}, // Slack
{ category: 'api_key', re: /\bAIza[0-9A-Za-z_-]{35}\b/}, // Google API Key
{ category: 'token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i},
];

// 带标签的赋值（正则层）：标签 + 分隔符 + 值
const LABELED = [
{ category: 'password', re: /(?:密码|口令|password|passwd|pwd)\s*(?:[:=：]|是)\s*["']?[^\s"',;，；。]{4,}/i},
{ category: 'api_key', re: /(?:api[_-]?key|apikey|密钥)\s*(?:[:=：]|是)\s*["']?[^\s"',;，；。]{8,}/i},
{ category: 'token', re: /(?:access[_-]?key|secret(?:[_-]?key)?|token|令牌)\s*(?:[:=：]|是)\s*["']?[^\s"',;，；。]{8,}/i},
{ category: 'otp', re: /(?:验证码|动态码|短信码|otp)\s*(?:[:=：]|是)?\s*\d{4,8}\b/i},
];

function findDigitSequences(text) {
// 13-19 位数字（可带空格/连字符分隔），用于银行卡与证件号检测
const out = [];
const re = /\d(?:[ -]?\d){12,18}/g;
let m;
while ((m = re.exec(text))!== null) out.push(m[0].replace(/[ -]/g, ''));
return out;
}

export function scanSecrets(text) {
const t = String(text || '');
const hits = [];
const seen = new Set();
const add = (category) => { if (!seen.has(category)) { seen.add(category); hits.push({ category});}};
for (const p of SECRET_PATTERNS) if (p.re.test(t)) add(p.category);
for (const p of LABELED) if (p.re.test(t)) add(p.category);
// 证件号：18 位（含校验位 X），校验和通过或出生日期合理即按绝密处理（宁严勿漏，见第 0 章）
const idRe = /\b\d{17}[\dXx]\b/g;
let im;
while ((im = idRe.exec(t))!== null) {
if (idCardValid(im[0]) || birthdatePlausible(im[0])) { add('id_number'); break;}
}
// 银行卡：数字序列 + Luhn 校验（排除已判定为证件号的 18 位）
for (const digits of findDigitSequences(t)) {
if (digits.length === 18 && /^\d{17}[\dXx]$/.test(digits)) continue;
if (luhnValid(digits)) { add('bank_card'); break;}
}
return hits;
}

// 受控级形态：联系方式、账号名、订单号、地址（带标签）
const CONTROLLED_PATTERNS = [
{ kind: 'phone', re: /\b1[3-9]\d{9}\b/g},
// A13（审计）：电话形态补全——旧正则只认大陆手机号，座机与国际号不脱敏
// 即落盘。座机认「区号-号码」与「(区号)号码」两种带分隔形态（裸 0 开头长
// 数字串不开口，避免误伤订单号类数字）；国际号认 +国码 的连写与分组形态。
// 重叠 span 由 scanControlled 按起始位保留先到者，+86 手机号会被国际形态
// 整段先占，不与大陆形态打架。
{ kind: 'phone', re: /\b0\d{2,3}-\d{7,8}\b/g},
{ kind: 'phone', re: /\(0\d{2,3}\)\s?\d{7,8}\b/g},
{ kind: 'phone', re: /\+\d{8,15}\b/g},
{ kind: 'phone', re: /\+\d{1,3}(?:[\s-]\d{2,4}){2,4}\b/g},
{ kind: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g},
{ kind: 'order_no', re: /(?:订单号|订单|单号|order)\s*[:：#]?\s*([A-Za-z0-9][A-Za-z0-9-]{7,})/gi, group: 1},
{ kind: 'account', re: /(?:账号|账户|用户名|户名|收款人)\s*[:：]\s*([^\s,;，；。]{2,32})/g, group: 1},
{ kind: 'address', re: /(?:地址|住址|收货地址)\s*[:：]\s*([^\n,;，；。]{4,64})/g, group: 1},
];

export function maskValue(v, keepLast = 4) {
const s = String(v);
if (s.length <= keepLast) return '****';
return '*'.repeat(Math.min(s.length - keepLast, 12)) + s.slice(-keepLast);
}

export function scanControlled(text, keepLast = 4) {
const t = String(text || '');
const spans = [];
for (const p of CONTROLLED_PATTERNS) {
p.re.lastIndex = 0;
let m;
while ((m = p.re.exec(t))!== null) {
const value = p.group? m[p.group]: m[0];
if (!value) continue;
const start = p.group? m.index + m[0].indexOf(value): m.index;
spans.push({ kind: p.kind, value, masked: maskValue(value, keepLast), start, end: start + value.length});
if (m[0].length === 0) p.re.lastIndex++;
}
}
spans.sort((a, b) => a.start - b.start);
// 去重叠（保留先出现者）
const clean = [];
let lastEnd = -1;
for (const s of spans) { if (s.start >= lastEnd) { clean.push(s); lastEnd = s.end;}}
return clean;
}

export function redactControlled(text, keepLast = 4) {
const t = String(text || '');
const spans = scanControlled(t, keepLast);
if (!spans.length) return { text: t, spans: []};
let out = '', pos = 0;
for (const s of spans) { out += t.slice(pos, s.start) + s.masked; pos = s.end;}
out += t.slice(pos);
return { text: out, spans: spans.map(({ kind, value, masked}) => ({ kind, value, masked}))};
}

// 三级分级：绝密 > 受控 > 普通
export function classifyText(text, keepLast = 4) {
const secrets = scanSecrets(text);
if (secrets.length) return { level: SECRET, secrets, controlled: []};
const controlled = scanControlled(text, keepLast);
if (controlled.length) return { level: CONTROLLED, secrets: [], controlled};
return { level: PUBLIC, secrets: [], controlled: []};
}
