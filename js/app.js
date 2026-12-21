import {
  SCHEMA_VERSION,
  generateId,
  loadState,
  saveState,
  mergeSeedExercises,
  createStarterRoutines,
  loadActiveWorkout,
  saveActiveWorkout,
  clearActiveWorkout,
  loadTimerState,
  saveTimerState,
  clearTimerState,
  exportBackupJson,
  parseAndValidateBackup,
  getStorageSizeKB
} from './storage.js';

import {
  parseWeight,
  estimate1RM,
  getSortedWorkoutsDesc,
  getLastEntryForExercise,
  getExerciseSummary,
  calcWorkoutVolume,
  detectNewPRs,
  formatKg,
  formatShortDate,
  formatFullDate,
  formatDuration
} from './stats.js';

const MUSCLES = [
  { id: 'todos', label: 'Todos' },
  { id: 'pecho', label: 'Pecho' },
  { id: 'espalda', label: 'Espalda' },
  { id: 'piernas', label: 'Piernas' },
  { id: 'hombros', label: 'Hombros' },
  { id: 'biceps', label: 'Bíceps' },
  { id: 'triceps', label: 'Tríceps' },
  { id: 'abdomen', label: 'Abdomen' },
  { id: 'otro', label: 'Otro' }
];

const EQUIPMENTS = [
  { id: 'todos', label: 'Todo equipo' },
  { id: 'maquina', label: 'Máquina' },
  { id: 'polea', label: 'Polea' },
  { id: 'mancuerna', label: 'Mancuerna' },
  { id: 'barra', label: 'Barra' },
  { id: 'peso_corporal', label: 'Peso corporal' }
];

const WEIGHT_MODES = {
  total: 'Peso total',
  por_mancuerna: 'Por mancuerna',
  solo_lastre: 'Solo lastre',
  peso_corporal: 'Peso corporal'
};

const MUSCLE_LABELS = Object.fromEntries(MUSCLES.map((m) => [m.id, m.label]));
const EQUIP_LABELS = Object.fromEntries(EQUIPMENTS.map((e) => [e.id, e.label]));

const state = loadState();
let activeWorkout = loadActiveWorkout();
let currentTab = 'train';

let exerciseSearch = '';
let exerciseMuscleFilter = 'todos';
let exerciseEquipFilter = 'todos';

let progressExerciseId = null;
let progressMetric = 'best1RM';

let routineDraft = null;
let workoutClockId = null;
let restTimerIntervalId = null;
let restEndAt = null;
let audioCtx = null;

const elMain = document.getElementById('app-main');
const elTitle = document.getElementById('page-title');
const elSubtitle = document.getElementById('page-subtitle');
const elModalRoot = document.getElementById('modal-root');
const elToastRoot = document.getElementById('toast-root');
const elRestBar = document.getElementById('rest-timer-bar');
const elRestValue = document.getElementById('rest-timer-value');

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function normalize(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getExerciseMap() {
  return new Map(state.exercises.map((ex) => [ex.id, ex]));
}

function showToast(message, type = '') {
  const div = document.createElement('div');
  div.className = `toast ${type}`.trim();
  div.textContent = message;
  elToastRoot.appendChild(div);
  setTimeout(() => div.remove(), 2600);
}

function unlockAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioCtx) audioCtx = new AudioContextClass();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {
    // Ignorar en navegadores sin Web Audio
  }
}

function playBeep() {
  try {
    if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
  } catch {
    // iOS puede ignorar vibrate
  }
  try {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch {
    // Silencioso si no hay audio habilitado
  }
}

/* ---------- Rest Timer (reloj real) ---------- */

function startRestTimer(seconds) {
  const sec = Math.max(10, Number(seconds) || 90);
  restEndAt = Date.now() + sec * 1000;
  saveTimerState(restEndAt);
  updateRestTimerUI();
  ensureRestInterval();
}

function adjustRestTimer(deltaSec) {
  if (!restEndAt) return;
  const remainingMs = Math.max(0, restEndAt - Date.now()) + deltaSec * 1000;
  if (remainingMs <= 1000) {
    stopRestTimer(false);
    return;
  }
  restEndAt = Date.now() + remainingMs;
  saveTimerState(restEndAt);
  updateRestTimerUI();
}

function stopRestTimer(silent = true) {
  restEndAt = null;
  clearTimerState();
  if (restTimerIntervalId) {
    clearInterval(restTimerIntervalId);
    restTimerIntervalId = null;
  }
  elRestBar.classList.add('hidden');
  if (!silent) showToast('Descanso saltado');
}

function ensureRestInterval() {
  if (restTimerIntervalId) clearInterval(restTimerIntervalId);
  restTimerIntervalId = setInterval(updateRestTimerUI, 250);
}

function updateRestTimerUI() {
  if (!restEndAt) {
    elRestBar.classList.add('hidden');
    return;
  }
  const remainMs = restEndAt - Date.now();
  if (remainMs <= 0) {
    stopRestTimer(true);
    playBeep();
    showToast('Descanso terminado — ¡a darle!', 'accent');
    return;
  }
  const remainSec = Math.ceil(remainMs / 1000);
  elRestValue.textContent = formatDuration(remainSec);
  elRestBar.classList.remove('hidden');
}

function restoreRestTimerIfAny() {
  const saved = loadTimerState();
  if (saved && saved.endAt > Date.now()) {
    restEndAt = saved.endAt;
    updateRestTimerUI();
    ensureRestInterval();
  } else {
    clearTimerState();
  }
}

/* ---------- Modal Helper ---------- */

function openModal(html, onReady) {
  elModalRoot.innerHTML = `<div class="modal-sheet">${html}</div>`;
  elModalRoot.classList.remove('hidden');
  document.body.classList.add('modal-open');

  elModalRoot.onclick = (e) => {
    if (e.target === elModalRoot) closeModal();
  };
  elModalRoot.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });

  if (onReady) onReady(elModalRoot);
}

function closeModal() {
  elModalRoot.classList.add('hidden');
  elModalRoot.innerHTML = '';
  document.body.classList.remove('modal-open');
}

/* ---------- Workout Clock ---------- */

function ensureWorkoutClock() {
  if (workoutClockId) {
    clearInterval(workoutClockId);
    workoutClockId = null;
  }
  if (!activeWorkout) return;
  const tick = () => {
    const el = document.getElementById('workout-elapsed');
    if (el && activeWorkout) {
      el.textContent = formatDuration((Date.now() - activeWorkout.startedAt) / 1000);
    }
  };
  tick();
  workoutClockId = setInterval(tick, 1000);
}

/* ---------- Navigation & Header ---------- */

function setHeader() {
  const titles = {
    train: ['Entrenar', activeWorkout ? activeWorkout.routineName : 'Elegí una rutina o empezá libre'],
    routines: ['Rutinas', `${state.routines.length} guardadas`],
    exercises: ['Ejercicios', `${state.exercises.length} en el catálogo`],
    progress: ['Progreso', `${state.workouts.length} sesiones registradas`]
  };
  const [t, s] = titles[currentTab] || titles.train;
  elTitle.textContent = t;
  elSubtitle.textContent = s;

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === currentTab);
  });
}

function switchTab(tab) {
  currentTab = tab;
  render();
}

function render() {
  setHeader();
  if (currentTab === 'train') renderTrainView();
  if (currentTab === 'routines') renderRoutinesView();
  if (currentTab === 'exercises') renderExercisesView();
  if (currentTab === 'progress') renderProgressView();
  ensureWorkoutClock();
}

