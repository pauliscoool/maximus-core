from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

app = FastAPI(title="{{name}}")


class Task(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    done: bool = False


# Change these first. The list lives in memory and resets on restart.
tasks = [Task(text="Edit main.py"), Task(text="Try the /docs page", done=True)]


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/tasks")
def list_tasks() -> list[Task]:
    return tasks


@app.post("/tasks", status_code=201)
def add_task(task: Task) -> Task:
    tasks.append(task)
    return task


@app.get("/tasks/{number}")
def get_task(number: int) -> Task:
    if not 0 <= number < len(tasks):
        raise HTTPException(status_code=404, detail="No task with that number")
    return tasks[number]
