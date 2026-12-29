import { fetchRecentEmails, fetchTodayEvents, fetchOpenTasks } from './google.js';
import { fetchDailyVerse } from './bible.js';
import { chat } from './claude.js';
import { createConversation, deleteConversation } from './chatdb.js';

const BRIEFING_SESSION = 'morning_briefing';

async function assembleBriefing() {
  console.log('Assembling morning briefing...');

  const [emails, events, tasks, verse] = await Promise.all([
    fetchRecentEmails(),
    fetchTodayEvents(),
    fetchOpenTasks(),
    fetchDailyVerse(),
  ]);

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  let prompt = `Good morning! Today is ${dateStr}. Please give me my morning briefing.\n\n`;

  prompt += `TODAY'S BIBLE VERSE:\n"${verse.text}" — ${verse.reference}\n\n`;

  if (events.length > 0) {
    prompt += `TODAY'S CALENDAR EVENTS:\n`;
    events.forEach((e) => {
      const start = e.start ? new Date(e.start).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : 'All day';
      prompt += `- ${e.title} at ${start}\n`;
      if (e.description) prompt += `  Notes: ${e.description}\n`;
    });
    prompt += '\n';
  } else {
    prompt += `TODAY'S CALENDAR: No events scheduled.\n\n`;
  }

  if (tasks.length > 0) {
    prompt += `OPEN TASKS:\n`;
    tasks.forEach((t) => {
      prompt += `- [${t.list}] ${t.title}`;
      if (t.due) prompt += ` (due: ${new Date(t.due).toLocaleDateString()})`;
      prompt += '\n';
    });
    prompt += '\n';
  } else {
    prompt += `OPEN TASKS: None.\n\n`;
  }

  if (emails.length > 0) {
    prompt += `RECENT EMAILS (last 24 hours):\n`;
    emails.forEach((e) => {
      prompt += `- From: ${e.from}\n  Subject: ${e.subject}\n  Preview: ${e.snippet}\n`;
    });
    prompt += '\n';
  } else {
    prompt += `RECENT EMAILS: Inbox is clear.\n\n`;
  }

  prompt += `Please structure your response as:
1. A short devotional reflection on today's verse (2-3 sentences, make it personal and applicable to my day)
2. Email triage — what needs a reply today, what can wait
3. Suggested schedule for the day based on my calendar and tasks
4. A short closing prayer (2-3 sentences)

Keep it practical and energizing. I want to start the day ready to move.`;

  const briefingConvId = createConversation('Morning Briefing');

  try {
    const briefingText = await chat(briefingConvId, prompt);
    deleteConversation(briefingConvId);
    console.log('Morning briefing ready.');
    return {
      briefing: briefingText,
      verse,
      emailCount: emails.length,
      eventCount: events.length,
      taskCount: tasks.length,
      generatedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.error('Briefing generation error:', err.message);
    throw err;
  }
}

export { assembleBriefing, BRIEFING_SESSION };