/* ---------- VIEW 1: Entrenar ---------- */

function buildEntryFromTemplate(exerciseId, targetSets = 3, targetReps = '8-12', restSec = 90) {
  const exMap = getExerciseMap();
  const ex = exMap.get(exerciseId);
  const last = getLastEntryForExercise(state.workouts, exerciseId);
  const count = Math.max(1, Math.min(20, Number(targetSets) || 3));
  const sets = [];

  for (let i = 0; i < count; i++) {
    const prevSet = last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null;
    sets.push({
      id: generateId('set'),
      kg: prevSet ? formatKg(prevSet.kg) : '',
      reps: prevSet ? String(prevSet.reps) : '',
      prevLabel: prevSet ? `${formatKg(prevSet.kg)}×${prevSet.reps}` : '—',
      done: false
    });
  }

  return {
    id: generateId('ent'),
    exerciseId,
    exerciseName: ex ? ex.name : 'Ejercicio',
    targetReps: targetReps || '',
    restSec: Number(restSec) || 90,
    sets
  };
}

function startWorkoutFromRoutine(routine) {
  activeWorkout = {
    id: generateId('wk'),
    routineId: routine ? routine.id : null,
    routineName: routine ? routine.name : 'Entrenamiento libre',
    startedAt: Date.now(),
    entries: routine
      ? routine.items.map((item) =>
          buildEntryFromTemplate(item.exerciseId, item.targetSets, item.targetReps, item.restSec)
        )
      : []
  };
  saveActiveWorkout(activeWorkout);
  currentTab = 'train';
  render();
}

function renderTrainView() {
  if (!activeWorkout) {
    renderTrainIdle();
    return;
  }
  renderTrainActive();
}

function renderTrainIdle() {
  const exMap = getExerciseMap();
  const sorted = getSortedWorkoutsDesc(state.workouts);
  const lastWk = sorted[0];

  const lastWkCard = lastWk
    ? `
      <div class="card-muted">
        <div class="row-between">
          <div>
            <div class="stat-label">Última sesión</div>
            <strong>${escapeHtml(lastWk.routineName || 'Entrenamiento libre')}</strong>
            <div class="card-meta">${escapeHtml(formatFullDate(lastWk.date))} · Volumen ${formatKg(Math.round(calcWorkoutVolume(lastWk)))} kg</div>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-see-last-wk">Ver</button>
        </div>
      </div>
    `
    : '';

  const routinesHtml = state.routines.length
    ? state.routines
        .map((rt) => {
          const totalSets = rt.items.reduce((acc, it) => acc + (Number(it.targetSets) || 0), 0);
          const preview = rt.items
            .slice(0, 4)
            .map((it) => exMap.get(it.exerciseId)?.name || 'Ejercicio')
            .join(' · ');
          const extra = rt.items.length > 4 ? ` +${rt.items.length - 4}` : '';
          return `
            <div class="card">
              <div class="card-header">
                <div>
                  <h3 class="card-title">${escapeHtml(rt.name)}</h3>
                  <div class="card-meta">${rt.items.length} ejercicios · ${totalSets} series</div>
                </div>
                <button class="btn btn-primary btn-sm" type="button" data-start-routine="${escapeHtml(rt.id)}">Iniciar</button>
              </div>
              <div class="card-meta">${escapeHtml(preview)}${escapeHtml(extra)}</div>
            </div>
          `;
        })
        .join('')
    : `
      <div class="empty-state">
        <strong>No tenés rutinas creadas</strong>
        Armá una en la pestaña Rutinas o arrancá un entrenamiento libre.
      </div>
    `;

  elMain.innerHTML = `
    ${lastWkCard}
    <button class="btn btn-secondary btn-block" type="button" id="btn-start-free">
      + Entrenamiento libre
    </button>
    <p class="section-label">Tus rutinas</p>
    <div class="stack">${routinesHtml}</div>
  `;

  elMain.querySelector('#btn-start-free')?.addEventListener('click', () => startWorkoutFromRoutine(null));
  elMain.querySelector('#btn-see-last-wk')?.addEventListener('click', () => openWorkoutDetailModal(lastWk.id));
  elMain.querySelectorAll('[data-start-routine]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rt = state.routines.find((r) => r.id === btn.dataset.startRoutine);
      if (rt) startWorkoutFromRoutine(rt);
    });
  });
}

