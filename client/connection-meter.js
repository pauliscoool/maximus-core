// The word and the number that say how good the connection is: green, yellow or red. The number is the delay to the dashboard and back.
// connectionMeter(wordElement, numberElement, isPoor) returns set(is, words): is = 'live', 'busy' or 'off'.
window.connectionMeter = (word, number, isPoor = () => false) => {
  const GOOD = 100, WEAK = 300; // milliseconds: up to 100 a mouse feels direct, from 300 on it is hard to use
  const levelOf = (ms) => (ms <= GOOD ? 'good' : ms <= WEAK ? 'weak' : 'bad');
  let is = 'off', words = '', times = [], timer = 0, turn = 0, drawn = '';

  function draw() {
    const known = is === 'live' && times.length > 0;
    const ms = known ? [...times].sort((a, b) => a - b)[times.length >> 1] : 0; // the middle one: a single hiccup is not a bad connection
    const own = levelOf(ms);
    const level = is === 'busy' ? 'weak' : is === 'off' ? 'bad' : own === 'good' && isPoor() ? 'weak' : own;
    const says = is === 'live' ? { good: 'Live', weak: 'Slow', bad: 'Very slow' }[level] : words;
    if (drawn !== says) word.textContent = drawn = says; // only when it changes: it is read aloud
    word.dataset.is = is;
    word.dataset.level = level;
    number.hidden = !known;
    number.dataset.level = own;
    number.textContent = ms === Infinity ? '–' : `${Math.max(1, Math.round(ms))} ms`;
  }
  async function ping() {
    const from = performance.now();
    try {
      await (await fetch('/api/ready', { cache: 'no-store', signal: AbortSignal.timeout(4000) })).arrayBuffer();
      return performance.now() - from;
    } catch { return Infinity; }
  }
  async function measure(mine, first) {
    if (!document.hidden) {
      const ms = await ping();
      if (mine !== turn) return;
      if (!first && !document.hidden) times = [...times, ms].slice(-5); // the first one also pays for opening the connection
      draw();
    }
    timer = setTimeout(measure, first ? 0 : 2000, mine);
  }
  return (next, text = '') => {
    words = text;
    if (next !== is) {
      is = next;
      turn += 1;
      clearTimeout(timer);
      times = [];
      if (is === 'live') measure(turn, true);
    }
    draw();
  };
};
