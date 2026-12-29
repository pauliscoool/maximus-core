import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import readline from 'readline';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load env variables
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)\s*$/);
    if (match) {
      const key = match[1];
      let value = match[2].trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      process.env[key] = value;
    }
  });
}

const selfTermId = process.argv[2] || '';
const apiKey = process.env.OPENAI_API_KEY;
const modelName = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const dashboardPort = process.env.PORT || 47821;
const seedPath = selfTermId
  ? path.join(os.tmpdir(), `assistant-agentone-terms-${selfTermId}.json`)
  : '';

let targetedIndex = null; // direct target
let terminalList = []; // list of { id, label }

function normalizeTermList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((t) => t && t.id && t.id !== selfTermId)
    .map((t) => ({ id: t.id, label: t.label || t.id }));
}

/** Prefer dashboard-seeded list (written via authenticated /api/agentone/seed). */
function readSeedTerminals() {
  if (!seedPath || !fs.existsSync(seedPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    try { fs.unlinkSync(seedPath); } catch {}
    return normalizeTermList(raw.terminals || raw);
  } catch {
    try { fs.unlinkSync(seedPath); } catch {}
    return null;
  }
}

function listSocketTerminals() {
  const roots = [os.tmpdir(), '/tmp'];
  const seen = new Set();
  const out = [];
  for (const root of roots) {
    let files = [];
    try { files = fs.readdirSync(root); } catch { continue; }
    for (const f of files) {
      if (!f.startsWith('assistant-term-') || !f.endsWith('.sock')) continue;
      const id = f.slice('assistant-term-'.length, -'.sock'.length);
      if (!id || id === selfTermId || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: `Terminal ${id.slice(-4)}` });
    }
  }
  return out;
}

async function fetchTerminals({ allowSeed = true } = {}) {
  if (allowSeed) {
    const seeded = readSeedTerminals();
    if (seeded && seeded.length) return seeded;
  }

  try {
    const res = await fetch(`http://127.0.0.1:${dashboardPort}/api/terminals`);
    if (res.ok) {
      return normalizeTermList(await res.json());
    }
    if (res.status === 401) {
      console.log('\x1b[33m[Warning] Terminal API needs auth from this process; using local sockets.\x1b[0m');
    } else {
      console.log(`\x1b[33m[Warning] Terminal API returned ${res.status}; using local sockets.\x1b[0m`);
    }
  } catch (err) {
    console.log(`\x1b[33m[Warning] Dashboard API unreachable (${err.message}); using local sockets.\x1b[0m`);
  }

  return listSocketTerminals();
}