function renderTrainActive() {
  const exMap = getExerciseMap();

  const entriesHtml = activeWorkout.entries.length
    ? activeWorkout.entries
        .map((entry, entryIdx) => {
          const ex = exMap.get(entry.exerciseId);
          const name = ex ? ex.name : entry.exerciseName || 'Ejercicio';
          const weightMode = ex ? WEIGHT_MODES[ex.weightMode] || 'Peso total' : '';
          const last = getLastEntryForExercise(state.workouts, entry.exerciseId);
          const lastBest = last
            ? last.sets.reduce(
                (best, s) => (estimate1RM(s.kg, s.reps) > estimate1RM(best.kg, best.reps) ? s : best),
                last.sets[0]
              )
            : null;
          const noteText = ex?.note || '';

          const setsHtml = entry.sets
            .map(
              (set, sIdx) => `
              <div class="set-row ${set.done ? 'done' : ''}" data-entry-idx="${entryIdx}" data-set-idx="${sIdx}">
                <div class="set-index tabular">${sIdx + 1}</div>
                <div class="set-prev tabular">${escapeHtml(set.prevLabel || '—')}</div>
                <input
                  class="set-input"
                  type="text"
                  inputmode="decimal"
                  placeholder="kg"
                  value="${escapeHtml(set.kg)}"
                  data-field="kg"
                  aria-label="Peso serie ${sIdx + 1}"
                >
                <input
                  class="set-input"
                  type="text"
                  inputmode="numeric"
                  placeholder="reps"
                  value="${escapeHtml(set.reps)}"
                  data-field="reps"
                  aria-label="Reps serie ${sIdx + 1}"
                >
                <button class="check-btn" type="button" data-toggle-done="${entryIdx}:${sIdx}" aria-label="Marcar serie hecha">
                  ${set.done ? '✓' : '○'}
                </button>
                <button class="remove-set-btn" type="button" data-remove-set="${entryIdx}:${sIdx}" aria-label="Quitar serie">×</button>
              </div>
            `
            )
            .join('');

          return `
            <div class="card">
              <div class="card-header">
                <div style="min-width:0">
                  <h3 class="card-title">${escapeHtml(name)}</h3>
                  <div class="badges">
                    ${ex ? `<span class="badge">${escapeHtml(MUSCLE_LABELS[ex.muscle] || ex.muscle)}</span>` : ''}
                    ${weightMode ? `<span class="badge blue">${escapeHtml(weightMode)}</span>` : ''}
                    ${entry.targetReps ? `<span class="badge">Obj: ${escapeHtml(entry.targetReps)}</span>` : ''}
                    <span class="badge">Desc: ${entry.restSec}s</span>
                  </div>
                  ${lastBest ? `<div class="card-meta" style="margin-top:6px">Última vez (${formatShortDate(last.date)}): mejor serie <strong>${formatKg(lastBest.kg)} kg × ${lastBest.reps}</strong></div>` : ''}
                </div>
                <button class="btn btn-ghost btn-sm" type="button" data-remove-entry="${entryIdx}" aria-label="Quitar ejercicio">✕</button>
              </div>

              <button class="note-box ${noteText ? '' : 'empty'}" style="width:100%;text-align:left" type="button" data-edit-note="${escapeHtml(entry.exerciseId)}">
                <span>${noteText ? `📝 ${escapeHtml(noteText)}` : '+ Agregar nota fija (asiento, agarre, ajuste...)'}</span>
              </button>

              <div class="sets-head">
                <div>#</div>
                <div>Ant.</div>
                <div>kg</div>
                <div>reps</div>
                <div>✓</div>
                <div></div>
              </div>
              <div class="stack" style="gap:4px">${setsHtml}</div>

              <div class="row-between" style="margin-top:10px">
                <button class="btn btn-secondary btn-sm" type="button" data-add-set="${entryIdx}">+ Serie</button>
                <button class="btn btn-ghost btn-sm" type="button" data-jump-progress="${escapeHtml(entry.exerciseId)}">Ver progreso →</button>
              </div>
            </div>
          `;
        })
        .join('')
    : `
      <div class="empty-state">
        <strong>Sesión vacía</strong>
        Agregá ejercicios abajo para empezar a registrar tus series.
      </div>
    `;

  elMain.innerHTML = `
    <div class="workout-bar">
      <div>
        <div class="stat-label">En curso</div>
        <div id="workout-elapsed" class="workout-timer tabular">00:00</div>
      </div>
      <div class="row">
        <button class="btn btn-danger btn-sm" type="button" id="btn-cancel-wk">Cancelar</button>
        <button class="btn btn-primary btn-sm" type="button" id="btn-finish-wk">Finalizar</button>
      </div>
    </div>

    <div class="stack">${entriesHtml}</div>

    <button class="btn btn-secondary btn-block" type="button" id="btn-add-wk-exercise">
      + Agregar ejercicio
    </button>
  `;

  elMain.querySelector('#btn-cancel-wk')?.addEventListener('click', () => {
    if (!confirm('¿Cancelar el entrenamiento actual? Se perderán las series de esta sesión.')) return;
    activeWorkout = null;
    clearActiveWorkout();
    stopRestTimer(true);
    render();
  });

  elMain.querySelector('#btn-finish-wk')?.addEventListener('click', finishActiveWorkout);

  elMain.querySelector('#btn-add-wk-exercise')?.addEventListener('click', () => {
    openExercisePickerModal((ex) => {
      activeWorkout.entries.push(buildEntryFromTemplate(ex.id, 3, '8-12', 90));
      saveActiveWorkout(activeWorkout);
      renderTrainActive();
    });
  });

  elMain.querySelectorAll('.set-input').forEach((input) => {
    input.addEventListener('input', () => {
      const row = input.closest('.set-row');
      const eIdx = Number(row.dataset.entryIdx);
      const sIdx = Number(row.dataset.setIdx);
      const field = input.dataset.field;
      const set = activeWorkout.entries[eIdx]?.sets[sIdx];
      if (!set) return;
      set[field] = input.value;
      saveActiveWorkout(activeWorkout);
    });
  });

  elMain.querySelectorAll('[data-toggle-done]').forEach((btn) => {
    btn.addEventListener('click', () => {
      unlockAudio();
      const [eIdx, sIdx] = btn.dataset.toggleDone.split(':').map(Number);
      const entry = activeWorkout.entries[eIdx];
      const set = entry?.sets[sIdx];
      if (!set) return;

      if (!set.done) {
        const kgVal = parseWeight(set.kg);
        const repsVal = parseInt(String(set.reps).trim(), 10);
        if (!Number.isFinite(kgVal)) {
          showToast('Poné un peso válido (ej: 40 o 12,5)', 'danger');
          return;
        }
        if (!Number.isFinite(repsVal) || repsVal <= 0) {
          showToast('Completá las repeticiones', 'danger');
          return;
        }
        set.kg = formatKg(kgVal);
        set.reps = String(repsVal);
        set.done = true;
        startRestTimer(entry.restSec || 90);
      } else {
        set.done = false;
      }

      saveActiveWorkout(activeWorkout);
      renderTrainActive();
    });
  });

  elMain.querySelectorAll('[data-add-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eIdx = Number(btn.dataset.addSet);
      const entry = activeWorkout.entries[eIdx];
      if (!entry) return;
      const lastSet = entry.sets[entry.sets.length - 1];
      entry.sets.push({
        id: generateId('set'),
        kg: lastSet ? lastSet.kg : '',
        reps: lastSet ? lastSet.reps : '',
        prevLabel: '—',
        done: false
      });
      saveActiveWorkout(activeWorkout);
      renderTrainActive();
    });
  });

  elMain.querySelectorAll('[data-remove-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [eIdx, sIdx] = btn.dataset.removeSet.split(':').map(Number);
      const entry = activeWorkout.entries[eIdx];
      if (!entry) return;
      if (entry.sets.length <= 1) {
        showToast('Cada ejercicio necesita al menos 1 serie');
        return;
      }
      entry.sets.splice(sIdx, 1);
      saveActiveWorkout(activeWorkout);
      renderTrainActive();
    });
  });

  elMain.querySelectorAll('[data-remove-entry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eIdx = Number(btn.dataset.removeEntry);
      if (!confirm('¿Quitar este ejercicio de la sesión actual?')) return;
      activeWorkout.entries.splice(eIdx, 1);
      saveActiveWorkout(activeWorkout);
      renderTrainActive();
    });
  });

  elMain.querySelectorAll('[data-edit-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const exId = btn.dataset.editNote;
      const ex = state.exercises.find((item) => item.id === exId);
      if (!ex) return;
      openNoteModal(ex);
    });
  });

  elMain.querySelectorAll('[data-jump-progress]').forEach((btn) => {
    btn.addEventListener('click', () => {
      progressExerciseId = btn.dataset.jumpProgress;
      switchTab('progress');
    });
  });
}

function finishActiveWorkout() {
  if (!activeWorkout) return;

  const cleanedEntries = activeWorkout.entries
    .map((entry) => ({
      exerciseId: entry.exerciseId,
      exerciseName: entry.exerciseName,
      sets: entry.sets
        .filter((s) => s.done)
        .map((s) => ({
          kg: parseWeight(s.kg) || 0,
          reps: parseInt(s.reps, 10) || 0,
          done: true
        }))
    }))
    .filter((entry) => entry.sets.length > 0);

  if (cleanedEntries.length === 0) {
    showToast('Marcá al menos una serie hecha (✓) antes de finalizar', 'danger');
    return;
  }

  const finished = {
    id: activeWorkout.id,
    routineId: activeWorkout.routineId,
    routineName: activeWorkout.routineName,
    date: new Date().toISOString(),
    durationSec: Math.max(1, Math.round((Date.now() - activeWorkout.startedAt) / 1000)),
    entries: cleanedEntries
  };

  const prs = detectNewPRs(state.workouts, finished, getExerciseMap());
  state.workouts.push(finished);
  saveState(state);

  activeWorkout = null;
  clearActiveWorkout();
  stopRestTimer(true);

  render();
  openWorkoutSummaryModal(finished, prs);
}

