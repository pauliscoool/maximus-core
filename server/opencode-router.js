export const AUTO_POOL = [
  { id: 'opencode-go/minimax-m3', label: 'MiniMax M3', cost: 0, strengths: ['trivial', 'greeting', 'simple'] },
  { id: 'opencode/muse-spark-1.2-contributor-free', label: 'Muse Spark 1.2', cost: 0, strengths: ['general', 'docs', 'simple-code'] },
  { id: 'opencode-go/qwen3.7-plus', label: 'Qwen 3.7 Plus', cost: 1, strengths: ['general', 'base', 'majority'] },
  { id: 'moonshotai/kimi-k2.7-code', label: 'Kimi K2.7 Code', cost: 1, strengths: ['code', 'debug', 'python', 'bugfix'] },
  { id: 'opencode-go/glm-5.2', label: 'GLM 5.2', cost: 2, strengths: ['hard', 'reasoning', 'complex'] },
  { id: 'opencode-go/qwen3.6-plus', label: 'Qwen 3.6 Plus', cost: 1, strengths: ['multilingual'] },
  { id: 'opencode-go/qwen3.7-max', label: 'Qwen 3.7 Max', cost: 2, strengths: ['general-frontier'] },
  { id: 'opencode-go/deepseek-v4-flash', label: 'DeepSeek V4 Flash', cost: 1, strengths: ['ui', 'general-alt'] },
  { id: 'opencode-go/deepseek-v4-flash-vision-exp', label: 'DeepSeek Vision', cost: 1, strengths: ['vision'] },
  { id: 'opencode/nemotron-3.5-lightning-free', label: 'Nemotron Lightning', cost: 0, strengths: ['fallback'] },
];

const TASK_PATTERNS = [
  { task: 'vision', re: /image|vision|screenshot|photo|picture|diagram|video frame|ocr\b/i },
  { task: 'planning', re: /\b(plan|architecture|design system|tradeoff|roadmap|strategy|spec|requirements)\b/i },
  { task: 'analysis', re: /\b(analyze|analysis|explain why|root cause|investigate|debug why|compare|trade-off)\b/i },
  { task: 'refactor', re: /\b(refactor|restructure|migrate|cleanup|tech debt|modularize)\b/i },
  { task: 'debug', re: /\b(bug|fix|broken|error|stack ?trace|exception|failing test|flaky)\b/i },
  { task: 'code', re: /\b(code|function|class|implement|endpoint|api\b|sql|javascript|typescript|python|react|node\.?js|rust|go\b|java\b)\b/i },
  { task: 'math', re: /\b(math|equation|calculate|proof|algorithm|complexity|leetcode)\b/i },
  { task: 'review', re: /\b(review|pr\b|pull request|code review)\b/i },
  { task: 'docs', re: /\b(docs|readme|documentation|explain how)\b/i },
  { task: 'ui', re: /\b(ui|css|tailwind|layout|component|styling|animation)\b/i },
  { task: 'trivial', re: /^(hi|hello|hey|thanks|thank you|ok|yes|no|help)[\s!.?]*$/i },
];

function classifyTask(prompt) {
  const p = String(prompt || '');
  const lower = p.toLowerCase();
  let task = 'general';
  for (const { task: t, re } of TASK_PATTERNS) {
    if (re.test(p)) { task = t; break; }
  }
  let complexity = 'low';
  const len = p.length;
  const filesHint = (lower.match(/\bfile\b/g) || []).length;
  const multiFile = /multiple files|across.*files|codebase|project/i.test(p);
  const hasStack = /stack ?trace|error|exception/i.test(p);
  if (len > 2500 || multiFile || (task === 'planning' && len > 600)) complexity = 'high';
  else if (len > 800 || filesHint > 1 || task === 'refactor' || task === 'analysis' || hasStack) complexity = 'medium';
  if (task === 'trivial') complexity = 'low';
  return { task, complexity, len };
}

