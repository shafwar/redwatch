"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Camera, ChevronDown, Maximize2, Minimize2, Pause, Play, StepBack, StepForward, Volume2, VolumeX, X } from "lucide-react";
import { recordScreenshot, useRecordedScreenshot } from "@/components/confirmation-screenshots";
import { Empty, Still } from "@/components/surface";
import { Button } from "@/components/ui/button";
import { useEventChime } from "@/components/use-event-chime";
import { clearFrameLink, frameLink, useExcerptAutoplay } from "@/components/use-excerpt-autoplay";
import { classTones, human, labels, methodNames, seconds } from "@/lib/presentation";
import type { Classification, Crossing, Evidence, Experiment } from "@/lib/schema";

const defaultPlaybackRate = 0.75;

const legend: [Classification, string, string][] = [
  ["UNKNOWN", "Gray", "Insufficient evidence to establish vehicle behavior."],
  ["COMPLIANT", "Green", "Sufficient observations support compliant behavior."],
  ["STOP_LINE_ENCROACHMENT", "Yellow", "Line A crossed on red. Provisional while evidence is being evaluated. Finalized when the evidence supports encroachment, such as a tracked release to green before entry."],
  ["SUSPECTED_RED_LIGHT_RUNNING", "Red", "Ordered crossings of Lines A and B satisfy temporal validation during the same confirmed red phase."],
];

function frameAt(time: number, fps: number, count: number) {
  return Math.min(count - 1, Math.max(0, Math.floor(time * fps + 1e-4)));
}

function setPlaybackTime(player: HTMLVideoElement, time: number, fps: number | null) {
  // Seek just inside an exact frame boundary so browser microsecond rounding stays on that frame.
  const boundary = fps && time > 0 && Math.abs(time - Math.round(time * fps) / fps) < 1e-6;
  player.currentTime = Math.max(0, Math.min(time + (boundary ? 2e-6 : 0), player.duration));
}