function openWorkoutSummaryModal(workout, prs) {
  const volume = Math.round(calcWorkoutVolume(workout));
  const doneSets = workout.entries.reduce((acc, e) => acc + e.sets.length, 0);
  const prsHtml = prs.length
    ? `
      <div class="card-muted" style="border-color:rgba(34,197,94,0.45)">
        <div class="stat-label" style="color:var(--accent)">Récords nuevos</div>
        <div class="stack" style="gap:6px;margin-top:8px">
          ${prs
            .map(
              (pr) => `
              <div class="row-between">
                <span>${escapeHtml(pr.name)}</span>
                <span class="badge accent">${escapeHtml(pr.type)}: ${escapeHtml(pr.value)}</span>
              </div>
            `
            )
            .join('')}
        </div>
      </div>
    `
    : '';

  openModal(`
    <div class="modal-header">
      <h2>Sesión guardada</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Duración</div>
          <div class="stat-value">${formatDuration(workout.durationSec || 0)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Volumen total</div>
          <div class="stat-value">${formatKg(volume)} kg</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Series hechas</div>
          <div class="stat-value">${doneSets}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Ejercicios</div>
          <div class="stat-value">${workout.entries.length}</div>
        </div>
      </div>
      ${prsHtml}
      <button class="btn btn-primary btn-block" type="button" data-close-modal>Listo</button>
    </div>
  `);
}

/* ---------- VIEW 2: Rutinas ---------- */

function renderRoutinesView() {
  const exMap = getExerciseMap();

  const listHtml = state.routines.length
    ? state.routines
        .map((rt) => {
          const itemsPreview = rt.items
            .map((it) => `${exMap.get(it.exerciseId)?.name || 'Ejercicio'} (${it.targetSets}×${it.targetReps})`)
            .join(' · ');
          return `
            <div class="card">
              <div class="card-header">
                <div>
                  <h3 class="card-title">${escapeHtml(rt.name)}</h3>
                  <div class="card-meta">${rt.items.length} ejercicios</div>
                </div>
                <button class="btn btn-primary btn-sm" type="button" data-rt-start="${escapeHtml(rt.id)}">Entrenar</button>
              </div>
              <div class="card-meta" style="margin-bottom:10px">${escapeHtml(itemsPreview || 'Sin ejercicios')}</div>
              <div class="row-wrap">
                <button class="btn btn-secondary btn-sm" type="button" data-rt-edit="${escapeHtml(rt.id)}">Editar</button>
                <button class="btn btn-secondary btn-sm" type="button" data-rt-dup="${escapeHtml(rt.id)}">Duplicar</button>
                <button class="btn btn-danger btn-sm" type="button" data-rt-del="${escapeHtml(rt.id)}">Eliminar</button>
              </div>
            </div>
          `;
        })
        .join('')
    : `
      <div class="empty-state">
        <strong>Sin rutinas</strong>
        Creá tu primera rutina para empezar más rápido en el gym.
      </div>
    `;

  elMain.innerHTML = `
    <button class="btn btn-primary btn-block" type="button" id="btn-new-routine">+ Nueva rutina</button>
    <div class="stack">${listHtml}</div>
  `;

  elMain.querySelector('#btn-new-routine')?.addEventListener('click', () => {
    routineDraft = { id: null, name: '', items: [] };
    openRoutineEditorModal();
  });

  elMain.querySelectorAll('[data-rt-start]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rt = state.routines.find((r) => r.id === btn.dataset.rtStart);
      if (!rt) return;
      if (activeWorkout && !confirm('Ya tenés una sesión en curso. ¿Querés reemplazarla?')) return;
      startWorkoutFromRoutine(rt);
    });
  });

  elMain.querySelectorAll('[data-rt-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rt = state.routines.find((r) => r.id === btn.dataset.rtEdit);
      if (!rt) return;
      routineDraft = JSON.parse(JSON.stringify(rt));
      openRoutineEditorModal();
    });
  });

  elMain.querySelectorAll('[data-rt-dup]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rt = state.routines.find((r) => r.id === btn.dataset.rtDup);
      if (!rt) return;
      const copy = JSON.parse(JSON.stringify(rt));
      copy.id = generateId('rt');
      copy.name = `${rt.name} (copia)`;
      state.routines.push(copy);
      saveState(state);
      showToast('Rutina duplicada', 'accent');
      renderRoutinesView();
    });
  });

  elMain.querySelectorAll('[data-rt-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rt = state.routines.find((r) => r.id === btn.dataset.rtDel);
      if (!rt) return;
      if (!confirm(`¿Eliminar la rutina "${rt.name}"? Tu historial de sesiones se mantiene intacto.`)) return;
      state.routines = state.routines.filter((r) => r.id !== rt.id);
      saveState(state);
      showToast('Rutina eliminada');
      renderRoutinesView();
    });
  });
}

function openRoutineEditorModal() {
  const exMap = getExerciseMap();
  const itemsHtml = routineDraft.items.length
    ? routineDraft.items
        .map((it, idx) => {
          const ex = exMap.get(it.exerciseId);
          return `
            <div class="routine-edit-item" data-item-idx="${idx}">
              <div class="row-between">
                <strong style="font-size:14px">${escapeHtml(ex?.name || 'Ejercicio')}</strong>
                <div class="row" style="gap:4px">
                  <button class="pill-btn" type="button" data-move-up="${idx}" ${idx === 0 ? 'disabled style="opacity:0.4"' : ''}>↑</button>
                  <button class="pill-btn" type="button" data-move-down="${idx}" ${idx === routineDraft.items.length - 1 ? 'disabled style="opacity:0.4"' : ''}>↓</button>
                  <button class="pill-btn danger-soft" type="button" data-del-item="${idx}">×</button>
                </div>
              </div>
              <div class="routine-edit-grid">
                <div class="field">
                  <label>Series</label>
                  <input type="number" min="1" max="20" value="${escapeHtml(it.targetSets)}" data-item-field="targetSets">
                </div>
                <div class="field">
                  <label>Reps obj.</label>
                  <input type="text" placeholder="8-12" value="${escapeHtml(it.targetReps)}" data-item-field="targetReps">
                </div>
                <div class="field">
                  <label>Desc. (seg)</label>
                  <input type="number" min="15" max="600" step="15" value="${escapeHtml(it.restSec)}" data-item-field="restSec">
                </div>
              </div>
            </div>
          `;
        })
        .join('')
    : `<div class="empty-state">Todavía no agregaste ejercicios.</div>`;

  openModal(
    `
    <div class="modal-header">
      <h2>${routineDraft.id ? 'Editar rutina' : 'Nueva rutina'}</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="field">
        <label for="rt-name-input">Nombre de la rutina</label>
        <input id="rt-name-input" type="text" placeholder="Ej: Torso A, Día de pecho..." value="${escapeHtml(routineDraft.name)}">
      </div>
      <div class="stack">${itemsHtml}</div>
      <button class="btn btn-secondary btn-block" type="button" id="btn-rt-add-ex">+ Agregar ejercicio</button>
    </div>
    <div class="modal-footer">
      <button class="btn btn-secondary" type="button" data-close-modal style="flex:1">Cancelar</button>
      <button class="btn btn-primary" type="button" id="btn-rt-save" style="flex:1.4">Guardar</button>
    </div>
    `,
    (root) => {
      root.querySelector('#rt-name-input')?.addEventListener('input', (e) => {
        routineDraft.name = e.target.value;
      });

      root.querySelectorAll('.routine-edit-item').forEach((card) => {
        const idx = Number(card.dataset.itemIdx);
        card.querySelectorAll('[data-item-field]').forEach((inp) => {
          inp.addEventListener('input', () => {
            const field = inp.dataset.itemField;
            routineDraft.items[idx][field] =
              field === 'targetReps' ? inp.value : Math.max(1, Number(inp.value) || 1);
          });
        });
      });

      root.querySelectorAll('[data-move-up]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.moveUp);
          if (idx <= 0) return;
          const [moved] = routineDraft.items.splice(idx, 1);
          routineDraft.items.splice(idx - 1, 0, moved);
          openRoutineEditorModal();
        });
      });

      root.querySelectorAll('[data-move-down]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.moveDown);
          if (idx >= routineDraft.items.length - 1) return;
          const [moved] = routineDraft.items.splice(idx, 1);
          routineDraft.items.splice(idx + 1, 0, moved);
          openRoutineEditorModal();
        });
      });

      root.querySelectorAll('[data-del-item]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.delItem);
          routineDraft.items.splice(idx, 1);
          openRoutineEditorModal();
        });
      });

      root.querySelector('#btn-rt-add-ex')?.addEventListener('click', () => {
        openExercisePickerModal((ex) => {
          routineDraft.items.push({
            exerciseId: ex.id,
            targetSets: 3,
            targetReps: '8-12',
            restSec: 90
          });
          openRoutineEditorModal();
        });
      });

      root.querySelector('#btn-rt-save')?.addEventListener('click', () => {
        const name = routineDraft.name.trim();
        if (!name) {
          showToast('Poné un nombre para la rutina', 'danger');
          return;
        }
        if (routineDraft.items.length === 0) {
          showToast('Agregá al menos un ejercicio', 'danger');
          return;
        }
        if (routineDraft.id) {
          const idx = state.routines.findIndex((r) => r.id === routineDraft.id);
          if (idx !== -1) state.routines[idx] = { ...routineDraft, name };
        } else {
          state.routines.push({ ...routineDraft, id: generateId('rt'), name });
        }
        saveState(state);
        closeModal();
        showToast('Rutina guardada', 'accent');
        renderRoutinesView();
      });
    }
  );
}