function resolveTermSocket(termId) {
  const candidates = [
    path.join(os.tmpdir(), `assistant-term-${termId}.sock`),
    path.join('/tmp', `assistant-term-${termId}.sock`),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function sendCommandToTerminal(termId, cmd) {
  return new Promise((resolve, reject) => {
    const socketPath = resolveTermSocket(termId);
    if (!socketPath) {
      return reject(new Error(`Socket file not found for ${termId}`));
    }
    const client = net.createConnection({ path: socketPath }, () => {
      // Send input command
      const payload = JSON.stringify({ type: 'input', data: cmd + '\r' }) + '\n';
      client.write(payload);
      client.end();
      resolve();
    });
    client.on('error', err => {
      reject(err);
    });
  });
}

async function handleAIOrchestration(userMessage) {
  if (!apiKey) {
    console.log('\x1b[31m[Error] OPENAI_API_KEY is not set — AI orchestration unavailable. Use /list, /send, /broadcast instead.\x1b[0m');
    return;
  }
  
  console.log('\x1b[36mThinking...\x1b[0m');
  
  // Refresh terminals list (API / sockets — seed already consumed at startup)
  terminalList = await fetchTerminals({ allowSeed: false });
  if (!terminalList.length) {
    console.log('\x1b[33m[Warning] No other terminals to control. Open another tab, then type /list.\x1b[0m');
    return;
  }
  
  const terminalsDescription = terminalList.map((t, idx) => 
    `Index ${idx + 1}: Label "${t.label}" (ID: "${t.id}")`
  ).join('\n');
  
  const systemPrompt = `You are "Agent One", the manager AI of a multi-terminal dashboard.
You can execute shell commands in other active terminals.
The user will send you instructions in natural language.
Here are the current active terminals under your control:
${terminalsDescription || 'None'}

You can run commands in these terminals by outputting special action tags in your response.
To send a command to a specific terminal, use the format:
[SEND <index>: <command>]
For example, to run "git status" in terminal 2, output:
[SEND 2: git status]

To broadcast a command to all terminals, use the format:
[BROADCAST: <command>]

You can output multiple actions in a single response.
Explain your reasoning briefly to the user, list what actions you are taking, and include the action tags exactly.
Keep responses concise, clear, and professional.`;

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: modelName === 'gpt-5.4' ? 'gpt-4o-mini' : modelName, // safe fallback for gpt-5.4
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage }
        ],
        temperature: 0.1
      })
    });
    
    if (!res.ok) {
      throw new Error(`OpenAI API returned status ${res.status}`);
    }
    
    const data = await res.json();
    const reply = data.choices[0].message.content;
    
    // Print AI reply
    console.log('\n' + reply + '\n');
    
    // Parse action tags
    const sendRegex = /\[SEND\s+(\d+)\s*:\s*([^\]]+)\]/g;
    const broadcastRegex = /\[BROADCAST\s*:\s*([^\]]+)\]/g;
    
    let match;
    // Handle broadcasts
    while ((match = broadcastRegex.exec(reply)) !== null) {
      const cmd = match[1].trim();
      console.log(`\x1b[32m[Executing] Broadcasting to all terminals: "${cmd}"\x1b[0m`);
      for (const t of terminalList) {
        await sendCommandToTerminal(t.id, cmd).catch(e => {});
      }
    }
    
    // Handle sends
    while ((match = sendRegex.exec(reply)) !== null) {
      const idx = parseInt(match[1], 10);
      const cmd = match[2].trim();
      const targetTerm = terminalList[idx - 1];
      if (targetTerm) {
        console.log(`\x1b[32m[Executing] Sending to Terminal ${idx} ("${targetTerm.label}"): "${cmd}"\x1b[0m`);
        await sendCommandToTerminal(targetTerm.id, cmd).catch(err => {
          console.log(`\x1b[31m[Error] Failed to send command: ${err.message}\x1b[0m`);
        });
      } else {
        console.log(`\x1b[31m[Warning] Terminal index ${idx} is invalid.\x1b[0m`);
      }
    }
  } catch (err) {
    console.error('\x1b[31mAI Orchestration error:\x1b[0m', err.message);
  }
}