export function Explorer({ scene }: { scene: Experiment }) {
  const defaultEvent = scene.events.find((entry) => entry.status === "finalized") ?? scene.events[0];
  const [selectedId, setSelectedId] = useState(defaultEvent?.id);
  const [filter, setFilter] = useState(scene.events.some((e) => e.status === "finalized") ? "finalized" : "all");
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [nativeControls, setNativeControls] = useState(false);
  const [speed, setSpeed] = useState(defaultPlaybackRate);
  const [fullscreen, setFullscreen] = useState(false);
  const [seekMessage, setSeekMessage] = useState("");
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [captureCue, setCaptureCue] = useState<{ image: Evidence; seq: number } | null>(null);
  const [videoError, setVideoError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const playback = useRef<HTMLElement>(null);
  const initialized = useRef<HTMLVideoElement | null>(null);
  const pending = useRef<number | null>(null);
  const playbackTime = useRef<number | null>(null);
  const captureTimer = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const eventDrawer = useRef<HTMLDialogElement>(null);
  const enabled = Boolean(scene.video && !videoError);
  const duration = scene.frames && scene.fps ? scene.frames / scene.fps : 0;
  const currentFrame = scene.frames && scene.fps ? frameAt(current, scene.fps, scene.frames) + 1 : null;
  const visible = scene.events.filter((event) => filter === "all" || event.status === filter ||
    (filter === "unknown" && event.classification === "UNKNOWN"));
  const selected = visible.find((event) => event.id === selectedId) ?? visible[0];
  const crossings = scene.crossings.filter((event) => event.trackingId === selected?.trackingId);
  const images = scene.evidence.filter((item) => item.eventId === selected?.id || item.eventId === null)
    .toSorted((a, b) => a.frame - b.frame);
  const evidenceEvent = evidence ? scene.events.find((item) => item.id === evidence.eventId) : undefined;
  const playheadDecision = selected?.transitions.findLast((step) => step.time <= current + 1e-6);
  const playheadClass = playheadDecision?.to ?? "UNKNOWN";
  const playheadStatus = playheadDecision?.status === "finalized" ? "Finalized" : playheadDecision ? "Provisional" : null;
  const confirmedAtPlayhead = enabled && playheadStatus === "Finalized" && playheadClass === "SUSPECTED_RED_LIGHT_RUNNING";
  const confirmation = selected?.status === "finalized" ? selected.decisionTime : null;
  const decisions = useMemo(() => scene.events.flatMap((event) => {
    if (event.status !== "finalized" || event.classification !== "SUSPECTED_RED_LIGHT_RUNNING" ||
        event.decisionTime === null || event.decisionFrame === null) return [];
    const image = scene.evidence.find((item) => item.src && item.eventId === event.id && item.frame === event.decisionFrame);
    return [{ id: event.id, time: event.decisionTime, image, key: `${scene.id}:${event.id}:${event.decisionFrame}` }];
  }), [scene]);
  const selectedDecision = decisions.find((decision) => decision.id === selected?.id);
  const screenshotRecorded = useRecordedScreenshot(selectedDecision?.image ? selectedDecision.key : undefined);
  const screenshot = screenshotRecorded ? selectedDecision?.image : undefined;
  const position = (time: number) => `${Math.max(0, Math.min(1, time / duration)) * 100}%`;
  const activeSignal = scene.signals.find((span) => current >= span.start && current < span.end)
    ?? (current >= duration ? scene.signals.at(-1) : undefined);
  const lineAObserved = crossings.find(({ line }) => line === "A")?.observed;
  const lineBObserved = crossings.find(({ line }) => line === "B")?.observed;
  const effectiveClass = enabled ? playheadClass : selected?.classification;
  const verdict = selected ? (() => {
    const isRed = activeSignal?.stabilized === "RED";
    const tone = effectiveClass === "SUSPECTED_RED_LIGHT_RUNNING"
      ? "red"
      : isRed && effectiveClass === "STOP_LINE_ENCROACHMENT"
        ? "amber"
        : "green";
    const label = effectiveClass === "SUSPECTED_RED_LIGHT_RUNNING"
      ? "Violation · At fault"
      : isRed && effectiveClass === "STOP_LINE_ENCROACHMENT"
        ? "Encroachment · At fault"
        : "Safe · Not at fault";
    const position = lineBObserved != null && (!enabled || current + 1e-6 >= lineBObserved)
      ? "Past Line B (entered intersection)"
      : lineAObserved != null && (!enabled || current + 1e-6 >= lineAObserved)
        ? "Past Line A (stop-line zone)"
        : "Before Line A (behind stop line)";
    return { tone, label, position };
  })() : null;

  const linkedTime = useCallback(() => {
    const match = frameLink.exec(window.location.hash);
    const frame = match ? Number(match[1]) : 0;
    return scene.fps && scene.frames && frame >= 1 && frame <= scene.frames ? (frame - 1) / scene.fps : null;
  }, [scene.fps, scene.frames]);

  const { takeControl, pauseForInspection } = useExcerptAutoplay(video, mediaReady && enabled, linkedTime, setSeekMessage);

  const { soundOn, audioReady, toggleSound, playChime, rearmChime } = useEventChime(setSeekMessage);
  const soundActive = soundOn && audioReady;
  const soundTitle = soundActive ? "Turn event sound off" : soundOn ? "Enable event sound in this tab" : "Turn event sound on";

  const syncPlayback = useCallback((player: HTMLVideoElement, time: number) => {
    if (player.paused || player.seeking || time > player.currentTime + 0.12) return;
    const previous = playbackTime.current;
    // A presented frame may trail the clock fallback or a completed seek.
    if (previous !== null && time < previous && player.currentTime >= previous - 0.25) return;
    playbackTime.current = time;
    setCurrent(time);
    if (previous === null || time <= previous) return;
    for (const decision of decisions) {
      if (decision.time <= previous + 1e-6 || decision.time > time + 1e-6) continue;
      const signalAtDecision = scene.signals.find((span) => decision.time >= span.start && decision.time < span.end)
        ?? scene.signals.at(-1);
      if (signalAtDecision?.stabilized === "RED") playChime(decision.id);
      if (decision.image) {
        recordScreenshot(decision.key);
        setCaptureCue({ image: decision.image, seq: Date.now() });
        if (captureTimer.current) window.clearTimeout(captureTimer.current);
        captureTimer.current = window.setTimeout(() => setCaptureCue(null), 4500);
      }
    }
  }, [decisions, playChime, scene.signals]);

  useEffect(() => () => { if (captureTimer.current) window.clearTimeout(captureTimer.current); }, []);

  const initializePlayer = useCallback((player: HTMLVideoElement) => {
    if (initialized.current === player) return;
    initialized.current = player;
    player.defaultPlaybackRate = defaultPlaybackRate;
    player.playbackRate = defaultPlaybackRate;
    setMediaReady(true);
    setPlaying(!player.paused);
    const target = pending.current ?? 0;
    pending.current = null;
    clearFrameLink();
    setPlaybackTime(player, target, scene.fps);
    playbackTime.current = target;
    setCurrent(target);
  }, [scene.fps]);

  const attachPlayer = useCallback((player: HTMLVideoElement | null) => {
    video.current = player;
    if (player?.error) setVideoError(true);
    else if (player && player.readyState >= HTMLMediaElement.HAVE_METADATA) initializePlayer(player);
  }, [initializePlayer]);

  useEffect(() => {
    const player = video.current;
    if (!playing || videoError || !player?.requestVideoFrameCallback) return;
    let request = player.requestVideoFrameCallback(sync);
    function sync(_: number, frame: VideoFrameCallbackMetadata) {
      syncPlayback(player!, frame.mediaTime);
      request = player!.requestVideoFrameCallback(sync);
    }
    return () => player.cancelVideoFrameCallback(request);
  }, [playing, syncPlayback, videoError]);

  useEffect(() => {
    function syncFullscreen() {
      setFullscreen(Boolean(playback.current && document.fullscreenElement === playback.current));
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    function inspectLinkedFrame() {
      const time = linkedTime();
      const player = video.current;
      if (time === null || !player) return;
      pauseForInspection(player);
      if (player.readyState >= HTMLMediaElement.HAVE_METADATA) setPlaybackTime(player, time, scene.fps);
      else pending.current = time;
    }
    window.addEventListener("hashchange", inspectLinkedFrame);
    return () => window.removeEventListener("hashchange", inspectLinkedFrame);
  }, [linkedTime, pauseForInspection, scene.fps]);

  async function toggleFullscreen() {
    const target = playback.current;
    const player = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!target || !player) return;
    try {
      if (document.fullscreenElement === target) await document.exitFullscreen();
      else if (document.fullscreenEnabled && target.requestFullscreen) await target.requestFullscreen();
      else if (player.webkitEnterFullscreen) player.webkitEnterFullscreen();
      else setSeekMessage("Fullscreen is unavailable in this browser. Try the native controls.");
    } catch {
      setSeekMessage("Could not enter or leave fullscreen. Try the native controls.");
    }
  }

  function seek(time: number) {
    if (!enabled || !video.current) return;
    playbackTime.current = null;
    takeControl();
    const linked = linkedTime();
    if (linked !== null && Math.abs(time - linked) > 1e-5) clearFrameLink();
    const player = video.current;
    if (player.readyState) setPlaybackTime(player, time, scene.fps);
    else pending.current = time;
    setSeekMessage(`Playback position requested at ${seconds(time)} excerpt time.`);
  }

  function togglePlayback() {
    const player = video.current;
    if (!enabled || !player) return;
    takeControl();
    if (!player.paused) player.pause();
    else {
      playbackTime.current = player.currentTime;
      void player.play().catch(() => setSeekMessage("Playback could not start. Try the native controls."));
    }
  }

  function replayExcerpt(event: MouseEvent<HTMLButtonElement>) {
    const player = video.current;
    if (!player || !enabled) return;
    const options = event.currentTarget.closest("details");
    if (options) {
      options.open = false;
      options.querySelector("summary")?.focus();
    }
    rearmChime();
    seek(0);
    void player.play().catch(() => setSeekMessage("Playback could not start. Try the native controls."));
  }

  function seekFrame(index: number) {
    if (!scene.fps || !scene.frames || !video.current) return;
    pauseForInspection(video.current);
    seek(Math.min(scene.frames - 1, Math.max(0, index)) / scene.fps);
  }

  function stepFrame(direction: number) {
    if (!scene.fps || !scene.frames || !video.current) return;
    seekFrame(frameAt(video.current.currentTime, scene.fps, scene.frames) + direction);
  }

  function jumpToCrossing(crossing: Crossing) {
    const event = scene.events.find((item) => item.trackingId === crossing.trackingId);
    if (event && event.id !== selected?.id) { setFilter("all"); setSelectedId(event.id); }
    seek(crossing.interpolated);
  }

  function handleShortcuts(event: KeyboardEvent<HTMLDivElement>) {
    if (!enabled || !mediaReady || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !(event.target instanceof HTMLElement) || event.target.closest("input, select, textarea, [contenteditable='true']")) return;
    const key = event.key.toLowerCase();
    if (key === "k") {
      event.preventDefault();
      if (!event.repeat) togglePlayback();
    } else if (key === "," || key === ".") {
      event.preventDefault();
      stepFrame(key === "," ? -1 : 1);
    } else if (key === "a" || key === "b") {
      const crossing = crossings.find((item) => item.line.toLowerCase() === key);
      if (crossing) { event.preventDefault(); jumpToCrossing(crossing); }
    }
  }

  function showEvidence(item: Evidence) {
    if (!item.src) return;
    pauseForInspection(video.current);
    seek(item.time);
    setEvidence(item);
    dialog.current?.showModal();
  }

  function inspectEventTime(time: number) {
    pauseForInspection(video.current);
    seek(time);
    eventDrawer.current?.close();
  }

  function originalFrame(frame: number) {
    return scene.originalFrames ? scene.originalFrames[0] + frame - 1 : null;
  }

  function sourceTime(frame: number) {
    const sourceFrame = originalFrame(frame);
    return sourceFrame !== null && scene.fps ? (sourceFrame - 1) / scene.fps : null;
  }

  function crossingDetails(crossing: Crossing) {
    return <div className="crossing-details" key={crossing.line}>
      <h3 className={`line-${crossing.line.toLowerCase()}`}>Line {crossing.line} · {crossing.line === "A" ? "Stop line" : "Entry boundary"}</h3>
      <dl className="data-pairs">
        <div><dt>Interpolated · excerpt</dt><dd>{seconds(crossing.interpolated)}</dd></div>
        <div><dt>Observed · excerpt</dt><dd>{seconds(crossing.observed)} <span>f{crossing.frame}</span></dd></div>
        <div><dt>Confirmed · excerpt</dt><dd>{seconds(crossing.confirmed)} <span>f{crossing.confirmationFrame}</span></dd></div>
        <div><dt>Observed · original</dt><dd>{seconds(sourceTime(crossing.frame))}{originalFrame(crossing.frame) && <span> f{originalFrame(crossing.frame)}</span>}</dd></div>
        <div><dt>Raw / stabilized</dt><dd className={crossing.stabilized.toLowerCase()}>{crossing.raw} / {crossing.stabilized}</dd></div>
        {selected?.phases[crossing.line] && <div><dt>Confirmed phase</dt><dd>{selected.phases[crossing.line]}</dd></div>}
        <div><dt>Direction</dt><dd>{human(crossing.direction)}</dd></div>
      </dl>
    </div>;
  }

  return <>
    <div className="cinema-workspace" onKeyDown={handleShortcuts}>
      <section className="playback" ref={playback} aria-labelledby="playback-title">
        <h2 id="playback-title" className="sr-only">Annotated footage</h2>
        <div className="analysis-frame">
          {scene.video && !videoError ? <video ref={attachPlayer} controls={nativeControls || !mediaReady} preload="auto" muted playsInline src={scene.video} poster={scene.playbackPoster ?? undefined}
            tabIndex={0}
            aria-label={`Annotated video of ${scene.name}`}
            onError={() => { setVideoError(true); setPlaying(false); pending.current = null; }}
            onPlay={(event) => {
              if (!event.currentTarget.seeking) playbackTime.current ??= event.currentTarget.currentTime;
              setPlaying(true);
            }}
            onPause={() => { playbackTime.current = null; setPlaying(false); }}
            onEnded={(event) => { setPlaying(false); setCurrent(event.currentTarget.currentTime); }}
            onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)}
            onTimeUpdate={(event) => {
              const player = event.currentTarget;
              if (player.paused) setCurrent(player.currentTime);
              else if (!player.requestVideoFrameCallback || playbackTime.current === null || player.currentTime - playbackTime.current > 0.12) {
                // Keep confirmation cues working when the frame callback stalls.
                syncPlayback(player, player.currentTime);
              }
            }}
            onSeeking={(event) => {
              playbackTime.current = null;
              const linked = linkedTime();
              if (linked !== null && Math.abs(event.currentTarget.currentTime - linked) > 1e-5) clearFrameLink();
            }}
            onSeeked={(event) => {
              playbackTime.current = event.currentTarget.currentTime;
              setCurrent(event.currentTarget.currentTime);
            }}
            onLoadedMetadata={(event) => initializePlayer(event.currentTarget)}>
            Playback is unavailable in this browser.
          </video> : <Empty>{videoError ? "This browser could not load the prepared video." : "Local video asset unavailable. The saved records remain available below."}</Empty>}
          {verdict && (enabled ? playheadStatus === "Finalized" : selected?.status === "finalized") && (
            <div className={`frame-status-hud tone-${effectiveClass === "SUSPECTED_RED_LIGHT_RUNNING" ? "red" : "green"}`} aria-hidden="true">
              <i />
              <strong>{effectiveClass === "SUSPECTED_RED_LIGHT_RUNNING" ? "VIOLATION" : "SAFE"}</strong>
            </div>
          )}
          {captureCue && <>
            <div key={`flash-${captureCue.seq}`} className="capture-flash" aria-hidden="true" />
            <button key={`toast-${captureCue.seq}`} type="button" className="capture-toast"
              onClick={() => showEvidence(captureCue.image)}>
              {captureCue.image.src && <img src={captureCue.image.src} alt={`Captured violation frame ${captureCue.image.frame}`} />}
              <span className="capture-toast-meta">
                <strong><Camera size={13} aria-hidden="true" /> Captured · Violation</strong>
                <span>Frame {captureCue.image.frame} · Click to inspect</span>
              </span>
            </button>
          </>}
        </div>
        <div className="transport" aria-label="Playback controls" role="group">
          <div className="transport-buttons">
            <button type="button" className="transport-icon" aria-label="Previous frame" title="Previous frame (,)" disabled={!mediaReady || !enabled || !currentFrame || currentFrame <= 1} onClick={() => stepFrame(-1)}><StepBack size={16} /></button>
            <button type="button" className="transport-icon transport-play" aria-label={playing ? "Pause" : "Play"} title="Play or pause (K)" disabled={!mediaReady || !enabled} onClick={togglePlayback}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
            <button type="button" className="transport-icon" aria-label="Next frame" title="Next frame (.)" disabled={!mediaReady || !enabled || !currentFrame || currentFrame === scene.frames} onClick={() => stepFrame(1)}><StepForward size={16} /></button>
          </div>
          <div className="transport-position">
            <div className="transport-clock"><strong>{seconds(current)}</strong><span>{duration ? ` / ${seconds(duration, 2)}` : " / Unavailable"}</span></div>
            <span className="frame-clock" title={currentFrame ? `Source frame ${originalFrame(currentFrame) ?? "unavailable"}` : undefined}>{currentFrame ? `Frame ${currentFrame}` : "Frame unavailable"}</span>
          </div>
          <label className="select-wrap transport-rate"><span className="sr-only">Playback speed</span><select value={speed} disabled={!mediaReady || !enabled}
            onChange={(event) => { if (video.current) { takeControl(); const rate = Number(event.target.value); video.current.playbackRate = rate; setSpeed(rate); } }}>
            {[...new Set([0.25, 0.5, defaultPlaybackRate, 1, 1.5, 2, speed])].sort((a, b) => a - b).map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
          </select><ChevronDown size={13} /></label>
          <details className="transport-options shortcut-guide">
            <summary>Options</summary>
            <div>
              <button type="button" className="native-toggle" disabled={!mediaReady || !enabled} onClick={replayExcerpt}>Replay excerpt</button>
              <button type="button" className="native-toggle" aria-pressed={nativeControls} disabled={!enabled} onClick={() => setNativeControls((show) => !show)}>Native controls</button>
              <dl>
                <div><dt><kbd>K</kbd></dt><dd>Play / pause</dd></div>
                <div><dt><kbd>,</kbd> <kbd>.</kbd></dt><dd>Step frames</dd></div>
                <div><dt><kbd>A</kbd> <kbd>B</kbd></dt><dd>Seek crossings</dd></div>
              </dl>
            </div>
          </details>
          <div className="transport-actions">
            <button type="button" className="transport-icon transport-sound" aria-label="Event sound" aria-pressed={soundActive}
              title={soundTitle} onClick={() => void toggleSound()}>
              {soundActive ? <Volume2 size={17} aria-hidden="true" /> : <VolumeX size={17} aria-hidden="true" />}
            </button>
            <button type="button" className="transport-icon transport-fullscreen" disabled={!mediaReady || !enabled}
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} onClick={() => void toggleFullscreen()}>
              {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
          </div>
        </div>
        <span role="status" className="sr-only">{seekMessage}</span>
      </section>
      <section className="event-strip" aria-label="Event at playhead">
        {selected ? <>
          <div className="event-strip-status" data-confirmed={confirmedAtPlayhead}>
            <span>Track {selected.trackingId} · {selected.vehicleClass}{playheadStatus && ` · ${playheadStatus}`}{!enabled && " · Recorded outcome"}</span>
            <div className="event-status-row">
              <strong className={`tone-${classTones[enabled ? playheadClass : selected.classification]}`}>
                {enabled && playheadClass === "UNKNOWN" ? "Undetermined" : labels[enabled ? playheadClass : selected.classification]}
              </strong>
              {verdict && <div className={`red-verdict tone-${verdict.tone}`} role="status">
                {verdict.label} <span>· {verdict.position}</span>
              </div>}
              {screenshot && <button type="button" className="event-screenshot" data-captured={confirmedAtPlayhead}
                aria-label={confirmedAtPlayhead ? "View captured violation screenshot" : "View saved confirmation screenshot"}
                title={`Saved confirmation screenshot · Frame ${screenshot.frame}`}
                aria-haspopup="dialog" onClick={() => showEvidence(screenshot)}>
                <Camera size={16} aria-hidden="true" /><span>{confirmedAtPlayhead ? "Captured screenshot" : "Saved screenshot"}</span>
              </button>}
            </div>
          </div>
          <dl className="event-strip-times">
            {([
              ["Line A", lineAObserved, "line-a"],
              ["Line B", lineBObserved, "line-b"],
              ["Confirmed", confirmation, ""],
            ] as const).map(([name, time, tone]) => <div key={name}>
              <dt className={tone}>{name}</dt>
              <dd>{time == null ? "—" : !enabled || current + 1e-6 >= time ? seconds(time) : "Pending"}</dd>
            </div>)}
          </dl>
        </> : <p className="event-strip-status">No event selected</p>}
        <button type="button" className="event-drawer-open" aria-haspopup="dialog" aria-controls="event-drawer"
          onClick={() => eventDrawer.current?.showModal()}>Event details <ChevronDown size={14} aria-hidden="true" /></button>
      </section>
      <section className="timeline" aria-labelledby="timeline-title">
        <h2 id="timeline-title" className="sr-only">Signal and behavior timeline</h2>
        {duration > 0 && scene.signals.length > 0 ? <div className="timeline-body">
          <div className="timeline-chart">
            <div className="timeline-guides" aria-hidden="true">
              <i /><i /><i /><i /><i />
              {enabled && <span className="playhead" style={{ left: position(current) }} />}
            </div>
            <div className="timeline-markers" role="group" aria-label="Crossing estimates and final decision">
              {scene.crossings.map((crossing) => <button
                key={`${crossing.trackingId}-${crossing.line}`}
                className={`timeline-marker line-${crossing.line.toLowerCase()}`}
                data-selected={crossing.trackingId === selected?.trackingId}
                style={{ left: position(crossing.interpolated) }}
                aria-label={`Timeline Line ${crossing.line}, track ${crossing.trackingId}, ${seconds(crossing.interpolated)}`}
                title={`Line ${crossing.line} estimate · ${seconds(crossing.interpolated)}. Observed at ${seconds(crossing.observed)}.`}
                disabled={!enabled}
                onClick={() => jumpToCrossing(crossing)}
              >{crossing.line}</button>)}
              {selected?.status === "finalized" && selected.decisionTime !== null && <button type="button" className="timeline-decision"
                style={{ left: position(selected.decisionTime) }} disabled={!enabled}
                aria-label={`Timeline final decision at ${seconds(selected.decisionTime)}`}
                title={`Final decision · ${seconds(selected.decisionTime)}`}
                onClick={() => seek(selected.decisionTime!)}><span aria-hidden="true" /></button>}
            </div>

            <div className="timeline-label track-signal">
              <span>Signal</span>
              <strong className={`signal-readout ${activeSignal?.stabilized.toLowerCase() || "gray"}`}><i />{activeSignal ? human(activeSignal.stabilized) : "Unavailable"}</strong>
            </div>
            <div className="signal-track" role="group" aria-label="Recorded traffic signal states">
              {scene.signals.map((span) => <button
                key={span.start}
                type="button"
                className={`signal-span signal-${span.stabilized.toLowerCase()}`}
                style={{ left: position(span.start), right: position(duration - span.end) }}
                disabled={!enabled} onClick={() => seek(span.start)}
                title={`${span.raw} raw / ${span.stabilized} stabilized, ${seconds(span.start)}–${seconds(span.end)}`}
                aria-label={`Seek to ${span.stabilized} at ${seconds(span.start)}`}
              />)}
            </div>

            <div className="timeline-label track-behavior">Behavior</div>
            <div className="behavior-track" role="group" aria-label="Selected vehicle behavior states">
              {selected && (selected.transitions[0]?.time ?? duration) > 0 && <button type="button"
                aria-label="Seek to start of excerpt before the first recorded vehicle classification"
                title="Unknown · no classification recorded" className="behavior-segment tone-gray unclassified"
                disabled={!enabled} onClick={() => seek(0)}
                style={{ left: 0, right: position(duration - (selected.transitions[0]?.time ?? duration)) }} />}
              {selected?.transitions.map((step, index) => {
                const end = selected.transitions[index + 1]?.time ?? duration;
                const label = `${labels[step.to]} · ${human(step.status)} · ${seconds(step.time)}`;
                return <button key={`${step.frame}-${step.to}`} type="button" aria-label={`Seek to ${label}`}
                  title={label} disabled={!enabled} onClick={() => seek(step.time)}
                  data-status={step.status} className={`behavior-segment tone-${classTones[step.to]}`}
                  style={{ left: position(step.time), right: position(duration - end) }} />;
              })}
            </div>

            <div className="timeline-ruler">
              {currentFrame !== null && scene.frames && <input className="frame-scrubber" type="range" aria-label="Scrub excerpt by frame" min={1} max={scene.frames}
                value={currentFrame} aria-valuetext={`Frame ${currentFrame} of ${scene.frames}`} disabled={!enabled || !mediaReady}
                onChange={(event) => seekFrame(event.currentTarget.valueAsNumber - 1)} />}
              <div className="time-axis">{[0, .25, .5, .75, 1].map((tick) => <span key={tick}>{seconds(duration * tick, 2)}</span>)}</div>
            </div>
          </div>
        </div> : <Empty>No recorded signal samples are available.</Empty>}
      </section>
      <ul className="class-key-list timeline-legend" aria-label="Vehicle classification colors">{legend.map(([classification]) =>
        <li key={classification}><i className={`tone-${classTones[classification]}`} />{labels[classification]}</li>)}</ul>
    </div>
    <dialog ref={eventDrawer} id="event-drawer" className="event-drawer" aria-labelledby="event-drawer-title"
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="event-drawer-content">
        <div className="inspector-heading">
          <h2 id="event-drawer-title">Event details</h2>
          <button type="button" className="drawer-close" autoFocus aria-label="Close event details"
            onClick={() => eventDrawer.current?.close()}><X size={21} aria-hidden="true" /></button>
        </div>
        <div className="drawer-filters">
          <label className="select-wrap"><span className="sr-only">Filter events</span><select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All events</option><option value="finalized">Finalized</option><option value="provisional">Provisional</option><option value="unknown">Unknown</option>
          </select><ChevronDown size={13} /></label>
        </div>
        {selected ? <>
          {visible.length > 1 ? <label className="select-wrap event-picker">
            <span className="sr-only">Select event</span>
            <select value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
              {visible.map((event) => <option key={event.id} value={event.id}>{event.id} · Track {event.trackingId} · {event.vehicleClass}</option>)}
            </select><ChevronDown size={13} />
          </label> : <p className="event-identity"><span>{selected.id}</span> Track {selected.trackingId} · {selected.vehicleClass}</p>}
          <div className="event-detail">
            <div className="event-technical">
              <div>
                <h3>{selected.status === "finalized" ? "Recorded outcome" : "Last provisional record"}</h3>
                <p className={`tone-${classTones[selected.classification]}`}>{labels[selected.classification]}</p>
              </div>
              <p>{selected.reason}</p>
              {selected.limitations.length > 0 && <ul>{selected.limitations.map((limit) => <li key={limit}>{limit}</li>)}</ul>}
              <p>Tracked frames {selected.firstFrame}–{selected.lastFrame}</p>
            </div>
            <div className="event-milestones">
              {crossings.map((crossing) => <button type="button" key={crossing.line} className="event-milestone" disabled={!enabled}
                title={`Seek to observed frame at ${seconds(crossing.observed)}`} aria-label={`Seek to Line ${crossing.line} crossing`}
                onClick={() => inspectEventTime(crossing.observed)}>
                <span className={`line-${crossing.line.toLowerCase()}`}>Line {crossing.line}</span><time>{seconds(crossing.observed)}</time>
              </button>)}
              {confirmation !== null && <button type="button" className="event-milestone decision-seek" disabled={!enabled}
                aria-label={`Seek to decision at ${seconds(confirmation)}`} onClick={() => inspectEventTime(confirmation)}>
                <span>Recorded confirmation</span><time>{seconds(confirmation)}</time>
              </button>}
            </div>
            <div className="event-technical">
              {currentFrame !== null && <p>Excerpt frame {currentFrame} · Source {originalFrame(currentFrame) ?? "unavailable"}</p>}
              {crossings.map(crossingDetails)}
              {!crossings.length && <p>No directional crossings were recorded.</p>}
              {selected.transitions.length > 0 && <div>
                <h3>Classification history</h3>
                {selected.transitions.map((step) => <div className={`decision-step tone-${classTones[step.to]}`} key={`${step.frame}-${step.to}`}>
                  <button type="button" disabled={!enabled} onClick={() => inspectEventTime(step.time)}>{seconds(step.time)} · {labels[step.to]}</button><small>{step.status} · {step.reason}</small>
                </div>)}
              </div>}
            </div>
          </div>
        </> : <Empty>No records match this filter.</Empty>}
      </div>
    </dialog>
    <section className="classification-key" aria-labelledby="classification-key-title">
      <h2 id="classification-key-title" className="sr-only">Overlay guide</h2>
      <details className="legend-details">
        <summary>Read classification and line meanings</summary>
        <p><span className="legend">Signal: <i className="signal-red" /> Red <i className="signal-yellow" /> Yellow <i className="signal-green" /> Green <i className="signal-unknown" /> Unknown</span></p>
        <p>A and B mark crossing estimates. The diamond marks the final decision. The traffic signal track shows lamp states. On the vehicle track, dashed segments mark provisional classifications and solid segments mark finalized classifications.</p>
        <dl>{legend.map(([classification, color, description]) => <div key={classification}>
          <dt className={`tone-${classTones[classification]}`}>{color} · {labels[classification]}</dt><dd>{description}</dd>
        </div>)}
        <div><dt className="line-a">Line A · Cyan</dt><dd>Calibrated stop line.</dd></div>
        <div><dt className="line-b">Line B · Magenta</dt><dd>Virtual intersection-entry boundary.</dd></div></dl>
      </details>
    </section>
    <div className="experiment-record">
      <section className="evidence-panel">
        <div className="plate-rail"><h2>Recorded evidence</h2><p>{selected ? `Track ${selected.trackingId} / ${selected.id}` : "Synchronized stills"}</p></div>
        {!images.length ? <Empty>No evidence stills were recorded for this episode.</Empty> :
          <ol className="evidence-sequence">{images.map((item, index) => {
            const event = scene.events.find((record) => record.id === item.eventId);
            const state = event?.transitions.findLast((step) => step.frame <= item.frame);
            return <li key={`${item.frame}-${item.title}`}>
              <button className="evidence-item" type="button" disabled={!item.src} onClick={() => showEvidence(item)}
                aria-label={`Open ${item.title}, excerpt frame ${item.frame}`}>
                <span className="evidence-index"><span>FIG. {String(index + 1).padStart(2, "0")}</span><span>F{item.frame} / {seconds(item.time)}</span></span>
                {item.src ? <Still src={item.src} alt="" /> : <span className="missing-still">Still unavailable</span>}
                <span className="evidence-caption"><span><strong>{item.title}</strong>
                  {state && <small className={`tone-${classTones[state.to]}`}>{labels[state.to]} · {human(state.status)}</small>}</span>
                  <Maximize2 size={16} aria-hidden="true" /></span>
              </button>
            </li>;
          })}</ol>}
        <dialog ref={dialog} className="evidence-dialog" aria-labelledby="evidence-title"
          onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
          {evidence && <div className="dialog-content">
            <div className="panel-heading"><div><h2 id="evidence-title">{evidence.title}</h2>
              <p>{evidenceEvent && `${evidenceEvent.id} · Track ${evidenceEvent.trackingId} · `}Excerpt frame {evidence.frame} · {seconds(evidence.time)}{originalFrame(evidence.frame) && ` · Original frame ${originalFrame(evidence.frame)}`}</p></div>
              <Button size="icon" variant="ghost" onClick={() => dialog.current?.close()} aria-label="Close evidence"><X /></Button></div>
            {evidence.src && <Still src={evidence.src} alt={`${scene.name}: ${evidence.title}`} />}
          </div>}
        </dialog>
      </section>
      <section className="scene-data">
        <div className="plate-rail"><h2>Scene specifications</h2></div>
        <div className="scene-specifications">
          <div>
            <p className="scene-description">{scene.description}</p>
            <table aria-label="Source and calibration">
              <tbody>
                <tr><th scope="row">Footage</th><td>{scene.fps && scene.size ? `${scene.size[0]} × ${scene.size[1]} / ${scene.fps} fps` : "Unavailable"}</td></tr>
                <tr><th scope="row">Source frame range</th><td>{scene.originalFrames?.join("–") ?? "Unavailable"}</td></tr>
                <tr><th scope="row">Monitored tracker episodes</th><td>{scene.monitored ?? "Unavailable"}</td></tr>
                <tr><th scope="row">Scene role</th><td>{scene.role ?? "Unavailable"}</td></tr>
              </tbody>
            </table>
            <details className="inline-details">
              <summary>Calibration coordinates</summary>
              {scene.calibration ? <dl className="data-pairs">
                <div><dt>Signal ROI · x/y/w/h</dt><dd>{scene.calibration.roi.join(", ")}</dd></div>
                {(["A", "B"] as const).map((line) => <div key={line}><dt>Line {line} · normalized</dt><dd>{scene.calibration!.lines[line].map((point) => point.map((value) => value.toFixed(3)).join(", ")).join(" → ")}</dd></div>)}
                <div><dt>Approach polygon</dt><dd>{scene.calibration.approach.length} vertices</dd></div>
              </dl> : <p>Calibration metadata is unavailable.</p>}
              {scene.calibrationImage && <a className="text-link" href={scene.calibrationImage} target="_blank" rel="noreferrer">Open calibration still</a>}
            </details>
          </div>
          <div>
            {scene.processing.length ? <table aria-label="Offline classifier replay">
              <thead><tr><th scope="col">Offline classifier replay</th><th scope="col">Median per clip</th></tr></thead>
              <tbody>{scene.processing.map((run) => <tr key={run.method}><th scope="row">{methodNames[run.method]}</th><td>{run.median_clip_ms.toFixed(3)} ms</td></tr>)}</tbody>
            </table> : <p>Offline replay timing is unavailable.</p>}
            <p className="replay-context">Median per clip from replaying saved observations. Video decoding, vehicle detection, and tracking run outside this measurement.</p>
            {scene.limitations.length > 0 && <div className="scene-limitations">
              <h3>Experimental limitations</h3>
              <ul>{scene.limitations.map((text) => <li key={text}>{text}</li>)}</ul>
            </div>}
          </div>
        </div>
      </section>
    </div>
  </>;
}