/* ---------- VIEW 3: Ejercicios ---------- */

function getFilteredExercises() {
  const q = normalize(exerciseSearch);
  return state.exercises
    .filter((ex) => {
      if (exerciseMuscleFilter !== 'todos' && ex.muscle !== exerciseMuscleFilter) return false;
      if (exerciseEquipFilter !== 'todos' && ex.equipment !== exerciseEquipFilter) return false;
      if (!q) return true;
      const haystack = normalize(
        [ex.name, ...(ex.aliases || []), MUSCLE_LABELS[ex.muscle], EQUIP_LABELS[ex.equipment]].join(' ')
      );
      return haystack.includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function renderExercisesListMarkup() {
  const list = getFilteredExercises();
  if (list.length === 0) {
    return `<div class="empty-state"><strong>Sin resultados</strong>Probá otra búsqueda o creá el ejercicio propio.</div>`;
  }
  return list
    .map((ex) => {
      const summary = getExerciseSummary(state.workouts, ex.id);
      return `
        <button class="list-item" type="button" data-open-ex="${escapeHtml(ex.id)}">
          <div style="min-width:0">
            <strong style="display:block;font-size:15px">${escapeHtml(ex.name)}</strong>
            <div class="badges">
              <span class="badge">${escapeHtml(MUSCLE_LABELS[ex.muscle] || ex.muscle)}</span>
              <span class="badge">${escapeHtml(EQUIP_LABELS[ex.equipment] || ex.equipment)}</span>
              ${ex.note ? '<span class="badge blue">Con nota</span>' : ''}
              ${ex.isCustom ? '<span class="badge amber">Propio</span>' : ''}
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0">
            ${summary.sessions > 0 ? `<div class="tabular" style="font-size:13px;font-weight:700;color:var(--accent)">PR ${formatKg(summary.prWeight)} kg</div><div class="card-meta">${summary.sessions} ses.</div>` : '<div class="card-meta">→</div>'}
          </div>
        </button>
      `;
    })
    .join('');
}

function renderExercisesView() {
  const chipsHtml = MUSCLES.map(
    (m) => `<button class="chip ${exerciseMuscleFilter === m.id ? 'active' : ''}" type="button" data-muscle-chip="${m.id}">${m.label}</button>`
  ).join('');

  const equipOptions = EQUIPMENTS.map(
    (eq) => `<option value="${eq.id}" ${exerciseEquipFilter === eq.id ? 'selected' : ''}>${eq.label}</option>`
  ).join('');

  elMain.innerHTML = `
    <div class="row">
      <input id="ex-search" type="search" placeholder="Buscar máquina, ejercicio o alias (ej: peck deck, dorsalera)..." value="${escapeHtml(exerciseSearch)}">
      <button class="btn btn-primary btn-sm" type="button" id="btn-new-ex" style="white-space:nowrap;height:42px">+ Nuevo</button>
    </div>

    <div class="chips-scroll">${chipsHtml}</div>

    <select id="ex-equip-select" aria-label="Filtrar por equipo">${equipOptions}</select>

    <div id="ex-list-container" class="stack">${renderExercisesListMarkup()}</div>
  `;

  const bindListButtons = () => {
    elMain.querySelectorAll('[data-open-ex]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ex = state.exercises.find((item) => item.id === btn.dataset.openEx);
        if (ex) openExerciseDetailModal(ex);
      });
    });
  };
  bindListButtons();

  elMain.querySelector('#ex-search')?.addEventListener('input', (e) => {
    exerciseSearch = e.target.value;
    const container = elMain.querySelector('#ex-list-container');
    if (container) {
      container.innerHTML = renderExercisesListMarkup();
      bindListButtons();
    }
  });

  elMain.querySelectorAll('[data-muscle-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      exerciseMuscleFilter = btn.dataset.muscleChip;
      renderExercisesView();
    });
  });

  elMain.querySelector('#ex-equip-select')?.addEventListener('change', (e) => {
    exerciseEquipFilter = e.target.value;
    renderExercisesView();
  });

  elMain.querySelector('#btn-new-ex')?.addEventListener('click', () => openExerciseFormModal(null));
}

function openExerciseDetailModal(ex) {
  const summary = getExerciseSummary(state.workouts, ex.id);
  openModal(
    `
    <div class="modal-header">
      <h2>${escapeHtml(ex.name)}</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="badges" style="margin-top:0">
        <span class="badge">${escapeHtml(MUSCLE_LABELS[ex.muscle] || ex.muscle)}</span>
        <span class="badge">${escapeHtml(EQUIP_LABELS[ex.equipment] || ex.equipment)}</span>
        <span class="badge blue">${escapeHtml(WEIGHT_MODES[ex.weightMode] || 'Peso total')}</span>
      </div>
      ${ex.aliases?.length ? `<div class="card-meta">También conocido como: ${escapeHtml(ex.aliases.join(', '))}</div>` : ''}
      ${ex.note ? `<div class="note-box"><span>📝 ${escapeHtml(ex.note)}</span></div>` : '<div class="note-box empty"><span>Sin nota fija (ej: asiento, agarre o inclinación).</span></div>'}

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">PR peso</div>
          <div class="stat-value">${summary.sessions ? `${formatKg(summary.prWeight)} kg` : '—'}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">1RM est.</div>
          <div class="stat-value">${summary.sessions ? `${formatKg(summary.pr1RM)} kg` : '—'}</div>
        </div>
      </div>

      <button class="btn btn-primary btn-block" type="button" id="btn-detail-progress">Ver gráfico y progreso</button>
      <div class="row">
        <button class="btn btn-secondary" style="flex:1" type="button" id="btn-detail-edit">Editar / Nota</button>
        ${ex.isCustom ? '<button class="btn btn-danger" style="flex:1" type="button" id="btn-detail-del">Eliminar</button>' : ''}
      </div>
    </div>
    `,
    (root) => {
      root.querySelector('#btn-detail-progress')?.addEventListener('click', () => {
        progressExerciseId = ex.id;
        closeModal();
        switchTab('progress');
      });
      root.querySelector('#btn-detail-edit')?.addEventListener('click', () => openExerciseFormModal(ex));
      root.querySelector('#btn-detail-del')?.addEventListener('click', () => {
        if (!confirm(`¿Eliminar "${ex.name}" del catálogo?`)) return;
        state.exercises = state.exercises.filter((item) => item.id !== ex.id);
        state.routines.forEach((rt) => {
          rt.items = rt.items.filter((it) => it.exerciseId !== ex.id);
        });
        saveState(state);
        closeModal();
        showToast('Ejercicio eliminado');
        renderExercisesView();
      });
    }
  );
}

