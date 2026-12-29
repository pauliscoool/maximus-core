// The language of the dashboard: /api/language saves it, /lang/<id>.js hands client/i18n.js the words.
import fs from 'node:fs';
import path from 'node:path';
import { load, save } from './settings.js';

export const LANGUAGES = { en: 'English', es: 'Spanish', tl: 'Filipino (Tagalog)', ru: 'Russian', uk: 'Ukrainian' };
export const language = () => (Object.hasOwn(LANGUAGES, load().language ?? '') ? load().language : 'en');

/** The script tags for <head>: the words come first, so a page is never shown in English and then changed. */
export function languageScripts() {
  const id = language();
  return `${id === 'en' ? '' : `<script src="/lang/${id}.js"></script>`}<script src="/i18n.js" data-lang="${id}"></script>`;
}

export function attachLanguage(app, { requireAuth, userCount, clientDir }) {
  // The setup page asks for the language before there is an account.
  app.put('/api/language', (req, res, next) => (userCount() === 0 ? next() : requireAuth(req, res, next)), (req, res) => {
    const id = req.body?.language;
    if (typeof id !== 'string' || !Object.hasOwn(LANGUAGES, id)) return res.status(400).json({ error: 'Unknown language.' });
    save({ language: id });
    res.json({ language: id });
  });
  app.get('/lang/:id.js', (req, res) => {
    const { id } = req.params;
    if (id === 'en' || !Object.hasOwn(LANGUAGES, id)) return res.sendStatus(404);
    res.set('Cache-Control', 'public, max-age=300, must-revalidate').type('js').send(`window.MAXIMUS_WORDS=${fs.readFileSync(path.join(clientDir, 'lang', `${id}.json`), 'utf8')}`);
  });
}
