'use client'; // Runs in the browser, so it can react to clicks.

import { useState } from 'react';

export default function AskServer() {
  const [answer, setAnswer] = useState('Nothing asked yet.');

  async function ask() {
    const response = await fetch('/api/hello');
    const data = await response.json();
    setAnswer(data.message);
  }

  return (
    <div className="ask">
      <button onClick={ask}>Ask the server</button>
      <p aria-live="polite">{answer}</p>
    </div>
  );
}
