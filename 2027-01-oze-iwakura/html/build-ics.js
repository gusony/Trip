// 由 reminders.html 的 EVENTS 產生靜態 .ics（iOS Safari 不收 blob:，必須是真的檔案）
// 用法：node build-ics.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');

// 內容有改，就把這裡改成當天日期＋兩位流水號。數字變大，重新匯入時行事曆才會用新的蓋掉舊的。
const VERSION = '2026122502';

const html = fs.readFileSync(path.join(__dirname, 'reminders.html'), 'utf8');
const data = html.match(/<script>([\s\S]*?)\/\* -+ 畫面 -+ \*\//)[1];
const { EVENTS, START, when, mapUrl } = new Function(data + ';return {EVENTS, START, when, mapUrl};')();

const utc = ms => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
const ymd = ms => utc(ms).slice(0, 8);
const esc = s => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');

// RFC 5545：每行最多 75 bytes，續行以空白開頭。for…of 依 code point 走，不會切壞中文和 emoji
const fold = line => {
  let out = '', n = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (n + b > 75) { out += '\r\n '; n = 1; }
    out += ch;
    n += b;
  }
  return out;
};

const alarm = (e, min) =>
  ['BEGIN:VALARM', `TRIGGER:${min ? '-' : ''}PT${min}M`, 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(e.name), 'END:VALARM'];

const vevent = e => {
  const t = Date.parse(e.start);
  const links = (e.map ? '\n\n📍 地圖：' + mapUrl(e) : '') + (e.link ? '\n\n🔗 官網：' + e.link : '');
  return [
    'BEGIN:VEVENT',
    `UID:${e.id}@oze2027.trip`,
    `DTSTAMP:${VERSION.slice(0, 8)}T000000Z`,
    `SEQUENCE:${VERSION}`,
    ...(e.days
      ? [`DTSTART;VALUE=DATE:${ymd(t)}`, `DTEND;VALUE=DATE:${ymd(t + e.days * 864e5)}`]
      : [`DTSTART:${utc(t)}`, `DTEND:${utc(t + e.min * 6e4)}`]),
    'SUMMARY:' + esc(e.icon + ' ' + e.name),
    ...(e.map ? ['LOCATION:' + esc(e.map)] : []),
    'DESCRIPTION:' + esc('【' + when(e) + '】\n\n' + e.desc + links),
    ...(e.map || e.link ? ['URL:' + (e.map ? mapUrl(e) : e.link)] : []),
    ...(e.alarm ? alarm(e, e.alarm) : []),
    ...(e.days ? [] : alarm(e, 0)),   // 整天的事件不設提醒，否則會在半夜 00:00 響
    'END:VEVENT'
  ];
};

const files = {
  all: EVENTS,
  pre: EVENTS.filter(e => e.start < START),
  post: EVENTS.filter(e => e.start >= START)
};
EVENTS.forEach(e => { files[e.id] = [e]; });

// 自檢：資料先過關才寫檔
EVENTS.forEach((e, i) => {
  assert(!isNaN(Date.parse(e.start)), e.id + ' 時間格式錯');
  assert(!e.days !== !e.min, e.id + ' 要有 days 或 min，不能都有或都沒有');
  assert(!i || EVENTS[i - 1].start.slice(0, 16) <= e.start.slice(0, 16), e.id + ' 沒有照時間排');
});
assert.strictEqual(Object.keys(files).length, EVENTS.length + 3, 'id 重複');

const outDir = path.join(__dirname, 'ics');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir);
for (const [name, list] of Object.entries(files)) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OZE2027//Trip Reminders//ZH-TW', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:尾瀬岩鞍滑雪 2027', 'X-WR-TIMEZONE:Asia/Tokyo', ...list.flatMap(vevent), 'END:VCALENDAR'
  ];
  const ics = lines.map(fold).join('\r\n') + '\r\n';
  assert(ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75), name + ' 有超過 75 bytes 的行');
  assert(!/獨旅|¥|NT\$/.test(ics.replace(/\r\n /g, '')), name + ' 出現獨旅或金額');
  fs.writeFileSync(path.join(outDir, name + '.ics'), ics);
}
console.log(`${EVENTS.length} 筆事件 → ics/ ${Object.keys(files).length} 個檔`);
