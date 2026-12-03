(function (root) {
  "use strict";

  const Logic = root.FocusLogic;
  const AudioEngine = root.FocusAudio;
  const STORAGE_KEY = "focusflow_state_v1";
  const RING_CIRCUMFERENCE = 2 * Math.PI * 88;
  const STATUSES = ["todo", "in_progress", "done"];

  const appState = {
    data: {
      tasks: [],
      habits: [],
      sessions: [],
      settings: {
        focusMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        soundEnabled: true,
        ambientNoise: false,
      },
    },
    serverConnected: false,
    searchQuery: "",
    priorityFilter: "all",
    activeTaskId: "",
    dragTaskId: null,
    timer: {
      mode: "focus", // focus | short | long
      running: false,
      remainingSec: 25 * 60,
      totalSec: 25 * 60,
      targetEndMs: null,
      intervalId: null,
    },
  };

  const els = {
    syncBadge: document.getElementById("sync-badge"),
    statFocusMin: document.getElementById("stat-focus-min"),
    statDoneTasks: document.getElementById("stat-done-tasks"),
    statBestStreak: document.getElementById("stat-best-streak"),
    sessionTodayCount: document.getElementById("session-today-count"),
    btnExportJson: document.getElementById("btn-export-json"),
    btnImportJson: document.getElementById("btn-import-json"),
    btnExportCsv: document.getElementById("btn-export-csv"),
    fileImport: document.getElementById("file-import"),
    pomodoroModes: document.getElementById("pomodoro-modes"),
    ringProgress: document.getElementById("ring-progress"),
    timerReadout: document.getElementById("timer-readout"),
    timerModeLabel: document.getElementById("timer-mode-label"),
    btnTimerStart: document.getElementById("btn-timer-start"),
    btnTimerReset: document.getElementById("btn-timer-reset"),
    btnTimerSkip: document.getElementById("btn-timer-skip"),
    selectFocusTask: document.getElementById("select-focus-task"),
    numFocusMin: document.getElementById("num-focus-min"),
    numShortMin: document.getElementById("num-short-min"),
    numLongMin: document.getElementById("num-long-min"),
    chkSound: document.getElementById("chk-sound"),
    chkAmbient: document.getElementById("chk-ambient"),
    taskForm: document.getElementById("task-form"),
    inputTaskTitle: document.getElementById("input-task-title"),
    selectTaskPrio: document.getElementById("select-task-prio"),
    inputTaskTag: document.getElementById("input-task-tag"),
    inputTaskEst: document.getElementById("input-task-est"),
    inputSearch: document.getElementById("input-search"),
    prioFilters: document.getElementById("prio-filters"),
    btnClearDone: document.getElementById("btn-clear-done"),
    colTodo: document.getElementById("col-todo"),
    colInProgress: document.getElementById("col-in_progress"),
    colDone: document.getElementById("col-done"),
    countTodo: document.getElementById("count-todo"),
    countInProgress: document.getElementById("count-in_progress"),
    countDone: document.getElementById("count-done"),
    habitForm: document.getElementById("habit-form"),
    inputHabitName: document.getElementById("input-habit-name"),
    selectHabitColor: document.getElementById("select-habit-color"),
    habitList: document.getElementById("habit-list"),
    heatmapGrid: document.getElementById("heatmap-grid"),
    heatmapTotal: document.getElementById("heatmap-total"),
    toast: document.getElementById("toast"),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove("visible");
    }, 2200);
  }

  function makeId(prefix) {
    return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
  }

  let saveTimer = null;
  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appState.data));
    } catch (err) {
      // Ignore storage quota errors
    }

    if (!appState.serverConnected) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      fetch("/api/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(appState.data),
      })
        .then(function (resp) {
          if (!resp.ok) throw new Error("Save failed");
          updateSyncBadge(true);
        })
        .catch(function () {
          updateSyncBadge(false);
        });
    }, 180);
  }

  function updateSyncBadge(connected) {
    appState.serverConnected = connected;
    if (connected) {
      els.syncBadge.textContent = "Synced • data/focusflow.json";
      els.syncBadge.classList.remove("local");
    } else {
      els.syncBadge.textContent = "Local Mode (Browser Storage)";
      els.syncBadge.classList.add("local");
    }
  }

  function loadInitialState() {
    const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
    if (!isHttp) {
      loadFromLocalStorage();
      return;
    }

    fetch("/api/state")
      .then(function (resp) {
        if (!resp.ok) throw new Error("Server unavailable");
        return resp.json();
      })
      .then(function (payload) {
        appState.data = payload;
        updateSyncBadge(true);
        applySettingsToUI();
        renderAll();
      })
      .catch(function () {
        loadFromLocalStorage();
      });
  }

  function loadFromLocalStorage() {
    updateSyncBadge(false);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        appState.data = JSON.parse(raw);
      } else {
        appState.data = createFallbackSeed();
      }
    } catch (err) {
      appState.data = createFallbackSeed();
    }
    applySettingsToUI();
    renderAll();
  }

  function createFallbackSeed() {
    const today = Logic.localDateISO(new Date());
    return {
      tasks: [
        {
          id: "t-1",
          title: "Plan top 3 priorities for today",
          status: "todo",
          priority: "high",
          tag: "Planning",
          estPomodoros: 1,
          donePomodoros: 0,
          createdAt: today,
        },
        {
          id: "t-2",
          title: "Deep focus sprint (25 min)",
          status: "in_progress",
          priority: "high",
          tag: "Work",
          estPomodoros: 2,
          donePomodoros: 1,
          createdAt: today,
        },
      ],
      habits: [
        { id: "h-1", name: "Deep Work 50m", color: "#6366f1", dates: [today] },
        { id: "h-2", name: "Exercise / Walk", color: "#10b981", dates: [] },
      ],
      sessions: [],
      settings: {
        focusMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        soundEnabled: true,
        ambientNoise: false,
      },
    };
  }

  function applySettingsToUI() {
    const s = appState.data.settings;
    els.numFocusMin.value = String(s.focusMinutes || 25);
    els.numShortMin.value = String(s.shortBreakMinutes || 5);
    els.numLongMin.value = String(s.longBreakMinutes || 15);
    els.chkSound.checked = s.soundEnabled !== false;
    AudioEngine.soundEnabled = els.chkSound.checked;
    els.chkAmbient.checked = Boolean(s.ambientNoise);
    resetTimerToMode(appState.timer.mode, false);
  }

  // Pomodoro Engine
  function modeMinutes(mode) {
    const s = appState.data.settings;
    if (mode === "short") return Number(s.shortBreakMinutes) || 5;
    if (mode === "long") return Number(s.longBreakMinutes) || 15;
    return Number(s.focusMinutes) || 25;
  }

  function resetTimerToMode(mode, keepRunning) {
    stopInterval();
    appState.timer.mode = mode;
    appState.timer.running = Boolean(keepRunning);
    const secs = modeMinutes(mode) * 60;
    appState.timer.totalSec = secs;
    appState.timer.remainingSec = secs;
    appState.timer.targetEndMs = null;

    els.pomodoroModes.querySelectorAll(".mode-tab").forEach(function (tab) {
      tab.classList.toggle("active", tab.getAttribute("data-mode") === mode);
    });
    els.ringProgress.classList.toggle("break-mode", mode !== "focus");
    els.timerModeLabel.textContent =
      mode === "focus" ? "Focus Session" : mode === "short" ? "Short Break" : "Long Break";
    els.btnTimerStart.textContent = "Start";
    renderTimer();
  }

  function stopInterval() {
    if (appState.timer.intervalId !== null) {
      clearInterval(appState.timer.intervalId);
      appState.timer.intervalId = null;
    }
  }

  function toggleTimer() {
    if (appState.timer.running) {
      appState.timer.running = false;
      appState.timer.targetEndMs = null;
      stopInterval();
      els.btnTimerStart.textContent = "Resume";
      renderTimer();
      return;
    }

    appState.timer.running = true;
    appState.timer.targetEndMs = Date.now() + appState.timer.remainingSec * 1000;
    els.btnTimerStart.textContent = "Pause";

    appState.timer.intervalId = setInterval(function () {
      const leftMs = appState.timer.targetEndMs - Date.now();
      const leftSec = Math.max(0, Math.ceil(leftMs / 1000));
      appState.timer.remainingSec = leftSec;
      renderTimer();
      if (leftSec <= 0) {
        completeCurrentSession();
      }
    }, 250);
  }

  function completeCurrentSession() {
    stopInterval();
    appState.timer.running = false;
    appState.timer.targetEndMs = null;

    const finishedMode = appState.timer.mode;
    AudioEngine.playChime(finishedMode !== "focus");

    if (finishedMode === "focus") {
      const mins = modeMinutes("focus");
      const linkedTask = appState.data.tasks.find(function (t) {
        return t.id === appState.activeTaskId;
      });
      if (linkedTask) {
        linkedTask.donePomodoros = (linkedTask.donePomodoros || 0) + 1;
      }

      appState.data.sessions.push({
        id: makeId("s"),
        date: Logic.localDateISO(new Date()),
        minutes: mins,
        mode: "focus",
        taskTitle: linkedTask ? linkedTask.title : "Free Focus",
      });
      persistState();
      showToast("Focus session logged (+" + mins + "m)!");
      resetTimerToMode("short", false);
    } else {
      showToast("Break finished — ready for focus!");
      resetTimerToMode("focus", false);
    }

    renderAll();
  }

  function renderTimer() {
    const formatted = Logic.formatMMSS(appState.timer.remainingSec);
    els.timerReadout.textContent = formatted;
    const ratio =
      appState.timer.totalSec > 0
        ? Math.max(0, Math.min(1, appState.timer.remainingSec / appState.timer.totalSec))
        : 0;
    els.ringProgress.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    els.ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratio));
    document.title = appState.timer.running
      ? formatted + " • FocusFlow"
      : "FocusFlow — Kanban, Pomodoro & Habit Tracker";
  }

  // Rendering Helpers
  function renderAll() {
    renderSummary();
    renderFocusTaskSelect();
    renderKanban();
    renderHabits();
    renderHeatmap();
  }

  function renderSummary() {
    const today = Logic.localDateISO(new Date());
    let focusMinToday = 0;
    let sessionsToday = 0;

    appState.data.sessions.forEach(function (s) {
      if (s.date === today && s.mode === "focus") {
        focusMinToday += Number(s.minutes) || 0;
        sessionsToday++;
      }
    });

    const doneCount = appState.data.tasks.filter(function (t) {
      return t.status === "done";
    }).length;

    let bestStreak = 0;
    appState.data.habits.forEach(function (h) {
      const st = Logic.computeHabitStreaks(h.dates, new Date());
      if (st.current > bestStreak) bestStreak = st.current;
    });

    els.statFocusMin.textContent = focusMinToday + "m";
    els.statDoneTasks.textContent = String(doneCount);
    els.statBestStreak.textContent = bestStreak + "d";
    els.sessionTodayCount.textContent =
      sessionsToday + (sessionsToday === 1 ? " session today" : " sessions today");
  }

  function renderFocusTaskSelect() {
    const prev = appState.activeTaskId;
    els.selectFocusTask.innerHTML = "";

    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = "Free Focus (No task linked)";
    els.selectFocusTask.appendChild(emptyOpt);

    appState.data.tasks
      .filter(function (t) {
        return t.status !== "done";
      })
      .forEach(function (t) {
        const opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = t.title;
        els.selectFocusTask.appendChild(opt);
      });

    els.selectFocusTask.value = prev;
    if (els.selectFocusTask.value !== prev) {
      appState.activeTaskId = "";
    }
  }

  function renderKanban() {
    const filtered = Logic.filterTasks(
      appState.data.tasks,
      appState.searchQuery,
      appState.priorityFilter
    );

    const cols = {
      todo: els.colTodo,
      in_progress: els.colInProgress,
      done: els.colDone,
    };
    const counts = { todo: 0, in_progress: 0, done: 0 };

    STATUSES.forEach(function (st) {
      cols[st].innerHTML = "";
    });

    filtered.forEach(function (task) {
      const status = STATUSES.indexOf(task.status) !== -1 ? task.status : "todo";
      counts[status]++;
      cols[status].appendChild(createTaskCard(task, status));
    });

    STATUSES.forEach(function (st) {
      if (counts[st] === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-msg";
        empty.textContent = "No tasks here";
        cols[st].appendChild(empty);
      }
    });

    els.countTodo.textContent = String(counts.todo);
    els.countInProgress.textContent = String(counts.in_progress);
    els.countDone.textContent = String(counts.done);
  }

  function createTaskCard(task, status) {
    const card = document.createElement("div");
    card.className = "task-item" + (status === "done" ? " done" : "");
    if (appState.activeTaskId === task.id) {
      card.classList.add("active-focus");
    }
    card.draggable = true;

    card.addEventListener("dragstart", function (e) {
      appState.dragTaskId = task.id;
      if (e.dataTransfer) e.dataTransfer.setData("text/plain", task.id);
    });

    const top = document.createElement("div");
    top.className = "task-top";

    const titleEl = document.createElement("div");
    titleEl.className = "task-title";
    titleEl.setAttribute("dir", "auto");
    titleEl.textContent = task.title;

    const delBtn = document.createElement("button");
    delBtn.className = "btn btn-ghost btn-sm";
    delBtn.type = "button";
    delBtn.title = "Delete task";
    delBtn.textContent = "×";
    delBtn.addEventListener("click", function () {
      appState.data.tasks = appState.data.tasks.filter(function (t) {
        return t.id !== task.id;
      });
      if (appState.activeTaskId === task.id) appState.activeTaskId = "";
      persistState();
      renderAll();
    });

    top.appendChild(titleEl);
    top.appendChild(delBtn);

    const meta = document.createElement("div");
    meta.className = "task-meta";

    const prio = document.createElement("span");
    prio.className = "badge prio-" + (task.priority || "medium");
    prio.textContent = task.priority || "medium";
    meta.appendChild(prio);

    if (task.tag) {
      const tag = document.createElement("span");
      tag.className = "tag-pill";
      tag.setAttribute("dir", "auto");
      tag.textContent = task.tag;
      meta.appendChild(tag);
    }

    const pom = document.createElement("span");
    pom.className = "pom-count";
    pom.textContent = (task.donePomodoros || 0) + "/" + (task.estPomodoros || 1) + " pom";
    meta.appendChild(pom);

    const actions = document.createElement("div");
    actions.className = "task-actions";

    const moveBtns = document.createElement("div");
    moveBtns.className = "move-btns";
    const statusIdx = STATUSES.indexOf(status);

    if (statusIdx > 0) {
      const backBtn = document.createElement("button");
      backBtn.className = "btn btn-sm";
      backBtn.type = "button";
      backBtn.textContent = "←";
      backBtn.title = "Move left";
      backBtn.addEventListener("click", function () {
        moveTask(task.id, STATUSES[statusIdx - 1]);
      });
      moveBtns.appendChild(backBtn);
    }

    if (statusIdx < STATUSES.length - 1) {
      const fwdBtn = document.createElement("button");
      fwdBtn.className = "btn btn-sm";
      fwdBtn.type = "button";
      fwdBtn.textContent = "→";
      fwdBtn.title = "Move right";
      fwdBtn.addEventListener("click", function () {
        moveTask(task.id, STATUSES[statusIdx + 1]);
      });
      moveBtns.appendChild(fwdBtn);
    }

    actions.appendChild(moveBtns);

    if (status !== "done") {
      const focusBtn = document.createElement("button");
      focusBtn.className = "btn btn-sm";
      focusBtn.type = "button";
      focusBtn.textContent = appState.activeTaskId === task.id ? "Focused" : "Focus";
      focusBtn.addEventListener("click", function () {
        appState.activeTaskId = task.id;
        els.selectFocusTask.value = task.id;
        if (task.status === "todo") {
          task.status = "in_progress";
          persistState();
        }
        renderAll();
        showToast("Linked to Pomodoro timer");
      });
      actions.appendChild(focusBtn);
    }

    card.appendChild(top);
    card.appendChild(meta);
    card.appendChild(actions);
    return card;
  }

  function moveTask(taskId, nextStatus) {
    const task = appState.data.tasks.find(function (t) {
      return t.id === taskId;
    });
    if (!task) return;
    task.status = nextStatus;
    if (nextStatus === "done") {
      AudioEngine.playTickConfirm();
    }
    persistState();
    renderAll();
  }

  function renderHabits() {
    els.habitList.innerHTML = "";
    const habits = appState.data.habits;

    if (habits.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-msg";
      empty.textContent = "Add a daily habit above to start building streaks.";
      els.habitList.appendChild(empty);
      return;
    }

    const now = new Date();
    const recentDays = [];
    for (let offset = -6; offset <= 0; offset++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      recentDays.push({
        iso: Logic.localDateISO(d),
        label: d.toLocaleDateString(undefined, { weekday: "narrow" }),
        dayNum: d.getDate(),
      });
    }

    habits.forEach(function (habit) {
      const row = document.createElement("div");
      row.className = "habit-row";

      const info = document.createElement("div");
      info.className = "habit-info";

      const dot = document.createElement("span");
      dot.className = "habit-dot";
      dot.style.background = habit.color || "#6366f1";

      const name = document.createElement("span");
      name.className = "habit-name";
      name.setAttribute("dir", "auto");
      name.textContent = habit.name;

      const streaks = Logic.computeHabitStreaks(habit.dates, now);
      const badge = document.createElement("span");
      badge.className = "streak-badge";
      badge.textContent = streaks.current + "d (best " + streaks.longest + "d)";

      info.appendChild(dot);
      info.appendChild(name);
      info.appendChild(badge);

      const daysWrap = document.createElement("div");
      daysWrap.className = "habit-days";

      const dateSet = new Set(habit.dates || []);
      recentDays.forEach(function (day) {
        const btn = document.createElement("button");
        btn.type = "button";
        const checked = dateSet.has(day.iso);
        btn.className = "day-btn" + (checked ? " checked" : "");
        if (checked) {
          btn.style.background = habit.color || "#6366f1";
        }
        btn.title = day.iso;
        btn.textContent = day.label + "\n" + day.dayNum;
        btn.addEventListener("click", function () {
          toggleHabitDate(habit.id, day.iso);
        });
        daysWrap.appendChild(btn);
      });

      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-ghost btn-sm";
      delBtn.type = "button";
      delBtn.title = "Delete habit";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", function () {
        appState.data.habits = appState.data.habits.filter(function (h) {
          return h.id !== habit.id;
        });
        persistState();
        renderAll();
      });

      daysWrap.appendChild(delBtn);
      row.appendChild(info);
      row.appendChild(daysWrap);
      els.habitList.appendChild(row);
    });
  }

  function toggleHabitDate(habitId, isoDate) {
    const habit = appState.data.habits.find(function (h) {
      return h.id === habitId;
    });
    if (!habit) return;
    const idx = habit.dates.indexOf(isoDate);
    if (idx === -1) {
      habit.dates.push(isoDate);
      AudioEngine.playTickConfirm();
    } else {
      habit.dates.splice(idx, 1);
    }
    persistState();
    renderAll();
  }

  function renderHeatmap() {
    els.heatmapGrid.innerHTML = "";
    const cells = Logic.buildHeatmap(appState.data.habits, appState.data.sessions, new Date(), 84);
    let totalActions = 0;

    cells.forEach(function (cell) {
      totalActions += cell.count;
      const div = document.createElement("div");
      div.className = "heat-cell" + (cell.level > 0 ? " lvl-" + cell.level : "");
      div.title = cell.date + ": " + cell.count + (cell.count === 1 ? " action" : " actions");
      els.heatmapGrid.appendChild(div);
    });

    els.heatmapTotal.textContent = totalActions + " actions (12w)";
  }

  // Drag & Drop columns
  document.querySelectorAll(".kanban-col").forEach(function (col) {
    col.addEventListener("dragover", function (e) {
      e.preventDefault();
      col.classList.add("drag-over");
    });
    col.addEventListener("dragleave", function () {
      col.classList.remove("drag-over");
    });
    col.addEventListener("drop", function (e) {
      e.preventDefault();
      col.classList.remove("drag-over");
      const taskId = appState.dragTaskId || (e.dataTransfer && e.dataTransfer.getData("text/plain"));
      const targetStatus = col.getAttribute("data-status");
      if (taskId && targetStatus) {
        moveTask(taskId, targetStatus);
      }
      appState.dragTaskId = null;
    });
  });

  // Event Listeners
  els.taskForm.addEventListener("submit", function (e) {
    e.preventDefault();
    const title = els.inputTaskTitle.value.trim();
    if (!title) return;
    appState.data.tasks.unshift({
      id: makeId("t"),
      title: title,
      status: "todo",
      priority: els.selectTaskPrio.value || "medium",
      tag: els.inputTaskTag.value.trim(),
      estPomodoros: Math.max(1, parseInt(els.inputTaskEst.value, 10) || 1),
      donePomodoros: 0,
      createdAt: Logic.localDateISO(new Date()),
    });
    els.inputTaskTitle.value = "";
    els.inputTaskTag.value = "";
    els.inputTaskEst.value = "1";
    persistState();
    renderAll();
  });

  els.btnClearDone.addEventListener("click", function () {
    const before = appState.data.tasks.length;
    appState.data.tasks = appState.data.tasks.filter(function (t) {
      return t.status !== "done";
    });
    if (appState.data.tasks.length !== before) {
      persistState();
      renderAll();
      showToast("Cleared completed tasks");
    }
  });

  els.inputSearch.addEventListener("input", function () {
    appState.searchQuery = els.inputSearch.value;
    renderKanban();
  });

  els.prioFilters.addEventListener("click", function (e) {
    const btn = e.target.closest("[data-prio]");
    if (!btn) return;
    appState.priorityFilter = btn.getAttribute("data-prio");
    els.prioFilters.querySelectorAll("[data-prio]").forEach(function (el) {
      el.classList.toggle("active", el === btn);
    });
    renderKanban();
  });

  els.habitForm.addEventListener("submit", function (e) {
    e.preventDefault();
    const name = els.inputHabitName.value.trim();
    if (!name) return;
    appState.data.habits.push({
      id: makeId("h"),
      name: name,
      color: els.selectHabitColor.value || "#6366f1",
      dates: [],
    });
    els.inputHabitName.value = "";
    persistState();
    renderAll();
  });

  els.pomodoroModes.addEventListener("click", function (e) {
    const btn = e.target.closest("[data-mode]");
    if (btn) resetTimerToMode(btn.getAttribute("data-mode"), false);
  });

  els.btnTimerStart.addEventListener("click", toggleTimer);
  els.btnTimerReset.addEventListener("click", function () {
    resetTimerToMode(appState.timer.mode, false);
  });
  els.btnTimerSkip.addEventListener("click", completeCurrentSession);

  els.selectFocusTask.addEventListener("change", function () {
    appState.activeTaskId = els.selectFocusTask.value;
    renderKanban();
  });

  function updateDurationSetting(key, inputEl, minVal, maxVal) {
    const val = Math.max(minVal, Math.min(maxVal, parseInt(inputEl.value, 10) || minVal));
    appState.data.settings[key] = val;
    inputEl.value = String(val);
    persistState();
    if (!appState.timer.running) {
      resetTimerToMode(appState.timer.mode, false);
    }
  }

  els.numFocusMin.addEventListener("change", function () {
    updateDurationSetting("focusMinutes", els.numFocusMin, 1, 120);
  });
  els.numShortMin.addEventListener("change", function () {
    updateDurationSetting("shortBreakMinutes", els.numShortMin, 1, 60);
  });
  els.numLongMin.addEventListener("change", function () {
    updateDurationSetting("longBreakMinutes", els.numLongMin, 1, 90);
  });

  els.chkSound.addEventListener("change", function () {
    appState.data.settings.soundEnabled = els.chkSound.checked;
    AudioEngine.soundEnabled = els.chkSound.checked;
    persistState();
  });

  els.chkAmbient.addEventListener("change", function () {
    const on = AudioEngine.setAmbientNoise(els.chkAmbient.checked);
    appState.data.settings.ambientNoise = on;
    els.chkAmbient.checked = on;
    persistState();
  });

  // Export & Import
  els.btnExportJson.addEventListener("click", function () {
    const blob = new Blob([JSON.stringify(appState.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "focusflow-backup-" + Logic.localDateISO(new Date()) + ".json";
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    showToast("Backup JSON exported");
  });

  els.btnImportJson.addEventListener("click", function () {
    els.fileImport.click();
  });

  els.fileImport.addEventListener("change", function () {
    const file = els.fileImport.files && els.fileImport.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.habits) || !Array.isArray(parsed.sessions)) {
          throw new Error("Invalid FocusFlow backup file");
        }
        appState.data = parsed;
        persistState();
        applySettingsToUI();
        renderAll();
        showToast("Backup imported successfully");
      } catch (err) {
        showToast("Invalid JSON backup");
      } finally {
        els.fileImport.value = "";
      }
    };
    reader.readAsText(file);
  });

  els.btnExportCsv.addEventListener("click", function () {
    if (appState.serverConnected) {
      window.location.href = "/api/export/csv";
      showToast("Downloading CSV report");
      return;
    }
    const csvContent = "\ufeff" + Logic.buildLocalCsv(appState.data);
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "focusflow-report.csv";
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    showToast("CSV report exported");
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", function (e) {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.code === "Space") {
      e.preventDefault();
      toggleTimer();
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      els.inputTaskTitle.focus();
    } else if (e.key === "1") {
      resetTimerToMode("focus", false);
    } else if (e.key === "2") {
      resetTimerToMode("short", false);
    } else if (e.key === "3") {
      resetTimerToMode("long", false);
    }
  });

  loadInitialState();
})(window);
