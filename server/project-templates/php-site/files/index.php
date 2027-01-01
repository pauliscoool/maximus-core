<?php
// This runs on the server, before the page is sent.
$bill = max(0, (float) ($_GET['bill'] ?? 48));
$people = max(1, (int) ($_GET['people'] ?? 3));
$tip = max(0, (int) ($_GET['tip'] ?? 15));

$each = $bill * (1 + $tip / 100) / $people;

// Change these first: the tip buttons.
$choices = [0, 10, 15, 20];
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{{title}}</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main>
    <h1>{{title}}</h1>
    <p>Split a bill. The sums happen in <code>index.php</code>.</p>

    <form>
      <label>Bill
        <input type="number" name="bill" step="0.01" min="0" value="<?= htmlspecialchars((string) $bill) ?>">
      </label>
      <label>People
        <input type="number" name="people" min="1" value="<?= $people ?>">
      </label>
      <label>Tip
        <select name="tip">
          <?php foreach ($choices as $choice): ?>
            <option value="<?= $choice ?>" <?= $choice === $tip ? 'selected' : '' ?>><?= $choice ?>%</option>
          <?php endforeach ?>
        </select>
      </label>
      <button>Work it out</button>
    </form>

    <output>Each person pays <strong><?= number_format($each, 2) ?></strong></output>
  </main>
</body>
</html>
