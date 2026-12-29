// The 30 built-in themes. Read by themes.js and theme-picker.js.
// Rules: ink on bg >= 10:1, ink on surface >= 9:1, muted and accent on surface >= 4.5:1.
window.MAXIMUS_THEMES = (function () {
  function t(id, name, mode, group, bg, surface, ink, muted, accent) {
    return { id, name, mode, group, bg, surface, ink, muted, accent };
  }
  return [
  t('original', 'Original', 'dark', 'Neutral', '#000000', '#0d0d0d', '#ffffff', '#a0a0a0', '#e5e5e5'),
  t('graphite', 'Graphite', 'dark', 'Neutral', '#18181b', '#232327', '#f4f4f5', '#a8a8b1', '#8ab4f8'),
  t('slate', 'Soft Grey', 'dark', 'Neutral', '#2b2d31', '#35373c', '#ffffff', '#bcc0c7', '#b9c2ff'),
  t('midnight', 'Midnight', 'dark', 'Cool', '#0a0f22', '#121a36', '#eef2ff', '#9daacb', '#7aa2ff'),
  t('ocean', 'Deep Ocean', 'dark', 'Cool', '#03202a', '#082e3b', '#e6fbff', '#90bac5', '#3bd6e8'),
  t('arctic', 'Arctic Night', 'dark', 'Cool', '#242c3a', '#2e3848', '#f0f4fa', '#b2bed1', '#8fd0dc'),
  t('espresso', 'Espresso', 'dark', 'Warm', '#1a110b', '#281b12', '#f8efe6', '#bfa995', '#e3a368'),
  t('ember', 'Ember', 'dark', 'Warm', '#210b06', '#32120a', '#fff1ec', '#caa298', '#ff8a5c'),
  t('rosewood', 'Rosewood', 'dark', 'Warm', '#230a14', '#34101f', '#fdeef3', '#cb9dae', '#ff8fab'),
  t('forest', 'Forest', 'dark', 'Nature', '#06180e', '#0c2617', '#ecf8f0', '#95b8a3', '#57d488'),
  t('olive', 'Olive Grove', 'dark', 'Nature', '#181a0b', '#242711', '#f4f5e6', '#b4b696', '#c8d655'),
  t('sage-night', 'Misty Pine', 'dark', 'Nature', '#1b2422', '#253230', '#eef3f1', '#a9bab4', '#9fd8bd'),
  t('violet', 'Ultraviolet', 'dark', 'Bold', '#130829', '#1e0f3f', '#f5efff', '#b6a5da', '#b794ff'),
  t('berry', 'Berry', 'dark', 'Bold', '#250429', '#370a3d', '#ffeefd', '#d09fd3', '#ff6ad5'),
  t('cobalt', 'Cobalt', 'dark', 'Bold', '#07155c', '#0e2078', '#ffffff', '#b3bff2', '#ffd23f'),
  t('paper', 'Paper', 'light', 'Neutral', '#f4f4f5', '#ffffff', '#18181b', '#5f5f69', '#2c2c31'),
  t('silver', 'Silver', 'light', 'Neutral', '#dfe2e7', '#eff1f4', '#111827', '#475060', '#1d55d0'),
  t('newsprint', 'Newsprint', 'light', 'Neutral', '#e9e7e0', '#f7f5ef', '#141412', '#55544c', '#a81b1b'),
  t('sky', 'Clear Sky', 'light', 'Cool', '#dbecfd', '#f2f8ff', '#0b2239', '#42607d', '#0a5cb8'),
  t('glacier', 'Glacier', 'light', 'Cool', '#d5f1f1', '#edfbfb', '#06282b', '#3a6266', '#086a72'),
  t('periwinkle', 'Periwinkle', 'light', 'Cool', '#e2e2fd', '#f4f4ff', '#17163d', '#525182', '#4a40d4'),
  t('cream', 'Cream', 'light', 'Warm', '#f7ebd0', '#fdf7e7', '#2b2114', '#6c5a3e', '#8c5008'),
  t('peach', 'Peach', 'light', 'Warm', '#ffe0cf', '#fff2ea', '#331509', '#7a4c3c', '#a93c14'),
  t('rose', 'Rose', 'light', 'Warm', '#fbdbe4', '#fff0f4', '#360c1a', '#7a4253', '#ad1c4a'),
  t('mint', 'Mint', 'light', 'Nature', '#d3f2df', '#edfbf2', '#08291a', '#39604b', '#0a6f41'),
  t('sage', 'Sage', 'light', 'Nature', '#dbe4cd', '#eef3e6', '#1c2415', '#4e5942', '#47651d'),
  t('sand', 'Sandstone', 'light', 'Nature', '#e6d9c3', '#f4ecdd', '#2a2318', '#5f5344', '#764a28'),
  t('sunshine', 'Sunshine', 'light', 'Bold', '#ffdf4d', '#fff0a0', '#1f1800', '#574800', '#6b21a8'),
  t('bubblegum', 'Bubblegum', 'light', 'Bold', '#ffbfe8', '#ffdef4', '#2e0524', '#6e2359', '#960a70'),
  t('grape', 'Grape Soda', 'light', 'Bold', '#d3bfff', '#e9deff', '#1c0a45', '#483578', '#5517b0'),
  ];
})();
