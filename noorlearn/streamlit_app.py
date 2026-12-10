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
html_matches = list(base_dir.rglob("index.html"))

if not html_matches:
    st.error("index.html was not found in your GitHub repository yet.")
    st.write("Files currently in your repository:", [p.name for p in base_dir.rglob("*") if p.is_file()])
    st.info("Push index.html, style.css, and app.js from VS Code to GitHub and refresh this page.")
    st.stop()

app_dir = html_matches[0].parent
html_code = (app_dir / "index.html").read_text(encoding="utf-8")
css_path = app_dir / "style.css"
js_path = app_dir / "app.js"

if css_path.exists():
    html_code = html_code.replace('<link rel="stylesheet" href="style.css" />', f"<style>{css_path.read_text(encoding='utf-8')}</style>")
if js_path.exists():
    html_code = html_code.replace('<script type="module" src="app.js"></script>', f'<script type="module">{js_path.read_text(encoding="utf-8")}</script>')

components.html(html_code, height=1100, scrolling=True)