function openNoteModal(ex) {
  openModal(
    `
    <div class="modal-header">
      <h2>Nota fija</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="card-meta">${escapeHtml(ex.name)}</div>
      <div class="field">
        <label for="quick-note-input">Ajustes de máquina, asiento, agarre o tips</label>
        <textarea id="quick-note-input" placeholder="Ej: Asiento en 4, agarre neutro, pausa abajo 1 seg">${escapeHtml(ex.note || '')}</textarea>
      </div>
      <button class="btn btn-primary btn-block" type="button" id="btn-save-quick-note">Guardar nota</button>
    </div>
    `,
    (root) => {
      root.querySelector('#btn-save-quick-note')?.addEventListener('click', () => {
        ex.note = root.querySelector('#quick-note-input').value.trim();
        saveState(state);
        closeModal();
        showToast('Nota actualizada', 'accent');
        render();
      });
    }
  );
}

function openExerciseFormModal(existing) {
  const isEdit = Boolean(existing);
  const muscleOpts = MUSCLES.filter((m) => m.id !== 'todos')
    .map((m) => `<option value="${m.id}" ${(existing?.muscle || 'pecho') === m.id ? 'selected' : ''}>${m.label}</option>`)
    .join('');
  const equipOpts = EQUIPMENTS.filter((e) => e.id !== 'todos')
    .map((e) => `<option value="${e.id}" ${(existing?.equipment || 'maquina') === e.id ? 'selected' : ''}>${e.label}</option>`)
    .join('');
  const modeOpts = Object.entries(WEIGHT_MODES)
    .map(([k, v]) => `<option value="${k}" ${(existing?.weightMode || 'total') === k ? 'selected' : ''}>${v}</option>`)
    .join('');

  openModal(
    `
    <div class="modal-header">
      <h2>${isEdit ? 'Editar ejercicio' : 'Nuevo ejercicio'}</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="field">
        <label for="ef-name">Nombre</label>
        <input id="ef-name" type="text" placeholder="Ej: Prensa horizontal Hammer" value="${escapeHtml(existing?.name || '')}">
      </div>
      <div class="field">
        <label for="ef-aliases">Otros nombres / alias (separados por coma)</label>
        <input id="ef-aliases" type="text" placeholder="Ej: press horizontal, maquina pecho" value="${escapeHtml((existing?.aliases || []).join(', '))}">
      </div>
      <div class="row">
        <div class="field" style="flex:1">
          <label for="ef-muscle">Músculo</label>
          <select id="ef-muscle">${muscleOpts}</select>
        </div>
        <div class="field" style="flex:1">
          <label for="ef-equip">Equipo</label>
          <select id="ef-equip">${equipOpts}</select>
        </div>
      </div>
      <div class="field">
        <label for="ef-mode">Cómo anotás el peso</label>
        <select id="ef-mode">${modeOpts}</select>
      </div>
      <div class="field">
        <label for="ef-note">Nota fija (opcional)</label>
        <textarea id="ef-note" placeholder="Ej: Asiento en 3, respaldo a 30°">${escapeHtml(existing?.note || '')}</textarea>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-secondary" style="flex:1" type="button" data-close-modal>Cancelar</button>
      <button class="btn btn-primary" style="flex:1.4" type="button" id="btn-ef-save">Guardar</button>
    </div>
    `,
    (root) => {
      root.querySelector('#btn-ef-save')?.addEventListener('click', () => {
        const name = root.querySelector('#ef-name').value.trim();
        if (!name) {
          showToast('Poné el nombre del ejercicio', 'danger');
          return;
        }
        const aliases = root
          .querySelector('#ef-aliases')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const muscle = root.querySelector('#ef-muscle').value;
        const equipment = root.querySelector('#ef-equip').value;
        const weightMode = root.querySelector('#ef-mode').value;
        const note = root.querySelector('#ef-note').value.trim();

        if (isEdit) {
          existing.name = name;
          existing.aliases = aliases;
          existing.muscle = muscle;
          existing.equipment = equipment;
          existing.weightMode = weightMode;
          existing.note = note;
        } else {
          state.exercises.push({
            id: generateId('ex'),
            name,
            aliases,
            muscle,
            equipment,
            weightMode,
            note,
            isCustom: true
          });
        }
        saveState(state);
        closeModal();
        showToast(isEdit ? 'Ejercicio actualizado' : 'Ejercicio creado', 'accent');
        render();
      });
    }
  );
}

function openExercisePickerModal(onPick) {
  let query = '';
  let muscle = 'todos';

  const renderRows = (root) => {
    const q = normalize(query);
    const items = state.exercises
      .filter((ex) => {
        if (muscle !== 'todos' && ex.muscle !== muscle) return false;
        if (!q) return true;
        return normalize([ex.name, ...(ex.aliases || []), MUSCLE_LABELS[ex.muscle]].join(' ')).includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    const container = root.querySelector('#picker-list');
    container.innerHTML = items.length
      ? items
          .map(
            (ex) => `
            <button class="list-item" type="button" data-pick-ex="${escapeHtml(ex.id)}">
              <div>
                <strong style="display:block;font-size:14px">${escapeHtml(ex.name)}</strong>
                <div class="card-meta">${escapeHtml(MUSCLE_LABELS[ex.muscle] || ex.muscle)} · ${escapeHtml(EQUIP_LABELS[ex.equipment] || ex.equipment)}</div>
              </div>
              <span style="color:var(--accent);font-weight:700">+</span>
            </button>
          `
          )
          .join('')
      : `<div class="empty-state">No se encontró. Crealo desde la pestaña Ejercicios.</div>`;

    container.querySelectorAll('[data-pick-ex]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ex = state.exercises.find((item) => item.id === btn.dataset.pickEx);
        if (ex) onPick(ex);
      });
    });
  };

  openModal(
    `
    <div class="modal-header">
      <h2>Elegir ejercicio</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <input id="picker-search" type="search" placeholder="Buscar por nombre o alias...">
      <div class="chips-scroll">
        ${MUSCLES.map((m) => `<button class="chip ${m.id === 'todos' ? 'active' : ''}" type="button" data-pm="${m.id}">${m.label}</button>`).join('')}
      </div>
      <div id="picker-list" class="stack" style="gap:8px"></div>
    </div>
    `,
    (root) => {
      renderRows(root);
      root.querySelector('#picker-search')?.addEventListener('input', (e) => {
        query = e.target.value;
        renderRows(root);
      });
      root.querySelectorAll('[data-pm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          muscle = btn.dataset.pm;
          root.querySelectorAll('[data-pm]').forEach((c) => c.classList.toggle('active', c.dataset.pm === muscle));
          renderRows(root);
        });
      });
    }
  );
}

/* ---------- VIEW 4: Progreso & SVG Chart ---------- */

