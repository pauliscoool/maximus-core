<script lang="ts">
  // Change these first: the lengths, in minutes.
  const modes = [
    { label: 'Focus', minutes: 25 },
    { label: 'Short break', minutes: 5 },
    { label: 'Long break', minutes: 15 },
  ];

  let mode = $state(modes[0]);
  let left = $state(modes[0].minutes * 60);
  let running = $state(false);

  // $derived values update whenever what they read changes.
  let clock = $derived(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);

  $effect(() => {
    if (!running) return;
    const end = Date.now() + left * 1000;
    const timer = setInterval(() => {
      // Count from the end time so a background tab does not drift.
      left = Math.max(0, Math.round((end - Date.now()) / 1000));
      if (left === 0) running = false;
    }, 250);
    return () => clearInterval(timer);
  });

  function pick(next: (typeof modes)[number]) {
    mode = next;
    left = next.minutes * 60;
    running = false;
  }
</script>

<main>
  <h1>{{title}}</h1>

  <nav aria-label="Timer length">
    {#each modes as item (item.label)}
      <button aria-pressed={mode.label === item.label} onclick={() => pick(item)}>{item.label}</button>
    {/each}
  </nav>

  <p class="clock" role="timer">{clock}</p>
  <progress max={mode.minutes * 60} value={mode.minutes * 60 - left} aria-label="Time passed"></progress>

  <div class="actions">
    <button class="main" onclick={() => (running = !running)} disabled={left === 0}>
      {running ? 'Pause' : 'Start'}
    </button>
    <button onclick={() => pick(mode)}>Reset</button>
  </div>

  <p class="hint">Make it yours in <code>src/App.svelte</code>.</p>
</main>

<style>
  :global(body) {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    background: #b23b2e;
    color: #2b1a17;
    font-family: system-ui, sans-serif;
  }

  main {
    box-sizing: border-box;
    width: min(26rem, 100vw - 2rem);
    margin: 1rem 0;
    padding: 2rem 1.5rem;
    background: #fbf4ea;
    border-radius: 24px;
    text-align: center;
  }

  h1 { margin: 0 0 1.25rem; font-size: 1.4rem; }
  nav, .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: .5rem; }

  button {
    font: inherit;
    color: inherit;
    background: #f0e4d3;
    border: 0;
    border-radius: 10px;
    padding: .55rem .9rem;
    cursor: pointer;
  }

  button[aria-pressed='true'], .main { background: #2b1a17; color: #fbf4ea; }
  .main { min-width: 8rem; font-weight: 700; }
  button:disabled { opacity: .45; cursor: default; }
  button:focus-visible { outline: 3px solid #b23b2e; outline-offset: 2px; }

  .clock { margin: 1rem 0 .5rem; font-size: clamp(4rem, 22vw, 6rem); font-weight: 800; font-variant-numeric: tabular-nums; }
  progress { width: 100%; height: .5rem; margin-bottom: 1.5rem; accent-color: #b23b2e; }
  .hint { margin: 1.5rem 0 0; color: #75605a; font-size: .9rem; }

  @media (prefers-reduced-motion: no-preference) {
    button { transition: background-color .2s, color .2s, opacity .2s; }
  }
</style>
