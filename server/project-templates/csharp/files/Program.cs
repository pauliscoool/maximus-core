// Change these first: your own shopping list.
var items = new List<Item>
{
    new("Bread", "Bakery", 2.40m),
    new("Apples", "Produce", 3.10m),
    new("Carrots", "Produce", 1.25m),
    new("Cheese", "Dairy", 4.80m),
    new("Yoghurt", "Dairy", 1.95m),
};

// Group by aisle so you only walk past each one once.
foreach (var aisle in items.GroupBy(item => item.Aisle).OrderBy(group => group.Key))
{
    Console.WriteLine(aisle.Key);
    foreach (var item in aisle)
    {
        Console.WriteLine($"  {item.Name,-10} {item.Price,6:0.00}");
    }
}

Console.WriteLine($"\nTotal: {items.Sum(item => item.Price):0.00}");

record Item(string Name, string Aisle, decimal Price);
