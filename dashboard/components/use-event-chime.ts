"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

const preferenceKey = "redwatch:event-sound";
const preferenceChanged = "redwatch:event-sound-change";
let context: AudioContext | undefined;
let sessionPreference: boolean | undefined;

function readPreference() {
  if (sessionPreference !== undefined) return sessionPreference;
  try { return window.localStorage.getItem(preferenceKey) === "on"; }
  catch { return false; }
}

function subscribe(listener: () => void) {
  window.addEventListener(preferenceChanged, listener);
  return () => window.removeEventListener(preferenceChanged, listener);
}

async function unlock() {
  if (!window.AudioContext) return false;
  try {
    if (!context || context.state === "closed") {
      context = new AudioContext();
      context.addEventListener("statechange", notify);
    }
    if (context.state !== "running") await context.resume();
    return context.state === "running";
  } catch {
    return false;
  }
}

function notify() {
  window.dispatchEvent(new Event(preferenceChanged));
}

function chime(audio: AudioContext) {
  const start = audio.currentTime;
  playNote(audio, start, 660, 0.095);
  playNote(audio, start + 0.075, 880, 0.075);
}

function playNote(audio: AudioContext, start: number, frequency: number, peak: number) {
  const end = start + 0.21;
  const envelope = audio.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(peak, start + 0.018);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end);
  envelope.connect(audio.destination);

  const tone = audio.createOscillator();
  tone.frequency.value = frequency;
  tone.connect(envelope);
  tone.onended = () => { tone.disconnect(); envelope.disconnect(); };
  tone.start(start);
  tone.stop(end);
}

export function useEventChime(report: (message: string) => void) {
  const soundOn = useSyncExternalStore(subscribe, readPreference, () => false);
  const audioReady = useSyncExternalStore(subscribe, () => context?.state === "running", () => false);
  const lastPlayed = useRef(new Map<string, number>());

  useEffect(() => {
    if (!soundOn) return;
    function allowAudio(event: Event) {
      if (event.target instanceof Element && event.target.closest(".transport-sound")) return;
      if (event.isTrusted && navigator.userActivation?.isActive !== false && context?.state !== "running") void unlock();
    }
    document.addEventListener("click", allowAudio, true);
    document.addEventListener("pointerup", allowAudio, true);
    document.addEventListener("keydown", allowAudio, true);
    return () => {
      document.removeEventListener("click", allowAudio, true);
      document.removeEventListener("pointerup", allowAudio, true);
      document.removeEventListener("keydown", allowAudio, true);
    };
  }, [soundOn]);

  async function toggleSound() {
    const next = !readPreference() || context?.state !== "running";
    sessionPreference = next;
    try { window.localStorage.setItem(preferenceKey, next ? "on" : "off"); }
    catch { /* The setting still applies for this session. */ }
    notify();
    if (!next) {
      const active = context;
      context = undefined;
      if (active) {
        active.removeEventListener("statechange", notify);
        void active.close().catch(() => {});
      }
      notify();
    } else if (!await unlock() && readPreference()) {
      report("Event audio is unavailable or blocked by this browser.");
      return;
    }
    notify();
    if (readPreference() === next) report(next ? "Event sound on." : "Event sound off.");
  }

  function rearmChime() {
    lastPlayed.current.clear();
  }

  const playChime = useCallback((id: string) => {
    if (!readPreference() || context?.state !== "running") return;
    const now = performance.now();
    if (now - (lastPlayed.current.get(id) ?? -Infinity) < 300) return;
    chime(context);
    lastPlayed.current.set(id, now);
  }, []);

  return { soundOn, audioReady, toggleSound, playChime, rearmChime };
}