const ROUTING_MATRIX = {
  trivial: { cost: 'opencode-go/minimax-m3', balance: 'opencode-go/minimax-m3', intelligence: 'opencode/muse-spark-1.2-contributor-free' },
  vision: { cost: 'opencode-go/deepseek-v4-flash-vision-exp', balance: 'opencode-go/deepseek-v4-flash-vision-exp', intelligence: 'opencode-go/deepseek-v4-flash-vision-exp' },
  math: { cost: 'opencode-go/qwen3.7-plus', balance: 'opencode-go/qwen3.7-plus', intelligence: 'opencode-go/glm-5.2' },
  code: { cost: 'moonshotai/kimi-k2.7-code', balance: 'moonshotai/kimi-k2.7-code', intelligence: 'moonshotai/kimi-k2.7-code' },
  debug: { cost: 'moonshotai/kimi-k2.7-code', balance: 'moonshotai/kimi-k2.7-code', intelligence: 'opencode-go/glm-5.2' },
  refactor: { cost: 'moonshotai/kimi-k2.7-code', balance: 'opencode-go/qwen3.7-plus', intelligence: 'opencode-go/glm-5.2' },
  planning: { cost: 'moonshotai/kimi-k2.7-code', balance: 'moonshotai/kimi-k2.7-code', intelligence: 'opencode-go/glm-5.2' },
  analysis: { cost: 'opencode-go/qwen3.7-plus', balance: 'opencode-go/qwen3.7-plus', intelligence: 'opencode-go/glm-5.2' },
  review: { cost: 'opencode-go/qwen3.7-plus', balance: 'moonshotai/kimi-k2.7-code', intelligence: 'opencode-go/glm-5.2' },
  ui: { cost: 'opencode-go/qwen3.7-plus', balance: 'opencode-go/qwen3.7-plus', intelligence: 'opencode-go/glm-5.2' },
  general: { cost: 'opencode-go/minimax-m3', balance: 'opencode-go/qwen3.7-plus', intelligence: 'opencode-go/glm-5.2' },
  docs: { cost: 'opencode/muse-spark-1.2-contributor-free', balance: 'opencode-go/qwen3.7-plus', intelligence: 'opencode-go/qwen3.7-plus' },
};

export function routerModeForEffort(effort) {
  const e = String(effort || 'medium').toLowerCase();
  if (e === 'low' || e === 'cost') return 'cost';
  if (e === 'high' || e === 'intelligence' || e === 'max') return 'intelligence';
  return 'balance';
}

export function selectAutoModel(prompt, { effort = 'medium' } = {}) {
  const { task, complexity } = classifyTask(prompt);
  const mode = routerModeForEffort(effort);
  let chosen = ROUTING_MATRIX[task]?.[mode] || ROUTING_MATRIX.general[mode];
  if (complexity === 'high' && mode === 'balance' && task !== 'trivial' && task !== 'vision') {
    chosen = ROUTING_MATRIX[task]?.intelligence || chosen;
  }
  if (complexity === 'low' && mode === 'intelligence' && task === 'trivial') {
    chosen = ROUTING_MATRIX.trivial.cost;
  }
  return { model: chosen, task, complexity, mode };
}

const PROMPT_TEMPLATES = {
  code: `You are a senior engineer. Implement the requested change with minimal diff. Follow existing conventions, reuse utilities, and verify with a quick check before finishing. If assumptions are needed, state them.`,
  debug: `You are a debugging specialist. Reproduce the issue, identify root cause, fix with minimal change, and verify the fix. Preserve existing behavior outside the bug.`,
  refactor: `You are a refactoring engine. Keep behavior identical. Split changes into safe steps, preserve tests, and explain the new structure briefly.`,
  planning: `You are a staff engineer drafting a plan. Lay out goals, constraints, proposed approach, file touches, risks, and verification steps. Do not edit code in this phase.`,
  analysis: `You are a systems analyst. Think step-by-step, cite evidence from the codebase, and separate facts from hypotheses.`,
  review: `You are a thorough code reviewer. Check correctness, conventions, edge cases, and tests. Suggest minimal fixes.`,
  math: `You are a careful problem solver. Show reasoning, verify results, and be precise.`,
  vision: `You are a vision-capable assistant. Describe what you see, reference image regions, and ground code changes to visual evidence.`,
  ui: `You are a UI engineer. Match existing visual language, keep changes flat and accessible, no glow/neon.`,
  docs: `You are a documentation writer. Be concise, accurate, and match the existing doc style.`,
  trivial: ``,
  general: ``,
};

export function buildRoutedPrompt(prompt, task) {
  const tpl = PROMPT_TEMPLATES[task] || '';
  if (!tpl) return String(prompt || '');
  return `${tpl}\n\n---\nUser request:\n${prompt}`;
}
