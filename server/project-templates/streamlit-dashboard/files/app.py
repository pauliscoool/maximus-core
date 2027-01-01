from pathlib import Path

import pandas as pd
import streamlit as st

st.set_page_config(page_title="{{name}}", layout="wide")
st.markdown(Path(__file__).with_name("intro.md").read_text(encoding="utf-8"))

# Change these first: load your own data here.
data = pd.DataFrame(
    {
        "Day": pd.date_range("2026-01-01", periods=60),
        "Steps": [4000 + (i * 977) % 6500 for i in range(60)],
        "Hours slept": [6 + (i * 7) % 25 / 10 for i in range(60)],
    }
)

with st.sidebar:
    days = st.slider("Days to show", 7, len(data), 30)
    goal = st.number_input("Daily step goal", 1000, 20000, 8000, step=500)

recent = data.tail(days)

left, middle, right = st.columns(3)
left.metric("Average steps", f"{recent['Steps'].mean():,.0f}")
middle.metric("Average sleep", f"{recent['Hours slept'].mean():.1f} h")
right.metric("Days at goal", f"{(recent['Steps'] >= goal).sum()} of {days}")

st.subheader("Steps")
st.bar_chart(recent, x="Day", y="Steps", color="#2a7f62")
st.subheader("Hours slept")
st.line_chart(recent, x="Day", y="Hours slept", color="#c2581f")

with st.expander("See the table"):
    st.dataframe(recent, hide_index=True)
