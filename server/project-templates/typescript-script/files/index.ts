// Node runs TypeScript directly: no build step. "npm run check" looks for type errors.
type Priority = 'low' | 'medium' | 'high';

interface Task {
  title: string;
  priority: Priority;
  hours: number;
}

// Change these first: your own tasks.
const tasks: Task[] = [
  { title: 'Sketch the idea', priority: 'high', hours: 1 },
  { title: 'Write the first version', priority: 'high', hours: 4 },
  { title: 'Tidy up the notes', priority: 'low', hours: 0.5 },
  { title: 'Show it to someone', priority: 'medium', hours: 1 },
];

const order: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

for (const task of tasks.toSorted((a, b) => order[a.priority] - order[b.priority])) {
  console.log(`${task.priority.padEnd(7)} ${task.title} (${task.hours} h)`);
}

const total = tasks.reduce((sum, task) => sum + task.hours, 0);
console.log(`\n${tasks.length} tasks, ${total} hours in total.`);