async function startCLI() {
  terminalList = await fetchTerminals({ allowSeed: true });
  
  console.log('\x1b[35m==================================================\x1b[0m');
  console.log('\x1b[1m\x1b[36m             AGENT ONE - TERMINAL MANAGER         \x1b[0m');
  console.log('\x1b[35m==================================================\x1b[0m');
  console.log('Manager session active. Controls all other terminals.');
  console.log('Type \x1b[33m/help\x1b[0m to list available commands.');
  if (!terminalList.length) {
    console.log('\x1b[33m[Error] No other terminals found. Open another dashboard tab, then type /list.\x1b[0m');
  } else {
    console.log(`Tracking ${terminalList.length} terminal(s). Type /list to see them.`);
  }
  if (apiKey) {
    console.log('AI Orchestration mode is active. Type natural language to orchestrate.');
  } else {
    console.log('\x1b[31m[Error] OPENAI_API_KEY not configured — AI mode off. Slash commands still work.\x1b[0m');
  }
  console.log('\x1b[35m--------------------------------------------------\x1b[0m\n');
  
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '\x1b[1m\x1b[35mAgentOne> \x1b[0m'
  });
  
  rl.prompt();
  
  rl.on('line', async line => {
    const trimmed = line.trim();
    if (!trimmed) {
      rl.prompt();
      return;
    }
    
    // Slash commands
    if (trimmed.startsWith('/')) {
      const parts = trimmed.split(/\s+/);
      const cmd = parts[0].toLowerCase();
      const argsStr = trimmed.slice(parts[0].length).trim();
      
      if (cmd === '/help') {
        console.log('\nAvailable commands:');
        console.log('  \x1b[33m/list\x1b[0m or \x1b[33m/status\x1b[0m          List controllable terminals');
        console.log('  \x1b[33m/send <index> <cmd>\x1b[0m    Send command to a specific terminal');
        console.log('  \x1b[33m/<index> <cmd>\x1b[0m         Shortcut for send (e.g. /2 ls)');
        console.log('  \x1b[33m/broadcast <cmd>\x1b[0m       Send command to all terminals');
        console.log('  \x1b[33m/target <index>\x1b[0m        Set default target terminal for raw commands');
        console.log('  \x1b[33m/target clear\x1b[0m          Clear targeted terminal');
        console.log('  \x1b[33m/help\x1b[0m                  Show this help menu\n');
      } 
      else if (cmd === '/list' || cmd === '/status') {
        terminalList = await fetchTerminals({ allowSeed: false });
        console.log('\nControllable terminals:');
        if (terminalList.length === 0) {
          console.log('  (No other terminals active — open another tab in the dashboard)');
        } else {
          terminalList.forEach((t, idx) => {
            const isTargeted = targetedIndex === (idx + 1) ? '\x1b[32m(TARGETED)\x1b[0m ' : '';
            console.log(`  [${idx + 1}] ${isTargeted}${t.label} (ID: ${t.id})`);
          });
        }
        console.log('');
      } 
      else if (cmd === '/target') {
        if (argsStr.toLowerCase() === 'clear') {
          targetedIndex = null;
          console.log('Target cleared.');
        } else {
          const idx = parseInt(argsStr, 10);
          if (isNaN(idx) || idx < 1 || idx > terminalList.length) {
            console.log('\x1b[31mInvalid target index.\x1b[0m');
          } else {
            targetedIndex = idx;
            console.log(`Target set to Terminal ${idx} ("${terminalList[idx - 1].label}").`);
          }
        }
      }
      else if (cmd === '/broadcast') {
        if (!argsStr) {
          console.log('\x1b[31mUsage: /broadcast <command>\x1b[0m');
        } else {
          terminalList = await fetchTerminals({ allowSeed: false });
          if (!terminalList.length) {
            console.log('\x1b[31mNo terminals to broadcast to. Open another tab, then /list.\x1b[0m');
          } else {
            console.log(`\x1b[32mBroadcasting "${argsStr}" to all ${terminalList.length} terminals...\x1b[0m`);
            for (const t of terminalList) {
              await sendCommandToTerminal(t.id, argsStr).catch(e => {});
            }
          }
        }
      }
      else if (/^\/\d+$/.test(cmd)) {
        // Shortcut /N cmd
        const idx = parseInt(cmd.slice(1), 10);
        if (idx < 1 || idx > terminalList.length) {
          console.log(`\x1b[31mInvalid terminal index ${idx}.\x1b[0m`);
        } else if (!argsStr) {
          console.log(`\x1b[31mUsage: /${idx} <command>\x1b[0m`);
        } else {
          const targetTerm = terminalList[idx - 1];
          console.log(`Sending "${argsStr}" to Terminal ${idx} ("${targetTerm.label}")...`);
          await sendCommandToTerminal(targetTerm.id, argsStr).catch(err => {
            console.log(`\x1b[31mError: ${err.message}\x1b[0m`);
          });
        }
      }
      else if (cmd === '/send') {
        const sendParts = argsStr.split(/\s+/);
        const idx = parseInt(sendParts[0], 10);
        const cmdStr = argsStr.slice(sendParts[0]?.length || 0).trim();
        if (isNaN(idx) || idx < 1 || idx > terminalList.length || !cmdStr) {
          console.log('\x1b[31mUsage: /send <index> <command>\x1b[0m');
        } else {
          const targetTerm = terminalList[idx - 1];
          console.log(`Sending "${cmdStr}" to Terminal ${idx} ("${targetTerm.label}")...`);
          await sendCommandToTerminal(targetTerm.id, cmdStr).catch(err => {
            console.log(`\x1b[31mError: ${err.message}\x1b[0m`);
          });
        }
      }
      else {
        console.log('\x1b[31mUnknown command. Type /help for help.\x1b[0m');
      }
    } 
    // Target mode direct forwarding
    else if (targetedIndex !== null) {
      const targetTerm = terminalList[targetedIndex - 1];
      if (targetTerm) {
        console.log(`Forwarding directly to Terminal ${targetedIndex} ("${targetTerm.label}")...`);
        await sendCommandToTerminal(targetTerm.id, trimmed).catch(err => {
          console.log(`\x1b[31mError: ${err.message}\x1b[0m`);
        });
      } else {
        console.log('\x1b[31mTargeted terminal no longer active. Target cleared.\x1b[0m');
        targetedIndex = null;
      }
    } 
    // AI Orchestration
    else {
      await handleAIOrchestration(trimmed);
    }
    
    rl.prompt();
  });
  
  rl.on('close', () => {
    console.log('\nAgent One session closed.');
    process.exit(0);
  });
}

startCLI();
