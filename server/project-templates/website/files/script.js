const colours = ['#a4462b', '#1f6f5c', '#2d4f8e', '#7a5b0f'];
let current = 0;

document.querySelector('#accent').addEventListener('click', () => {
  current = (current + 1) % colours.length;
  // Changing the CSS variable restyles everything that uses it.
  document.documentElement.style.setProperty('--accent', colours[current]);
});
