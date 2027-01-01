from flask import Flask, render_template, request

app = Flask(__name__)

# Change these first: your own recipes.
recipes = [
    {"dish": "Tomato soup", "minutes": 30, "steps": "Soften an onion, add tomatoes and stock, simmer, blend."},
    {"dish": "Pancakes", "minutes": 20, "steps": "Whisk flour, egg and milk, then fry thin rounds."},
    {"dish": "Garlic pasta", "minutes": 15, "steps": "Warm garlic in olive oil and toss with spaghetti."},
]


@app.get("/")
def home():
    # ?q=soup in the address filters the list.
    query = request.args.get("q", "").strip()
    found = [r for r in recipes if query.lower() in r["dish"].lower()]
    return render_template("index.html", recipes=found, query=query)
