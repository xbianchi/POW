export function parseWeight(val) {
  if (val === null || val === undefined) return NaN;
  const normalized = String(val).trim().replace(',', '.');
  if (normalized === '') return NaN;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? num : NaN;
}

export function estimate1RM(kg, reps) {
  const w = Number(kg);
  const r = Number(reps);
  if (!Number.isFinite(w) || !Number.isFinite(r) || w <= 0 || r <= 0) return 0;
  if (r === 1) return w;
  return w * (1 + r / 30);
}

export function getSortedWorkoutsDesc(workouts) {
  return [...workouts].sort((a, b) => new Date(b.date) - new Date(a.date));
}

export function getLastEntryForExercise(workouts, exerciseId) {
  const sorted = getSortedWorkoutsDesc(workouts);
  for (const wk of sorted) {
    const entry = (wk.entries || []).find(
      (e) => e.exerciseId === exerciseId && Array.isArray(e.sets) && e.sets.some((s) => s.done)
    );
    if (entry) {
      return {
        date: wk.date,
        routineName: wk.routineName || 'Entrenamiento libre',
        sets: entry.sets.filter((s) => s.done)
      };
    }
  }
  return null;
}

export function getExerciseHistory(workouts, exerciseId) {
  const sortedAsc = [...workouts].sort((a, b) => new Date(a.date) - new Date(b.date));
  const points = [];

  for (const wk of sortedAsc) {
    const entry = (wk.entries || []).find((e) => e.exerciseId === exerciseId);
    if (!entry || !Array.isArray(entry.sets)) continue;
    const doneSets = entry.sets.filter((s) => s.done);
    if (doneSets.length === 0) continue;

    let maxWeight = 0;
    let best1RM = 0;
    let volume = 0;

    for (const s of doneSets) {
      const kg = Number(s.kg) || 0;
      const reps = Number(s.reps) || 0;
      if (kg > maxWeight) maxWeight = kg;
      const e1rm = estimate1RM(kg, reps);
      if (e1rm > best1RM) best1RM = e1rm;
      volume += kg * reps;
    }

    points.push({
      workoutId: wk.id,
      date: wk.date,
      routineName: wk.routineName || 'Entrenamiento libre',
      sets: doneSets,
      maxWeight,
      best1RM,
      volume
    });
  }

  return points;
}

export function getExerciseSummary(workouts, exerciseId) {
  const history = getExerciseHistory(workouts, exerciseId);
  if (history.length === 0) {
    return { sessions: 0, prWeight: 0, pr1RM: 0, prVolume: 0, history };
  }
  let prWeight = 0;
  let pr1RM = 0;
  let prVolume = 0;
  for (const h of history) {
    if (h.maxWeight > prWeight) prWeight = h.maxWeight;
    if (h.best1RM > pr1RM) pr1RM = h.best1RM;
    if (h.volume > prVolume) prVolume = h.volume;
  }
  return {
    sessions: history.length,
    prWeight,
    pr1RM,
    prVolume,
    history
  };
}

export function calcWorkoutVolume(workout) {
  let total = 0;
  for (const entry of workout.entries || []) {
    for (const set of entry.sets || []) {
      if (set.done) {
        total += (Number(set.kg) || 0) * (Number(set.reps) || 0);
      }
    }
  }
  return total;
}

export function detectNewPRs(previousWorkouts, newWorkout, exerciseMap) {
  const prs = [];
  for (const entry of newWorkout.entries || []) {
    const doneSets = (entry.sets || []).filter((s) => s.done);
    if (doneSets.length === 0) continue;

    const prevSummary = getExerciseSummary(previousWorkouts, entry.exerciseId);
    if (prevSummary.sessions === 0) continue;

    let sessionMaxW = 0;
    let sessionMax1RM = 0;
    for (const s of doneSets) {
      const kg = Number(s.kg) || 0;
      const reps = Number(s.reps) || 0;
      if (kg > sessionMaxW) sessionMaxW = kg;
      const e1rm = estimate1RM(kg, reps);
      if (e1rm > sessionMax1RM) sessionMax1RM = e1rm;
    }

    const name = exerciseMap.get(entry.exerciseId)?.name || entry.exerciseName || 'Ejercicio';
    if (sessionMaxW > prevSummary.prWeight && sessionMaxW > 0) {
      prs.push({ name, type: 'Peso', value: `${formatKg(sessionMaxW)} kg` });
    } else if (sessionMax1RM > prevSummary.pr1RM + 0.4 && sessionMax1RM > 0) {
      prs.push({ name, type: '1RM est.', value: `${formatKg(sessionMax1RM)} kg` });
    }
  }
  return prs;
}

export function formatKg(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(1).replace(/\.0$/, '');
}

export function formatShortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
}

export function formatFullDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

export function formatDuration(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