function buildProgressSvg(history, metric) {
  if (!history.length) {
    return `<div class="empty-state" style="border:none;padding:24px 8px">Registrá al menos 1 sesión de este ejercicio para ver tu evolución.</div>`;
  }

  const width = 360;
  const height = 190;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const vals = history.map((h) => Number(h[metric]) || 0);
  let minVal = Math.min(...vals);
  let maxVal = Math.max(...vals);

  if (minVal === maxVal) {
    const pad = maxVal === 0 ? 10 : Math.max(2, maxVal * 0.12);
    minVal = Math.max(0, minVal - pad);
    maxVal = maxVal + pad;
  } else {
    const range = maxVal - minVal;
    minVal = Math.max(0, minVal - range * 0.15);
    maxVal = maxVal + range * 0.15;
  }

  const getX = (i) =>
    history.length === 1 ? padL + innerW / 2 : padL + (i / (history.length - 1)) * innerW;
  const getY = (v) => padT + innerH - ((v - minVal) / (maxVal - minVal)) * innerH;

  const coords = history.map((h, i) => ({
    x: getX(i),
    y: getY(vals[i]),
    val: vals[i],
    label: formatShortDate(h.date)
  }));

  const maxRaw = Math.max(...vals);
  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : '';

  const midVal = (minVal + maxVal) / 2;
  const gridVals = [minVal, midVal, maxVal];
  const gridSvg = gridVals
    .map((gv) => {
      const y = getY(gv).toFixed(1);
      return `
        <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#253046" stroke-dasharray="3 3" stroke-width="1"/>
        <text x="${padL - 7}" y="${Number(y) + 4}" text-anchor="end" fill="#64748b" font-size="10">${formatKg(Math.round(gv * 10) / 10)}</text>
      `;
    })
    .join('');

  const xLabelIndices = new Set([0, coords.length - 1]);
  if (coords.length >= 3) xLabelIndices.add(Math.floor((coords.length - 1) / 2));
  const xLabelsSvg = [...xLabelIndices]
    .sort((a, b) => a - b)
    .map(
      (idx) =>
        `<text x="${coords[idx].x.toFixed(1)}" y="${height - 10}" text-anchor="middle" fill="#64748b" font-size="10">${escapeHtml(coords[idx].label)}</text>`
    )
    .join('');

  const strokeColor = metric === 'best1RM' ? '#38bdf8' : metric === 'maxWeight' ? '#22c55e' : '#f59e0b';
  const fillStop = metric === 'best1RM' ? 'rgba(56,189,248,0.22)' : metric === 'maxWeight' ? 'rgba(34,197,94,0.22)' : 'rgba(245,158,11,0.22)';

  const dotsSvg = coords
    .map((p) => {
      const isMax = p.val === maxRaw;
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isMax ? 5 : 3.5}" fill="${strokeColor}" stroke="#0b0e14" stroke-width="1.5"/>`;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Gráfico de progreso">
      <defs>
        <linearGradient id="progGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${fillStop}"/>
          <stop offset="100%" stop-color="rgba(11,14,20,0)"/>
        </linearGradient>
      </defs>
      ${gridSvg}
      ${areaPath ? `<path d="${areaPath}" fill="url(#progGrad)"/>` : ''}
      ${coords.length > 1 ? `<path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
      ${dotsSvg}
      ${xLabelsSvg}
    </svg>
  `;
}

function renderProgressView() {
  const loggedIds = new Set();
  for (const wk of state.workouts) {
    for (const e of wk.entries || []) {
      if ((e.sets || []).some((s) => s.done)) loggedIds.add(e.exerciseId);
    }
  }

  const orderedExercises = [...state.exercises].sort((a, b) => {
    const aLogged = loggedIds.has(a.id) ? 0 : 1;
    const bLogged = loggedIds.has(b.id) ? 0 : 1;
    if (aLogged !== bLogged) return aLogged - bLogged;
    return a.name.localeCompare(b.name, 'es');
  });

  if (!progressExerciseId || !state.exercises.some((e) => e.id === progressExerciseId)) {
    progressExerciseId = orderedExercises[0]?.id || null;
  }

  const summary = progressExerciseId
    ? getExerciseSummary(state.workouts, progressExerciseId)
    : { sessions: 0, prWeight: 0, pr1RM: 0, prVolume: 0, history: [] };

  const selectOptions = orderedExercises
    .map(
      (ex) =>
        `<option value="${escapeHtml(ex.id)}" ${ex.id === progressExerciseId ? 'selected' : ''}>${loggedIds.has(ex.id) ? '● ' : ''}${escapeHtml(ex.name)}</option>`
    )
    .join('');

  const exHistoryDesc = [...summary.history].reverse();
  const exHistoryHtml = exHistoryDesc.length
    ? exHistoryDesc
        .map((h) => {
          const setsStr = h.sets.map((s) => `${formatKg(s.kg)}×${s.reps}`).join(' · ');
          return `
            <div class="card-muted">
              <div class="row-between">
                <strong>${escapeHtml(formatFullDate(h.date))}</strong>
                <span class="badge blue tabular">1RM ${formatKg(h.best1RM)} kg</span>
              </div>
              <div class="card-meta">${escapeHtml(h.routineName)} · Vol ${formatKg(Math.round(h.volume))} kg</div>
              <div class="tabular" style="margin-top:6px;font-size:13px">${escapeHtml(setsStr)}</div>
            </div>
          `;
        })
        .join('')
    : `<div class="empty-state">Todavía no hay registros de este ejercicio.</div>`;

  const allWorkoutsDesc = getSortedWorkoutsDesc(state.workouts);
  const allWorkoutsHtml = allWorkoutsDesc.length
    ? allWorkoutsDesc
        .slice(0, 15)
        .map(
          (wk) => `
          <button class="list-item" type="button" data-open-wk="${escapeHtml(wk.id)}">
            <div>
              <strong style="display:block;font-size:14px">${escapeHtml(wk.routineName || 'Entrenamiento libre')}</strong>
              <div class="card-meta">${escapeHtml(formatFullDate(wk.date))} · ${wk.entries.length} ejerc.</div>
            </div>
            <div class="tabular" style="font-size:13px;font-weight:700;color:var(--muted)">
              ${formatKg(Math.round(calcWorkoutVolume(wk)))} kg
            </div>
          </button>
        `
        )
        .join('')
    : `<div class="empty-state">Aún no completaste ningún entrenamiento.</div>`;

  elMain.innerHTML = `
    <div class="field">
      <label for="prog-ex-select">Ejercicio (● con registros)</label>
      <select id="prog-ex-select">${selectOptions}</select>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">PR de peso</div>
        <div class="stat-value">${summary.sessions ? `${formatKg(summary.prWeight)} kg` : '—'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Mejor 1RM est.</div>
        <div class="stat-value">${summary.sessions ? `${formatKg(summary.pr1RM)} kg` : '—'}</div>
        <div class="stat-sub">Fórmula Epley</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Mayor volumen</div>
        <div class="stat-value">${summary.sessions ? `${formatKg(Math.round(summary.prVolume))} kg` : '—'}</div>
        <div class="stat-sub">En una sesión</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Sesiones</div>
        <div class="stat-value">${summary.sessions}</div>
      </div>
    </div>

    <div class="card">
      <div class="segmented" style="margin-bottom:10px">
        <button type="button" data-metric="best1RM" class="${progressMetric === 'best1RM' ? 'active' : ''}">1RM est.</button>
        <button type="button" data-metric="maxWeight" class="${progressMetric === 'maxWeight' ? 'active' : ''}">Peso máx.</button>
        <button type="button" data-metric="volume" class="${progressMetric === 'volume' ? 'active' : ''}">Volumen</button>
      </div>
      <div class="chart-wrap">${buildProgressSvg(summary.history, progressMetric)}</div>
    </div>

    <p class="section-label">Historial del ejercicio</p>
    <div class="stack">${exHistoryHtml}</div>

    <div class="divider"></div>
    <p class="section-label">Últimas sesiones</p>
    <div class="stack">${allWorkoutsHtml}</div>
  `;

  elMain.querySelector('#prog-ex-select')?.addEventListener('change', (e) => {
    progressExerciseId = e.target.value;
    renderProgressView();
  });

  elMain.querySelectorAll('[data-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      progressMetric = btn.dataset.metric;
      renderProgressView();
    });
  });

  elMain.querySelectorAll('[data-open-wk]').forEach((btn) => {
    btn.addEventListener('click', () => openWorkoutDetailModal(btn.dataset.openWk));
  });
}

