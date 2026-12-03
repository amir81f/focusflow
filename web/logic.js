(function (root) {
  "use strict";

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /**
   * Format a Date object as YYYY-MM-DD in the user's local timezone.
   */
  function localDateISO(date) {
    const d = date instanceof Date ? date : new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function shiftLocalDate(baseDate, deltaDays) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    d.setDate(d.getDate() + deltaDays);
    return localDateISO(d);
  }

  function formatMMSS(totalSeconds) {
    const clamped = Math.max(0, Math.floor(totalSeconds));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return pad2(mins) + ":" + pad2(secs);
  }

  /**
   * Compute current and longest consecutive-day streaks for a habit.
   * Current streak counts backwards from today if done today, or from yesterday.
   */
  function computeHabitStreaks(datesList, todayDate) {
    const today = todayDate instanceof Date ? todayDate : new Date();
    const todayIso = localDateISO(today);
    const yesterdayIso = shiftLocalDate(today, -1);

    const unique = Array.from(new Set((datesList || []).filter(Boolean))).sort();
    const dateSet = new Set(unique);

    let current = 0;
    let cursorOffset = dateSet.has(todayIso) ? 0 : dateSet.has(yesterdayIso) ? -1 : null;
    if (cursorOffset !== null) {
      while (dateSet.has(shiftLocalDate(today, cursorOffset))) {
        current++;
        cursorOffset--;
      }
    }

    let longest = 0;
    let run = 0;
    let prevTime = null;
    for (let i = 0; i < unique.length; i++) {
      const parts = unique[i].split("-");
      if (parts.length !== 3) continue;
      const utcDay = Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) / 86400000;
      if (prevTime !== null && utcDay === prevTime + 1) {
        run++;
      } else {
        run = 1;
      }
      if (run > longest) longest = run;
      prevTime = utcDay;
    }

    return { current: current, longest: longest };
  }

  /**
   * Build an 84-day (12-week) activity matrix combining habit check-ins and focus sessions.
   */
  function buildHeatmap(habits, sessions, todayDate, days) {
    const totalDays = typeof days === "number" && days > 0 ? days : 84;
    const today = todayDate instanceof Date ? todayDate : new Date();
    const counts = {};

    (habits || []).forEach(function (h) {
      (h.dates || []).forEach(function (d) {
        counts[d] = (counts[d] || 0) + 1;
      });
    });

    (sessions || []).forEach(function (s) {
      if (s && s.date && s.mode === "focus") {
        counts[s.date] = (counts[s.date] || 0) + 1;
      }
    });

    const cells = [];
    for (let offset = -(totalDays - 1); offset <= 0; offset++) {
      const iso = shiftLocalDate(today, offset);
      const score = counts[iso] || 0;
      let level = 0;
      if (score >= 5) level = 4;
      else if (score >= 3) level = 3;
      else if (score === 2) level = 2;
      else if (score === 1) level = 1;
      cells.push({ date: iso, count: score, level: level });
    }
    return cells;
  }

  function filterTasks(tasks, query, priorityFilter) {
    const q = String(query || "").trim().toLowerCase();
    const prio = priorityFilter || "all";
    return (tasks || []).filter(function (t) {
      if (prio !== "all" && t.priority !== prio) return false;
      if (!q) return true;
      const title = String(t.title || "").toLowerCase();
      const tag = String(t.tag || "").toLowerCase();
      return title.indexOf(q) !== -1 || tag.indexOf(q) !== -1;
    });
  }

  function buildLocalCsv(state) {
    const rows = [["Section", "Title / Mode", "Status / Date", "Priority / Minutes", "Tag", "Pomodoros"]];
    function esc(v) {
      let s = String(v == null ? "" : v);
      if (s && "=+-@".indexOf(s[0]) !== -1) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    }

    (state.tasks || []).forEach(function (t) {
      rows.push([
        "Task",
        t.title || "",
        t.status || "",
        t.priority || "",
        t.tag || "",
        (t.donePomodoros || 0) + "/" + (t.estPomodoros || 1),
      ]);
    });

    (state.sessions || []).forEach(function (s) {
      rows.push([
        "Session",
        s.taskTitle || "Free Focus",
        s.date || "",
        (s.minutes || 0) + " min",
        s.mode || "focus",
        "1",
      ]);
    });

    return rows
      .map(function (r) {
        return r.map(esc).join(",");
      })
      .join("\n");
  }

  root.FocusLogic = {
    localDateISO: localDateISO,
    shiftLocalDate: shiftLocalDate,
    formatMMSS: formatMMSS,
    computeHabitStreaks: computeHabitStreaks,
    buildHeatmap: buildHeatmap,
    filterTasks: filterTasks,
    buildLocalCsv: buildLocalCsv,
  };
})(window);
