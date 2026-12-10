from pathlib import Path
import streamlit as st
import streamlit.components.v1 as components

st.set_page_config(
    page_title="AL Noor Learn — Al-Noor International & Ustazah Nighat Hashmi",
    layout="wide",
    initial_sidebar_state="collapsed"
)

st.markdown(
    """
    <style>
      #MainMenu, header, footer { visibility: hidden; }
      .block-container { padding: 0 !important; max-width: 100% !important; }
      iframe { display: block; width: 100%; border: none; }
    </style>
    """,
    unsafe_allow_html=True,
)

base_dir = Path(__file__).parent
html_code = (base_dir / "index.html").read_text(encoding="utf-8")
css_code = (base_dir / "style.css").read_text(encoding="utf-8")
js_code = (base_dir / "app.js").read_text(encoding="utf-8")

full_html = (
    html_code
    .replace('<link rel="stylesheet" href="style.css" />', f"<style>{css_code}</style>")
    .replace('<script type="module" src="app.js"></script>', f'<script type="module">{js_code}</script>')
)

components.html(full_html, height=1100, scrolling=True)