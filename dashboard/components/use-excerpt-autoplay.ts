"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

export const frameLink = /^#frame-(\d+)$/;

export function clearFrameLink() {
  if (frameLink.test(window.location.hash)) {
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", pathname + search);
  }
}

export function useExcerptAutoplay(
  video: RefObject<HTMLVideoElement | null>,
  ready: boolean,
  _linkedTime: () => number | null,
  report: (message: string) => void,
) {
  const manual = useRef(false);
  const ignorePause = useRef(false);

  const takeControl = useCallback(() => {
    manual.current = true;
  }, []);

  const pauseForInspection = useCallback((player: HTMLVideoElement | null) => {
    takeControl();
    if (player && !player.paused) {
      ignorePause.current = true;
      player.pause();
    }
  }, [takeControl]);

  useEffect(() => {
    const element = video.current;
    if (!ready || !element) return;
    const player = element;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let requested = false;
    let disposed = false;

    clearFrameLink();

    function eligible() {
      return !manual.current && !document.hidden;
    }

    function start() {
      if (requested || !eligible() || !player.paused ||
        player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
      requested = true;
      player.currentTime = 0;
      void player.play().catch(() => {
        requested = false;
        if (disposed || !eligible()) return;
        takeControl();
        report("Automatic playback could not start. Use the Play button.");
      });
    }

    function onPlay() {
      if (frameLink.test(window.location.hash)) clearFrameLink();
      if (requested) {
        requested = false;
      } else {
        takeControl();
      }
    }

    function onPause() {
      requested = false;
      if (ignorePause.current) {
        ignorePause.current = false;
        return;
      }
      if (player.ended) return;
      takeControl();
    }

    function onAvailabilityChange() {
      player.toggleAttribute("loop", !motion.matches);
      if (eligible()) {
        start();
      } else if (!manual.current && !player.paused) {
        ignorePause.current = true;
        player.pause();
      }
    }

    player.addEventListener("canplay", start);
    player.addEventListener("play", onPlay);
    player.addEventListener("pause", onPause);
    document.addEventListener("visibilitychange", onAvailabilityChange);
    motion.addEventListener("change", onAvailabilityChange);
    onAvailabilityChange();

    return () => {
      disposed = true;
      player.removeEventListener("canplay", start);
      player.removeEventListener("play", onPlay);
      player.removeEventListener("pause", onPause);
      document.removeEventListener("visibilitychange", onAvailabilityChange);
      motion.removeEventListener("change", onAvailabilityChange);
      player.pause();
    };
  }, [ready, report, takeControl, video]);

  return { takeControl, pauseForInspection };
}
