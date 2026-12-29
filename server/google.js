import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOKEN_PATH = path.join(__dirname, '..', 'tokens.json');

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/tasks.readonly',
];

/** googleapis is huge — load it only when a Google route actually runs. */
let googleApi = null;
async function loadGoogle() {
  if (!googleApi) {
    const mod = await import('googleapis');
    googleApi = mod.google;
  }
  return googleApi;
}

async function createOAuth2Client() {
  const google = await loadGoogle();
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

async function getAuthUrl() {
  const oauth2Client = await createOAuth2Client();
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
  });
}

async function getAuthenticatedClient() {
  const oauth2Client = await createOAuth2Client();

  if (!fs.existsSync(TOKEN_PATH)) {
    return null;
  }

  const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
  oauth2Client.setCredentials(tokens);

  oauth2Client.on('tokens', (newTokens) => {
    const existing = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
    const updated = { ...existing, ...newTokens };
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(updated, null, 2));
  });

  return oauth2Client;
}

async function saveTokens(code) {
  const oauth2Client = await createOAuth2Client();
  const { tokens } = await oauth2Client.getToken(code);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
  return tokens;
}

function isAuthorized() {
  return fs.existsSync(TOKEN_PATH);
}

async function fetchRecentEmails() {
  const auth = await getAuthenticatedClient();
  if (!auth) return [];

  try {
    const google = await loadGoogle();
    const gmail = google.gmail({ version: 'v1', auth });
    const since = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);

    const listRes = await gmail.users.messages.list({
      userId: 'me',
      q: `after:${since} in:inbox`,
      maxResults: 15,
    });

    const messages = listRes.data.messages || [];
    if (messages.length === 0) return [];

    const emails = await Promise.all(
      messages.map(async (msg) => {
        const detail = await gmail.users.messages.get({
          userId: 'me',
          id: msg.id,
          format: 'metadata',
          metadataHeaders: ['Subject', 'From', 'Date'],
        });

        const headers = detail.data.payload.headers;
        const subject = headers.find((h) => h.name === 'Subject')?.value || '(no subject)';
        const from = headers.find((h) => h.name === 'From')?.value || 'Unknown';
        const date = headers.find((h) => h.name === 'Date')?.value || '';
        const snippet = detail.data.snippet || '';

        return { subject, from, date, snippet };
      })
    );

    return emails;
  } catch (err) {
    console.error('Gmail fetch error:', err.message);
    return [];
  }
}

async function fetchTodayEvents() {
  const auth = await getAuthenticatedClient();
  if (!auth) return [];

  try {
    const google = await loadGoogle();
    const calendar = google.calendar({ version: 'v3', auth });
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

    const res = await calendar.events.list({
      calendarId: 'primary',
      timeMin: startOfDay.toISOString(),
      timeMax: endOfDay.toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
    });

    return (res.data.items || []).map((event) => ({
      title: event.summary || '(untitled)',
      start: event.start?.dateTime || event.start?.date || '',
      end: event.end?.dateTime || event.end?.date || '',
      description: event.description || '',
    }));
  } catch (err) {
    console.error('Calendar fetch error:', err.message);
    return [];
  }
}

async function fetchOpenTasks() {
  const auth = await getAuthenticatedClient();
  if (!auth) return [];

  try {
    const google = await loadGoogle();
    const tasks = google.tasks({ version: 'v1', auth });

    const listsRes = await tasks.tasklists.list({ maxResults: 5 });
    const lists = listsRes.data.items || [];

    const allTasks = [];

    for (const list of lists) {
      const tasksRes = await tasks.tasks.list({
        tasklist: list.id,
        showCompleted: false,
        maxResults: 20,
      });

      const items = (tasksRes.data.items || []).map((t) => ({
        title: t.title || '(untitled)',
        due: t.due || null,
        notes: t.notes || '',
        list: list.title,
      }));

      allTasks.push(...items);
    }

    return allTasks;
  } catch (err) {
    console.error('Tasks fetch error:', err.message);
    return [];
  }
}

async function createTask({ title, notes = '', due = null }) {
  const auth = await getAuthenticatedClient();
  if (!auth) throw new Error('Google not authorized');

  const google = await loadGoogle();
  const tasks = google.tasks({ version: 'v1', auth });
  const listsRes = await tasks.tasklists.list({ maxResults: 1 });
  const listId = listsRes.data.items?.[0]?.id;
  if (!listId) throw new Error('No task list found');

  const body = { title, notes };
  if (due) body.due = new Date(due).toISOString();

  const res = await tasks.tasks.insert({ tasklist: listId, requestBody: body });
  return res.data;
}

export {
  getAuthUrl,
  saveTokens,
  isAuthorized,
  fetchRecentEmails,
  fetchTodayEvents,
  fetchOpenTasks,
  createTask,
};
