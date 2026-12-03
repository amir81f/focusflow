# FocusFlow — Local-First Kanban, Pomodoro & Habit Tracker

A clean, zero-dependency productivity workspace combining a **Kanban Task Board**, **Pomodoro Focus Timer** (with synthesized ambient focus audio), and **Daily Habit Tracker with a 12-Week Activity Heatmap** — backed by atomic local JSON persistence via Python 3's standard library.

> **فارسی:** فوکوس‌فلو یک داشبورد کاربردی و آفلاین برای مدیریت کارها (کانبان)، تایمر پومودورو (همراه با صدای تمرکز و آلارم ملایم) و پیگیری عادت‌های روزانه با نمودار حرارتی ۱۲ هفته‌ای است که داده‌ها را به‌صورت محلی ذخیره می‌کند و خروجی JSON و CSV دارد.

## Features

- **Kanban Board (`To Do`, `In Progress`, `Done`):**
  - Drag-and-drop cards or move them with quick column buttons
  - Priority tags (`High`, `Medium`, `Low`), custom category labels, and Pomodoro estimates
  - Automatic RTL/LTR text support (`dir="auto"`) for both Persian and English tasks
  - Live search and priority filter
- **Wall-Clock Accurate Pomodoro Timer:**
  - `Focus`, `Short Break`, and `Long Break` modes with customizable durations
  - Link any Kanban task to track completed focus sessions automatically
  - Optional Web Audio chime & soft brown-noise focus ambience (no external audio files)
- **Habit Tracker & 12-Week Heatmap:**
  - Track daily habits with current & longest streak counters
  - 7-day quick check matrix and 84-day activity heatmap combining habits + focus sessions
- **Local Persistence & Portable Exports:**
  - Saves safely to `data/focusflow.json` via atomic file replacement (with `localStorage` fallback if opened directly)
  - Export full workspace backup as **JSON**, import backups, or download reports as **CSV**

## Quick Start

### Option 1: Run with Python 3 (Recommended — includes local JSON persistence)

```bash
python3 server.py
```

Opens at `http://127.0.0.1:8780` (or specify `--port 9000 --no-browser`).

Build a downloadable release archive:

```bash
python3 server.py --build-zip
```

### Option 2: Open Directly

Open `web/index.html` in any modern browser (uses browser `localStorage` automatically when running without `server.py`).

## Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Start / Pause Pomodoro | `Space` |
| Quick-add new task | `N` |
| Switch Focus / Short / Long mode | `1` / `2` / `3` |

## Running Tests

```bash
python3 -m unittest discover -s tests -v
```

## License

MIT — see [LICENSE](LICENSE).
