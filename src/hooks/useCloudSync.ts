// src/hooks/useCloudSync.ts
import { useEffect, useRef, useCallback, useState } from "react";
import { Hub } from "aws-amplify/utils";
import { useSimulationStore } from "@/store/simulationStore";
import { useLearningProgressStore } from "@/store/learningProgressStore";
import { useLearningStore } from "@/store/learningStore";
import {
  fetchCloudProgress,
  saveCloudProgress,
  mergeLocalAndCloud,
  isAuthenticated,
} from "@/utils/cloudSync";
import { useSyncToastStore } from "@/store/syncToastStore";

export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "offline";

const MAX_RETRIES = 3;
const RETRY_DELAYS = [2000, 4000, 8000]; // exponential backoff

export function useCloudSync() {
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCount = useRef(0);
  // A stale read must not be applied after sign-out. Ignore our own merge
  // notifications so a pull cannot schedule an endless series of writes.
  const generation = useRef(0);
  const applying = useRef(false);
  const syncing = useRef(false);
  const pending = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Gather partialized state from all 3 stores
  const getLocalState = useCallback((forUpload = false) => {
    const simState = useSimulationStore.getState();
    const lpState = useLearningProgressStore.getState();
    const lState = useLearningStore.getState();

    return {
      simulationData: {
        // Live hardware is local to this browser. Only sync learner progress.
        systemType: simState.systemType,
        simulationSpeed: simState.simulationSpeed,
        scenarioProgress: !forUpload
          ? simState.scenarioProgress
          : Object.fromEntries(
              Object.entries(simState.scenarioProgress).map(
                ([id, progress]) => [
                  id,
                  {
                    ...progress,
                    steps: progress.steps.map((step) => ({
                      ...step,
                      commandsExecuted: step.commandsExecuted.slice(-5),
                    })),
                  },
                ],
              ),
            ),
        completedScenarios: simState.completedScenarios,
      },
      learningProgress: {
        toolsUsed: lpState.toolsUsed,
        familyQuizScores: lpState.familyQuizScores,
        masteryQuizScores: lpState.masteryQuizScores,
        unlockedTiers: lpState.unlockedTiers,
        tierProgress: lpState.tierProgress,
        explanationGateResults: lpState.explanationGateResults,
        reviewSchedule: lpState.reviewSchedule,
      },
      learningData: {
        commandProficiency: lState.commandProficiency,
        domainProgress: lState.domainProgress,
        sessionHistory: lState.sessionHistory,
        totalStudyTimeSeconds: lState.totalStudyTimeSeconds,
        totalSessions: lState.totalSessions,
        currentStreak: lState.currentStreak,
        longestStreak: lState.longestStreak,
        lastStudyDate: lState.lastStudyDate,
        examAttempts: lState.examAttempts,
        gauntletAttempts: lState.gauntletAttempts,
        achievements: lState.achievements,
      },
    };
  }, []);

  // Push current local state to cloud with retry logic
  const syncToCloud = useCallback(async () => {
    if (!isLoggedIn) return;
    if (!navigator.onLine) {
      setSyncStatus("offline");
      useSyncToastStore
        .getState()
        .show(
          "You're offline. Progress will sync when reconnected.",
          "offline",
        );
      return;
    }

    if (syncing.current) {
      pending.current = true;
      return;
    }
    const session = generation.current;
    syncing.current = true;
    setSyncStatus("syncing");
    try {
      // Retry the read as well as the write. Never treat a failed read as a new account.
      const cloud = await fetchCloudProgress();
      if (session !== generation.current) return;
      const local = getLocalState();
      if (cloud) {
        const merged = mergeLocalAndCloud(
          local.simulationData,
          local.learningProgress,
          local.learningData,
          cloud,
        );
        const sim = merged.simulationData as typeof local.simulationData;
        applying.current = true;
        try {
          useSimulationStore.setState({
            scenarioProgress: sim.scenarioProgress,
            completedScenarios: sim.completedScenarios,
          });
          useLearningProgressStore.setState(
            merged.learningProgress as Record<string, unknown>,
          );
          useLearningStore.setState(
            merged.learningData as Record<string, unknown>,
          );
        } finally {
          applying.current = false;
        }
      }
      const snapshot = getLocalState(true);
      await saveCloudProgress(
        snapshot.simulationData,
        snapshot.learningProgress,
        snapshot.learningData,
      );
      if (session !== generation.current) return;
      setSyncStatus("synced");
      retryCount.current = 0;
    } catch {
      if (session !== generation.current) return;
      if (retryCount.current < MAX_RETRIES) {
        const delay = RETRY_DELAYS[retryCount.current];
        retryCount.current++;
        setSyncStatus("syncing");
        useSyncToastStore
          .getState()
          .show(
            `Sync failed. Retrying in ${delay / 1000}s... (${retryCount.current}/${MAX_RETRIES})`,
            "retrying",
          );
        retryTimer.current = setTimeout(() => {
          syncToCloud();
        }, delay);
      } else {
        setSyncStatus("error");
        retryCount.current = 0;
        useSyncToastStore
          .getState()
          .show("Progress sync failed. Your data is saved locally.", "error");
      }
    } finally {
      if (session === generation.current) {
        syncing.current = false;
        if (pending.current) {
          pending.current = false;
          void syncToCloud();
        }
      }
    }
  }, [isLoggedIn, getLocalState]);

  // Manual retry exposed for the toast "Retry now" button
  const manualRetry = useCallback(() => {
    retryCount.current = 0;
    syncToCloud();
  }, [syncToCloud]);

  // Debounced sync — called on store changes
  const debouncedSync = useCallback(() => {
    if (!isLoggedIn || applying.current) return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(syncToCloud, 5000);
  }, [isLoggedIn, syncToCloud]);

  // Check auth on mount
  useEffect(() => {
    const session = generation.current;
    void isAuthenticated().then((loggedIn) => {
      if (session === generation.current) setIsLoggedIn(loggedIn);
    });
  }, []);

  // Listen for auth events
  useEffect(() => {
    const unsubscribe = Hub.listen("auth", ({ payload }) => {
      switch (payload.event) {
        case "signedIn":
          if (isLoggedIn) break;
          generation.current++;
          setIsLoggedIn(true);
          break;
        case "signedOut":
          generation.current++;
          setIsLoggedIn(false);
          setSyncStatus("idle");
          break;
      }
    });
    return unsubscribe;
  }, [isLoggedIn]);

  // Online/offline detection
  useEffect(() => {
    const handleOnline = () => {
      useSyncToastStore.getState().dismiss();
      if (isLoggedIn) {
        setSyncStatus("idle");
        syncToCloud();
      }
    };

    const handleOffline = () => {
      setSyncStatus("offline");
      if (isLoggedIn) {
        useSyncToastStore
          .getState()
          .show(
            "You're offline. Progress will sync when reconnected.",
            "offline",
          );
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [isLoggedIn, syncToCloud]);

  // Subscribe to store changes for debounced sync
  useEffect(() => {
    if (!isLoggedIn) return;

    const activeGeneration = generation.current;
    const unsub1 = useSimulationStore.subscribe((state, previous) => {
      if (
        state.systemType !== previous.systemType ||
        state.simulationSpeed !== previous.simulationSpeed ||
        state.scenarioProgress !== previous.scenarioProgress ||
        state.completedScenarios !== previous.completedScenarios
      )
        debouncedSync();
    });
    const unsub2 = useLearningProgressStore.subscribe(debouncedSync);
    const unsub3 = useLearningStore.subscribe(debouncedSync);

    // Initial pull on mount if logged in
    void syncToCloud();

    return () => {
      generation.current = activeGeneration + 1;
      syncing.current = false;
      pending.current = false;
      retryCount.current = 0;
      unsub1();
      unsub2();
      unsub3();
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [isLoggedIn, debouncedSync, syncToCloud]);

  return { syncStatus, isLoggedIn, manualRetry };
}
