import { useState, type SubmitEvent } from 'react';

// Change these first: they are the tasks the page starts with.
const firstTasks = [
  { id: 1, text: 'Edit src/App.tsx and save', done: false },
  { id: 2, text: 'Change the colours in src/index.css', done: false },
  { id: 3, text: 'Open your new project', done: true },
];

export default function App() {
  const [tasks, setTasks] = useState(firstTasks);
  const [draft, setDraft] = useState('');
  const left = tasks.filter((task) => !task.done).length;

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    setTasks([...tasks, { id: Date.now(), text: draft.trim(), done: false }]);
    setDraft('');
  }

  function toggle(id: number) {
    setTasks(tasks.map((task) => (task.id === id ? { ...task, done: !task.done } : task)));
  }

  return (
    <main>
      <h1>{{title}}</h1>
      <p className="count">{left === 0 ? 'All done.' : `${left} left to do`}</p>

      <form onSubmit={add}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Add a task"
          aria-label="New task"
        />
        <button>Add</button>
      </form>

      <ul>
        {tasks.map((task) => (
          <li key={task.id}>
            <label className={task.done ? 'done' : ''}>
              <input type="checkbox" checked={task.done} onChange={() => toggle(task.id)} />
              {task.text}
            </label>
          </li>
        ))}
      </ul>
    </main>
  );
}
