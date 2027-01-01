import { useState } from 'react';

// Change these first: your own habits, one per row.
const habits = ['Read 10 pages', 'Go for a walk', 'Drink water', 'Write some code'];
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function App() {
  const [done, setDone] = useState<string[]>(['Read 10 pages-Mon', 'Write some code-Mon']);

  function toggle(key: string) {
    setDone(done.includes(key) ? done.filter((item) => item !== key) : [...done, key]);
  }

  return (
    <main className="min-h-screen bg-stone-100 px-4 py-12 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight">{{title}}</h1>
        <p className="mt-1 text-stone-600 dark:text-stone-400">
          {done.length} of {habits.length * days.length} ticked this week. Edit the list in src/App.tsx.
        </p>

        <ul className="mt-8 space-y-3">
          {habits.map((habit) => (
            <li
              key={habit}
              className="rounded-lg border border-stone-300 bg-white p-4 dark:border-stone-700 dark:bg-stone-800"
            >
              <h2 className="font-semibold">{habit}</h2>
              <div className="mt-3 grid grid-cols-7 gap-1.5">
                {days.map((day) => {
                  const key = `${habit}-${day}`;
                  const on = done.includes(key);
                  return (
                    <button
                      key={day}
                      onClick={() => toggle(key)}
                      aria-pressed={on}
                      aria-label={`${habit}, ${day}`}
                      className={`cursor-pointer rounded-md py-2 text-xs font-medium motion-safe:transition-colors ${
                        on
                          ? 'bg-teal-700 text-white'
                          : 'bg-stone-200 text-stone-700 hover:bg-stone-300 dark:bg-stone-700 dark:text-stone-300 dark:hover:bg-stone-600'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
