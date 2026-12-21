export const SCHEMA_VERSION = 1;
export const STORAGE_KEY = 'ironlog_state_v1';
export const ACTIVE_KEY = 'ironlog_active_workout_v1';
export const TIMER_KEY = 'ironlog_rest_timer_v1';

export function generateId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createEmptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    seededRoutines: false,
    exercises: [],
    routines: [],
    workouts: []
  };
}

export function createStarterRoutines() {
  return [
    {
      id: 'rt_torso_a',
      name: 'Torso A',
      items: [
        { exerciseId: 'ex_press_banca_barra', targetSets: 3, targetReps: '6-8', restSec: 120 },
        { exerciseId: 'ex_jalon_pecho', targetSets: 3, targetReps: '8-12', restSec: 90 },
        { exerciseId: 'ex_press_inclinado_manc', targetSets: 3, targetReps: '8-12', restSec: 90 },
        { exerciseId: 'ex_remo_polea_baja', targetSets: 3, targetReps: '10-12', restSec: 90 },
        { exerciseId: 'ex_elevaciones_laterales_manc', targetSets: 3, targetReps: '12-15', restSec: 60 },
        { exerciseId: 'ex_curl_biceps_manc', targetSets: 3, targetReps: '10-12', restSec: 60 },
        { exerciseId: 'ex_triceps_polea_soga', targetSets: 3, targetReps: '10-12', restSec: 60 }
      ]
    },
    {
      id: 'rt_pierna_a',
      name: 'Pierna A',
      items: [
        { exerciseId: 'ex_sentadilla_barra', targetSets: 3, targetReps: '6-8', restSec: 150 },
        { exerciseId: 'ex_peso_muerto_rumano', targetSets: 3, targetReps: '8-10', restSec: 120 },
        { exerciseId: 'ex_prensa_45', targetSets: 3, targetReps: '10-12', restSec: 120 },
        { exerciseId: 'ex_camilla_isquios', targetSets: 3, targetReps: '10-12', restSec: 90 },
        { exerciseId: 'ex_gemelos_maquina', targetSets: 4, targetReps: '12-15', restSec: 60 },
        { exerciseId: 'ex_crunch_polea', targetSets: 3, targetReps: '12-15', restSec: 60 }
      ]
    },
    {
      id: 'rt_torso_b',
      name: 'Torso B',
      items: [
        { exerciseId: 'ex_press_pecho_maquina', targetSets: 3, targetReps: '8-12', restSec: 90 },
        { exerciseId: 'ex_remo_maquina', targetSets: 3, targetReps: '8-12', restSec: 90 },
        { exerciseId: 'ex_press_hombros_manc', targetSets: 3, targetReps: '8-12', restSec: 90 },
        { exerciseId: 'ex_peck_deck', targetSets: 3, targetReps: '12-15', restSec: 60 },
        { exerciseId: 'ex_jalon_agarre_neutro', targetSets: 3, targetReps: '10-12', restSec: 90 },
        { exerciseId: 'ex_curl_martillo', targetSets: 3, targetReps: '10-12', restSec: 60 },
        { exerciseId: 'ex_press_frances', targetSets: 3, targetReps: '10-12', restSec: 60 }
      ]
    },
    {
      id: 'rt_pierna_b',
      name: 'Pierna B',
      items: [
        { exerciseId: 'ex_hip_thrust', targetSets: 3, targetReps: '8-12', restSec: 120 },
        { exerciseId: 'ex_sentadilla_bulgara', targetSets: 3, targetReps: '8-10', restSec: 90 },
        { exerciseId: 'ex_sillon_cuadriceps', targetSets: 3, targetReps: '12-15', restSec: 75 },
        { exerciseId: 'ex_camilla_isquios', targetSets: 3, targetReps: '10-12', restSec: 90 },
        { exerciseId: 'ex_abductores_maquina', targetSets: 3, targetReps: '12-15', restSec: 60 },
        { exerciseId: 'ex_elevacion_piernas', targetSets: 3, targetReps: '12-15', restSec: 60 }
      ]
    }
  ];
}

function migrateState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    schemaVersion: SCHEMA_VERSION,
    seededRoutines: Boolean(raw.seededRoutines),
    exercises: Array.isArray(raw.exercises) ? raw.exercises : [],
    routines: Array.isArray(raw.routines) ? raw.routines : [],
    workouts: Array.isArray(raw.workouts) ? raw.workouts : []
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    return migrateState(JSON.parse(raw));
  } catch {
    return createEmptyState();
  }
}

export function saveState(state) {
  state.schemaVersion = SCHEMA_VERSION;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function mergeSeedExercises(state, seedList) {
  if (!Array.isArray(seedList)) return false;
  const existingIds = new Set(state.exercises.map((ex) => ex.id));
  let changed = false;
  for (const seed of seedList) {
    if (!existingIds.has(seed.id)) {
      state.exercises.push({
        id: seed.id,
        name: seed.name,
        aliases: Array.isArray(seed.aliases) ? [...seed.aliases] : [],
        muscle: seed.muscle || 'otro',
        equipment: seed.equipment || 'maquina',
        weightMode: seed.weightMode || 'total',
        note: seed.note || '',
        isCustom: false
      });
      existingIds.add(seed.id);
      changed = true;
    }
  }
  return changed;
}

export function loadActiveWorkout() {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveActiveWorkout(workout) {
  localStorage.setItem(ACTIVE_KEY, JSON.stringify(workout));
}

export function clearActiveWorkout() {
  localStorage.removeItem(ACTIVE_KEY);
}

export function loadTimerState() {
  try {
    const raw = localStorage.getItem(TIMER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.endAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveTimerState(endAt) {
  localStorage.setItem(TIMER_KEY, JSON.stringify({ endAt }));
}

export function clearTimerState() {
  localStorage.removeItem(TIMER_KEY);
}

export function exportBackupJson(state) {
  const payload = {
    app: 'IronLog',
    exportedAt: new Date().toISOString(),
    ...state,
    schemaVersion: SCHEMA_VERSION
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const datePart = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ironlog-backup-${datePart}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseAndValidateBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('El archivo no es un JSON válido.');
  }
  if (!data || typeof data !== 'object') {
    throw new Error('Estructura de backup inválida.');
  }
  if (!Array.isArray(data.exercises) || !Array.isArray(data.routines) || !Array.isArray(data.workouts)) {
    throw new Error('Faltan las listas de ejercicios, rutinas o entrenamientos.');
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    seededRoutines: true,
    exercises: data.exercises,
    routines: data.routines,
    workouts: data.workouts
  };
}

export function getStorageSizeKB() {
  let total = 0;
  for (const key of [STORAGE_KEY, ACTIVE_KEY, TIMER_KEY]) {
    const val = localStorage.getItem(key);
    if (val) total += val.length * 2;
  }
  return (total / 1024).toFixed(1);
}
