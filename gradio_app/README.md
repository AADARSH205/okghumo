---
title: OkGhumo Adventure AI Concierge
emoji: 🚣
colorFrom: red
colorTo: gray
sdk: gradio
sdk_version: "5.12.0"
app_file: app.py
pinned: false
---

# OkGhumo × Bucketlistt — Hugging Face Gradio AI Concierge

Interactive Gradio `Blocks` + streaming `Chatbot` interface connected to the OkGhumo FastAPI `/api/support_chat` backend (with automatic offline catalog fallback across all 9 Indian destinations and 252 experiences).

## Run Locally (Loopback Default)

```bash
cd gradio_app
pip install -r requirements.txt
OKGHUMO_API_URL=http://127.0.0.1:8000 python app.py
```

Opens at `http://127.0.0.1:7860`.

## Environment Variables

- `OKGHUMO_API_URL` — Backend FastAPI base URL (default: `http://127.0.0.1:8000`)
- `GRADIO_SERVER_NAME` — Bind host for Gradio server (default: `127.0.0.1`)
- `GRADIO_SERVER_PORT` — Port for Gradio server (default: `7860`)
