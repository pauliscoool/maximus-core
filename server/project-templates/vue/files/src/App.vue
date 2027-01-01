<script setup lang="ts">
import { computed, ref } from 'vue';

// Change these first: add your own conversion to the list.
const units = [
  { label: 'Kilometres to miles', unit: 'mi', convert: (n: number) => n * 0.621371 },
  { label: 'Celsius to Fahrenheit', unit: '°F', convert: (n: number) => n * 1.8 + 32 },
  { label: 'Kilograms to pounds', unit: 'lb', convert: (n: number) => n * 2.20462 },
];

const chosen = ref(units[0]);
const amount = ref(10);
// Recalculates by itself whenever the amount or the unit changes.
const result = computed(() => chosen.value.convert(amount.value || 0).toFixed(2));
</script>

<template>
  <main>
    <h1>{{title}}</h1>
    <p>Edit <code>src/App.vue</code> and the page updates as you save.</p>

    <div class="tabs" role="group" aria-label="Conversion">
      <button v-for="item in units" :key="item.unit" :aria-pressed="chosen === item" @click="chosen = item">
        {{ item.label }}
      </button>
    </div>

    <label for="amount">Amount</label>
    <input id="amount" v-model.number="amount" type="number" />

    <output for="amount">{{ result }} <small>{{ chosen.unit }}</small></output>
  </main>
</template>

<style>
body {
  margin: 0;
  background: #23211e;
  color: #f2ede3;
  font-family: system-ui, sans-serif;
}

main { max-width: 32rem; margin: 0 auto; padding: 10vh 1.25rem 3rem; }
h1 { margin: 0; color: #e8b339; font-size: 2rem; }
p { color: #bdb6a8; }

.tabs { display: flex; flex-wrap: wrap; gap: .5rem; margin: 1.5rem 0; }

button {
  font: inherit;
  color: inherit;
  background: none;
  border: 1px solid #57524a;
  border-radius: 999px;
  padding: .5rem 1rem;
  cursor: pointer;
}

button[aria-pressed='true'] { background: #e8b339; border-color: #e8b339; color: #23211e; font-weight: 600; }

label { display: block; margin-bottom: .35rem; }

input {
  box-sizing: border-box;
  width: 100%;
  font: inherit;
  font-size: 1.5rem;
  color: inherit;
  background: #302d29;
  border: 1px solid #57524a;
  border-radius: 8px;
  padding: .6rem .8rem;
}

output { display: block; margin-top: 1.5rem; font-size: clamp(2.5rem, 12vw, 4.5rem); font-weight: 700; overflow-wrap: anywhere; }
output small { font-size: .4em; color: #e8b339; }

button:focus-visible, input:focus-visible { outline: 3px solid #e8b339; outline-offset: 2px; }

@media (prefers-reduced-motion: no-preference) {
  button { transition: background-color .2s, border-color .2s, color .2s; }
}
</style>
