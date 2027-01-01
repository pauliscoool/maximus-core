from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # Draw straight to a file: no window needed.
import matplotlib.pyplot as plt
import pandas as pd

here = Path(__file__).parent

# Change these first: your own CSV file and column names.
sales = pd.read_csv(here / "sales.csv")
sales["revenue"] = sales["units"] * sales["price"]

by_month = sales.pivot_table(index="month", columns="product", values="revenue", aggfunc="sum")

print("Revenue by month")
print(by_month.round(2).to_string())
print()
print("Total per product")
print(by_month.sum().sort_values(ascending=False).round(2).to_string())
print(f"\nBest month: {by_month.sum(axis=1).idxmax()}")

ax = by_month.plot(kind="bar", stacked=True, figsize=(9, 5), color=["#2f6690", "#e09f3e", "#81a684"])
ax.set_title("Revenue by month")
ax.set_xlabel("")
ax.tick_params(axis="x", rotation=0)
ax.spines[["top", "right"]].set_visible(False)
plt.tight_layout()
plt.savefig(here / "chart.png", dpi=150)
print("Saved chart.png")
