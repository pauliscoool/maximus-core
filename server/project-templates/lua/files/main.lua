-- Change these first: your own inventory.
local backpack = {
  { item = "rope", count = 1, weight = 2.5 },
  { item = "apple", count = 6, weight = 0.2 },
  { item = "lantern", count = 1, weight = 1.1 },
  { item = "map", count = 2, weight = 0.1 },
}

-- Heaviest stack first.
table.sort(backpack, function(a, b)
  return a.count * a.weight > b.count * b.weight
end)

local total = 0
print("In your backpack:")
for _, slot in ipairs(backpack) do
  local weight = slot.count * slot.weight
  total = total + weight
  print(string.format("  %d x %-8s %4.1f kg", slot.count, slot.item, weight))
end
print(string.format("Total: %.1f kg", total))