function openWorkoutDetailModal(workoutId) {
  const wk = state.workouts.find((w) => w.id === workoutId);
  if (!wk) return;
  const exMap = getExerciseMap();

  const entriesHtml = wk.entries
    .map((e) => {
      const name = exMap.get(e.exerciseId)?.name || e.exerciseName || 'Ejercicio';
      const setsStr = (e.sets || [])
        .map((s) => `${formatKg(s.kg)} kg × ${s.reps}`)
        .join('  ·  ');
      return `
        <div class="card-muted">
          <strong style="font-size:14px">${escapeHtml(name)}</strong>
          <div class="tabular card-meta" style="margin-top:4px;color:var(--text)">${escapeHtml(setsStr)}</div>
        </div>
      `;
    })
    .join('');

  openModal(
    `
    <div class="modal-header">
      <h2>${escapeHtml(wk.routineName || 'Entrenamiento libre')}</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="card-meta">${escapeHtml(formatFullDate(wk.date))} · Duración ${formatDuration(wk.durationSec || 0)} · Vol ${formatKg(Math.round(calcWorkoutVolume(wk)))} kg</div>
      <div class="stack">${entriesHtml}</div>
      <button class="btn btn-danger btn-block" type="button" id="btn-del-wk">Eliminar esta sesión</button>
    </div>
    `,
    (root) => {
      root.querySelector('#btn-del-wk')?.addEventListener('click', () => {
        if (!confirm('¿Eliminar esta sesión del historial?')) return;
        state.workouts = state.workouts.filter((item) => item.id !== wk.id);
        saveState(state);
        closeModal();
        showToast('Sesión eliminada');
        render();
      });
    }
  );
}

/* ---------- Settings & JSON Backup ---------- */

function openSettingsModal() {
  openModal(
    `
    <div class="modal-header">
      <h2>Ajustes y backup</h2>
      <button class="icon-btn" type="button" data-close-modal>×</button>
    </div>
    <div class="modal-body">
      <div class="card-muted">
        <div class="stat-label">Estado local</div>
        <div class="card-meta" style="margin-top:6px;color:var(--text)">
          Esquema v${SCHEMA_VERSION} · ${state.exercises.length} ejercicios · ${state.routines.length} rutinas · ${state.workouts.length} sesiones
        </div>
        <div class="card-meta">Espacio usado: ${getStorageSizeKB()} KB en este dispositivo</div>
      </div>

      <button class="btn btn-primary btn-block" type="button" id="btn-export-json">Exportar backup (.json)</button>
      <label class="btn btn-secondary btn-block" style="cursor:pointer">
        Importar backup (.json)
        <input id="input-import-json" type="file" accept="application/json,.json" hidden>
      </label>

      <div class="divider"></div>
      <button class="btn btn-secondary btn-block" type="button" id="btn-restore-starters">Restaurar rutinas ejemplo</button>
      <button class="btn btn-danger btn-block" type="button" id="btn-reset-all">Borrar todos los datos</button>

      <div class="card-meta" style="text-align:center;padding-top:4px">
        En iPhone: abrí en Safari → Compartir → <strong>Agregar a inicio</strong> para usarla offline y evitar limpieza de caché.
      </div>
    </div>
    `,
    (root) => {
      root.querySelector('#btn-export-json')?.addEventListener('click', () => {
        exportBackupJson(state);
        showToast('Backup descargado', 'accent');
      });

      root.querySelector('#input-import-json')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = parseAndValidateBackup(text);
          const ok = confirm(
            `El backup tiene ${parsed.exercises.length} ejercicios, ${parsed.routines.length} rutinas y ${parsed.workouts.length} sesiones.\n\n¿Reemplazar los datos actuales?`
          );
          if (!ok) return;
          state.exercises = parsed.exercises;
          state.routines = parsed.routines;
          state.workouts = parsed.workouts;
          state.seededRoutines = true;
          saveState(state);
          closeModal();
          showToast('Backup importado correctamente', 'accent');
          render();
        } catch (err) {
          showToast(err.message || 'No se pudo leer el archivo', 'danger');
        }
      });

      root.querySelector('#btn-restore-starters')?.addEventListener('click', () => {
        const starters = createStarterRoutines();
        const existingIds = new Set(state.routines.map((r) => r.id));
        let added = 0;
        for (const st of starters) {
          if (!existingIds.has(st.id)) {
            state.routines.push(st);
            added++;
          }
        }
        state.seededRoutines = true;
        saveState(state);
        closeModal();
        showToast(added > 0 ? `Se agregaron ${added} rutinas ejemplo` : 'Ya tenías las rutinas ejemplo', 'accent');
        render();
      });

      root.querySelector('#btn-reset-all')?.addEventListener('click', async () => {
        if (!confirm('Esto borrará TODAS tus sesiones, rutinas y ejercicios propios. ¿Exportaste backup?')) return;
        state.exercises = [];
        state.routines = [];
        state.workouts = [];
        state.seededRoutines = false;
        activeWorkout = null;
        clearActiveWorkout();
        stopRestTimer(true);
        await loadSeedCatalog();
        saveState(state);
        closeModal();
        showToast('Datos reiniciados');
        render();
      });
    }
  );
}

/* ---------- Boot ---------- */

async function loadSeedCatalog() {
  try {
    const res = await fetch('./data/exercises.json');
    if (!res.ok) return;
    const seed = await res.json();
    const changed = mergeSeedExercises(state, seed);
    if (!state.seededRoutines && state.routines.length === 0) {
      state.routines = createStarterRoutines();
      state.seededRoutines = true;
      saveState(state);
      return;
    }
    if (changed) saveState(state);
  } catch {
    // Offline sin caché previa: sigue con lo que haya en localStorage
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function bindGlobalEvents() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('btn-open-settings')?.addEventListener('click', openSettingsModal);
  document.getElementById('btn-timer-minus')?.addEventListener('click', () => adjustRestTimer(-15));
  document.getElementById('btn-timer-plus')?.addEventListener('click', () => adjustRestTimer(30));
  document.getElementById('btn-timer-skip')?.addEventListener('click', () => stopRestTimer(false));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateRestTimerUI();
      if (activeWorkout) {
        const el = document.getElementById('workout-elapsed');
        if (el) el.textContent = formatDuration((Date.now() - activeWorkout.startedAt) / 1000);
      }
    }
  });
}

async function init() {
  bindGlobalEvents();
  restoreRestTimerIfAny();
  render();
  await loadSeedCatalog();
  render();
  registerServiceWorker();
}

init();
