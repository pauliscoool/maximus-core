// The page behind an invitation link (server/users.js makes the link): a new account, or a new password for one.
const $ = (id) => document.getElementById(id);
MaximusLanguage.mount($('language'));
const code = new URLSearchParams(location.search).get('code') || '';
history.replaceState(null, '', '/join'); // the link is a key: not in the address bar, the history or a screenshot
const sections = [...document.querySelectorAll('section')], bars = [...document.querySelectorAll('.bars i')];
const look = { color: People.COLORS[Math.floor(Math.random() * People.COLORS.length)] };
let step = 0, person = null, editor = null;

function show(n) {
  step = n;
  sections.forEach((s, i) => s.classList.toggle('on', i === n));
  bars.forEach((b, i) => b.classList.toggle('on', i <= n));
  if (n) sections[n].querySelector('input:not([type=file]):not([type=color])')?.focus();
}
function problem(message) {
  for (const box of document.querySelectorAll('.error')) { box.textContent = message; box.style.display = message ? 'block' : 'none'; }
}
const valid = () => {
  const bad = [...sections[1].querySelectorAll('input')].find((i) => !i.closest('[hidden]') && !i.checkValidity());
  bad?.reportValidity();
  return !bad;
};
async function join() {
  problem('');
  const buttons = document.querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const { name, email, password } = Object.fromEntries(new FormData($('form')));
    const res = await fetch('/auth/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, password, ...(person.joined ? {} : { name, email, ...look, ...(look.picture ? { picture: look.picture.split(',')[1] } : {}) }) }),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    location.replace('/dashboard');
  } catch (err) {
    buttons.forEach((b) => { b.disabled = false; });
    if (/email|password/i.test(err.message)) show(1);
    problem(err.message);
  }
}
function forward() {
  problem('');
  if (step === 0) return show(1);
  if (step === 1 && !valid()) return undefined;
  if (step === 2 || person.joined) return join();
  const me = { id: 0, name: $('name').value.trim(), ...look };
  if (editor) editor.set(me);
  else editor = People.look($('look'), me, async (change) => { Object.assign(look, change); if (change.picture === null) delete look.picture; return { id: 0, name: $('name').value.trim(), ...look }; });
  return show(2);
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-next], #next')) forward(); else if (e.target.closest('[data-back]')) show(step - 1); });
$('form').addEventListener('submit', (e) => { e.preventDefault(); forward(); });

show(0);
fetch(`/api/join?code=${encodeURIComponent(code)}`).then(async (res) => {
  person = await res.json();
  if (!res.ok) throw new Error(person.error);
  $('hello').textContent = person.joined ? `Welcome back, ${person.name}` : `Hello, ${person.name}`;
  $('about').textContent = person.joined ? 'Choose a new password. Your other devices are signed out.' : `${person.from} shares this dashboard with you. This is what you can use:`;
  if (person.joined) {
    $('new-person').hidden = true;
    bars[2].remove();
    $('account').textContent = 'Choose a new password';
    $('next').textContent = 'Save and open the dashboard';
  } else {
    $('perks').append(People.chips(person.access));
    $('name').value = person.name;
  }
  if (person.signedInAs) { $('other').hidden = false; $('other').textContent = `This browser is signed in as ${person.signedInAs}. Going on signs them out here.`; }
  $('start').hidden = false;
}).catch((err) => {
  $('hello').textContent = 'This link does not open';
  $('about').textContent = /fetch|JSON/i.test(err.message) ? 'Could not reach the dashboard. Is it still running?' : err.message;
});
