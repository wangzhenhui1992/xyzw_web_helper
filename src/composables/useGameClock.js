import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { loadPeriodicTaskConfig } from "@/utils/periodicTaskConfig";

// Refresh on tab wake-up too. Commands always read their own execution time.
export function useGameClock() {
  const time = ref(Date.now());
  const refresh = () => {
    time.value = Date.now();
  };
  let timer;
  onMounted(() => {
    timer = setInterval(refresh, 1000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
  });
  onBeforeUnmount(() => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pageshow", refresh);
  });
  return time;
}

// Display using the bundled schedule until a fresh calendar is available.
export function useEvoCalendar(time) {
  const schedule = shallowRef();
  watch(
    () => Math.floor(time.value / 3600000),
    async (_, __, onCleanup) => {
      let current = true;
      onCleanup(() => {
        current = false;
      });
      try {
        const { EvoTowerScheduleConf } = await loadPeriodicTaskConfig();
        if (current && EvoTowerScheduleConf)
          schedule.value = { EvoTowerScheduleConf };
      } catch {
        // Execution separately requires current official configuration.
      }
    },
    { immediate: true },
  );
  return schedule;
}
