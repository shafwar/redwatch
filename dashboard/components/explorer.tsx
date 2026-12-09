"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Clock3, Maximize2, Pause, Play, StepBack, StepForward, X } from "lucide-react";
import { Empty, Still } from "@/components/surface";
import { Button } from "@/components/ui/button";
import { classTones, human, labels, methodNames, seconds } from "@/lib/presentation";
import type { Behavior, Classification, Crossing, Evidence, Experiment } from "@/lib/schema";

const legend: [Classification, string][] = [
  ["UNKNOWN", "Insufficient evidence to establish vehicle behavior."],
  ["COMPLIANT", "Sufficient observations support compliant behavior."],
  ["STOP_LINE_ENCROACHMENT", "Line A crossed on red with insufficient evidence of red-light running. Provisional while evidence is still being evaluated."],
  ["SUSPECTED_RED_LIGHT_RUNNING", "Ordered crossings of Lines A and B satisfy temporal validation during the same confirmed red phase."],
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
  const [speed, setSpeed] = useState(1);
  const [seekMessage, setSeekMessage] = useState("");
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [videoError, setVideoError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const initialized = useRef<HTMLVideoElement | null>(null);
  const pending = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const enabled = Boolean(scene.video && !videoError);
  const duration = scene.frames && scene.fps ? scene.frames / scene.fps : 0;
  const currentFrame = scene.frames && scene.fps ? frameAt(current, scene.fps, scene.frames) + 1 : null;
  const visible = scene.events.filter((event) => filter === "all" || event.status === filter ||
    (filter === "unknown" && event.classification === "UNKNOWN"));
  const selected = visible.find((event) => event.id === selectedId) ?? visible[0];
  const crossings = scene.crossings.filter((event) => event.trackingId === selected?.trackingId);
  const images = scene.evidence.filter((item) => item.eventId === selected?.id || item.eventId === null);
  const playheadDecision = selected?.transitions.findLast((step) => step.time <= current + 1e-6);
  const playheadClass = playheadDecision?.to ?? "UNKNOWN";
  const activeSignal = scene.signals.find((span) => current >= span.start && current < span.end)
    ?? (current >= duration ? scene.signals.at(-1) : undefined);

  const initializePlayer = useCallback((player: HTMLVideoElement) => {
    if (initialized.current === player) return;
    initialized.current = player;
    setMediaReady(true);
    setSpeed(player.playbackRate);
    setPlaying(!player.paused);
    const match = /^#frame-(\d+)$/.exec(window.location.hash);
    const frame = match ? Number(match[1]) : 0;
    const hashTime = scene.fps && scene.frames && frame >= 1 && frame <= scene.frames ? (frame - 1) / scene.fps : null;
    const target = pending.current ?? hashTime;
    pending.current = null;
    if (target !== null) setPlaybackTime(player, target, scene.fps);
    setCurrent(player.currentTime);
  }, [scene.fps, scene.frames]);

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
      setCurrent(frame.mediaTime);
      request = player!.requestVideoFrameCallback(sync);
    }
    return () => player.cancelVideoFrameCallback(request);
  }, [playing, videoError]);

  function seek(time: number) {
    if (!enabled || !video.current) return;
    const player = video.current;
    if (player.readyState) setPlaybackTime(player, time, scene.fps);
    else pending.current = time;
    setSeekMessage(`Playback position requested at ${seconds(time)} excerpt time.`);
  }

  function togglePlayback() {
    const player = video.current;
    if (!enabled || !player) return;
    if (!player.paused) player.pause();
    else void player.play().catch(() => setSeekMessage("Playback could not start. Try the native controls."));
  }

  function seekFrame(index: number) {
    if (!scene.fps || !scene.frames || !video.current) return;
    video.current.pause();
    seek(Math.min(scene.frames - 1, Math.max(0, index)) / scene.fps);
  }

  function stepFrame(direction: number) {
    if (!scene.fps || !scene.frames || !video.current) return;
    seekFrame(frameAt(video.current.currentTime, scene.fps, scene.frames) + direction);
  }

  function select(event: Behavior) {
    setSelectedId(event.id);
  }

  function jumpToCrossing(crossing: Crossing) {
    const event = scene.events.find((item) => item.trackingId === crossing.trackingId);
    if (event && event.id !== selected?.id) { setFilter("all"); select(event); }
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
    video.current?.pause();
    seek(item.time);
    setEvidence(item);
    dialog.current?.showModal();
  }

  function originalFrame(frame: number) {
    return scene.originalFrames ? scene.originalFrames[0] + frame - 1 : null;
  }

  function sourceTime(frame: number) {
    const sourceFrame = originalFrame(frame);
    return sourceFrame !== null && scene.fps ? (sourceFrame - 1) / scene.fps : null;
  }

  function crossingEntry(crossing: Crossing) {
    return <div className="crossing-entry" key={crossing.line}>
      <div className="crossing-head">
        <span className={`line-key line-${crossing.line.toLowerCase()}`} aria-hidden="true">{crossing.line}</span>
        <div><strong>Line {crossing.line} · {crossing.line === "A" ? "Stop line" : "Entry boundary"}</strong>
          <small>Observed · <time>{seconds(crossing.observed)}</time> · <span className={crossing.stabilized.toLowerCase()}>{human(crossing.stabilized)}</span></small></div>
        <Button size="icon" variant="ghost" disabled={!enabled} onClick={() => seek(crossing.observed)}
          title={`Seek to observed frame at ${seconds(crossing.observed)}`} aria-label={`Seek to Line ${crossing.line} crossing`}><Clock3 /></Button>
      </div>
      <details className="crossing-details"><summary>Timestamp details</summary><dl className="data-pairs">
        <div><dt>Interpolated · excerpt</dt><dd>{seconds(crossing.interpolated)}</dd></div>
        <div><dt>Observed · excerpt</dt><dd>{seconds(crossing.observed)} <span>f{crossing.frame}</span></dd></div>
        <div><dt>Confirmed · excerpt</dt><dd>{seconds(crossing.confirmed)} <span>f{crossing.confirmationFrame}</span></dd></div>
        <div><dt>Observed · original</dt><dd>{seconds(sourceTime(crossing.frame))}{originalFrame(crossing.frame) && <span> f{originalFrame(crossing.frame)}</span>}</dd></div>
        <div><dt>Raw / stabilized</dt><dd className={crossing.stabilized.toLowerCase()}>{crossing.raw} / {crossing.stabilized}</dd></div>
        {selected?.phases[crossing.line] && <div><dt>Confirmed phase</dt><dd>{selected.phases[crossing.line]}</dd></div>}
        <div><dt>Direction</dt><dd>{human(crossing.direction)}</dd></div>
      </dl></details>
    </div>;
  }

  return <>
    <div className="explorer-grid" onKeyDown={handleShortcuts}>
      <div className="explorer-main">
        <section className="playback" aria-labelledby="playback-title">
          <div className="instrument-bar"><h2 id="playback-title">Annotated footage</h2>
            <span>{scene.fps && scene.size ? `${scene.size[0]} × ${scene.size[1]} / ${scene.fps} FPS` : "Media metadata unavailable"}</span></div>
          {scene.video && !videoError ? <video ref={attachPlayer} controls={nativeControls || !mediaReady} preload="metadata" playsInline src={scene.video} poster={scene.playbackPoster ?? undefined}
            tabIndex={0}
            aria-label={`Annotated video of ${scene.name}`}
            onError={() => { setVideoError(true); setPlaying(false); pending.current = null; }}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
            onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)}
            onTimeUpdate={(event) => {
              if (event.currentTarget.paused || !event.currentTarget.requestVideoFrameCallback) setCurrent(event.currentTarget.currentTime);
            }}
            onSeeked={(event) => setCurrent(event.currentTarget.currentTime)}
            onLoadedMetadata={(event) => initializePlayer(event.currentTarget)}>
            Playback is unavailable in this browser.
          </video> : <Empty>{videoError ? "This browser could not load the prepared video." : "Local video asset unavailable. The saved records remain available below."}</Empty>}
          <div className="transport" aria-label="Playback controls" role="group">
            <div className="transport-buttons">
              <button type="button" className="transport-icon" aria-label="Previous frame" title="Previous frame (,)" disabled={!mediaReady || !enabled || !currentFrame || currentFrame <= 1} onClick={() => stepFrame(-1)}><StepBack size={16} /></button>
              <button type="button" className="transport-icon transport-play" aria-label={playing ? "Pause" : "Play"} title="Play or pause (K)" disabled={!mediaReady || !enabled} onClick={togglePlayback}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
              <button type="button" className="transport-icon" aria-label="Next frame" title="Next frame (.)" disabled={!mediaReady || !enabled || !currentFrame || currentFrame === scene.frames} onClick={() => stepFrame(1)}><StepForward size={16} /></button>
            </div>
            <div className="transport-position">
              <div className="transport-clock"><strong>{seconds(current)}</strong><span>{duration ? ` / ${seconds(duration, 2)}` : " / Unavailable"}</span></div>
              <span className="frame-clock">{currentFrame ? `Excerpt f${currentFrame} / Source f${originalFrame(currentFrame) ?? "—"}` : "Frame mapping unavailable"}</span>
            </div>
            <label className="select-wrap transport-rate"><span className="sr-only">Playback speed</span><select value={speed} disabled={!mediaReady || !enabled}
              onChange={(event) => { if (video.current) { const rate = Number(event.target.value); video.current.playbackRate = rate; setSpeed(rate); } }}>
              {[...new Set([0.25, 0.5, 1, 1.5, 2, speed])].sort((a, b) => a - b).map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
            </select><ChevronDown size={13} /></label>
            <div className="transport-options">
              <button type="button" className="native-toggle" aria-pressed={nativeControls} disabled={!enabled} onClick={() => setNativeControls((show) => !show)}>Native controls</button>
              <details className="shortcut-guide"><summary>Shortcuts</summary><div><kbd>K</kbd> Play / pause <kbd>,</kbd><kbd>.</kbd> Step frames <kbd>A</kbd><kbd>B</kbd> Seek crossings</div></details>
            </div>
          </div>
        </section>
        <section className="timeline">
          <div className="instrument-bar"><h2>Traffic signal timeline</h2>
            <span className={`signal-readout ${activeSignal?.stabilized.toLowerCase() || "gray"}`}><i />{activeSignal?.stabilized ?? "Unavailable"}</span></div>
          {duration && scene.signals.length ? <div className="timeline-body">
            <div className="timeline-track" role="group" aria-label="Stabilized signal and crossing events">
              <div className="timeline-grid" aria-hidden="true"><i /><i /><i /><i /><i /></div>
              {scene.signals.map((span) => <button
                key={span.start}
                className={`signal-span signal-${span.stabilized.toLowerCase()}`}
                style={{ left: `${span.start / duration * 100}%`, width: `${(span.end - span.start) / duration * 100}%` }}
                disabled={!enabled} onClick={() => seek(span.start)}
                title={`${span.raw} raw / ${span.stabilized} stabilized, ${seconds(span.start)}–${seconds(span.end)}`}
                aria-label={`Seek to ${span.stabilized} at ${seconds(span.start)}`}
              />)}
              {enabled && <span className="playhead" style={{ left: `${Math.min(1, current / duration) * 100}%` }} />}
              {scene.crossings.map((crossing) => <button
                key={`${crossing.trackingId}-${crossing.line}`}
                className={`timeline-marker line-${crossing.line.toLowerCase()}`}
                style={{ left: `${crossing.interpolated / duration * 100}%` }}
                aria-label={`Timeline Line ${crossing.line}, track ${crossing.trackingId}, ${seconds(crossing.interpolated)}`}
                title={`Line ${crossing.line} · ${seconds(crossing.interpolated)}`}
                disabled={!enabled}
                onClick={() => jumpToCrossing(crossing)}
              >{crossing.line}</button>)}
              {selected?.status === "finalized" && selected.decisionTime !== null && <button type="button" className="timeline-decision"
                style={{ left: `${selected.decisionTime / duration * 100}%` }} disabled={!enabled}
                aria-label={`Timeline final decision at ${seconds(selected.decisionTime)}`}
                title={`Final decision · ${seconds(selected.decisionTime)}`}
                onClick={() => seek(selected.decisionTime!)}><span aria-hidden="true" /></button>}
            </div>
            {currentFrame !== null && scene.frames && <input className="frame-scrubber" type="range" aria-label="Scrub excerpt by frame" min={1} max={scene.frames}
              value={currentFrame} aria-valuetext={`Frame ${currentFrame} of ${scene.frames}`} disabled={!enabled || !mediaReady}
              onChange={(event) => seekFrame(event.currentTarget.valueAsNumber - 1)} />}
            <div className="time-axis">{[0, .25, .5, .75, 1].map((tick) => <span key={tick}>{seconds(duration * tick, 2)}</span>)}</div>
            <div className="timeline-foot"><span className="legend"><i className="signal-red" /> Red <i className="signal-yellow" /> Yellow <i className="signal-green" /> Green <i className="signal-unknown" /> Unknown</span>
              <span>◇ Decision · <span className="line-a">A</span>/<span className="line-b">B</span> Crossing estimates</span></div>
          </div> : <Empty>No recorded signal samples are available.</Empty>}
          <span role="status" className="sr-only">{seekMessage}</span>
        </section>
        <section className="classification-key" aria-labelledby="classification-key-title">
          <h2 id="classification-key-title">Vehicle classifications</h2>
          <ul className="class-key-list">{legend.map(([classification]) =>
            <li key={classification}><i className={`tone-${classTones[classification]}`} />{labels[classification]}</li>)}</ul>
          <details className="legend-details">
            <summary>Read classification and line meanings</summary>
            <p>The traffic signal is an observation. Vehicle classifications come from the recorded crossings and their timing.</p>
            <dl>{legend.map(([classification, description]) => <div key={classification}>
              <dt className={`tone-${classTones[classification]}`}>{labels[classification]}</dt><dd>{description}</dd>
            </div>)}
            <div><dt className="line-a">Line A · Cyan</dt><dd>Calibrated stop line.</dd></div>
            <div><dt className="line-b">Line B · Magenta</dt><dd>Virtual intersection-entry boundary.</dd></div></dl>
          </details>
        </section>
      </div>
      <section className="inspector">
        <div className="instrument-bar"><h2>Event inspector</h2>
          <label className="select-wrap"><span className="sr-only">Filter events</span><select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All records</option><option value="finalized">Finalized</option><option value="provisional">Provisional</option><option value="unknown">Unknown</option>
          </select><ChevronDown size={13} /></label>
        </div>
        <div className="event-list" aria-label="Select behavior event">
          {visible.map((event) => <button key={event.id} type="button" aria-pressed={event.id === selected?.id}
            onClick={() => select(event)} className="event-choice">
            <span><strong>{event.id}</strong><small>Track {event.trackingId} · {event.vehicleClass}</small></span>
            <span className="record-status">{event.status === "finalized" ? "Finalized record" : "Provisional record"}</span>
          </button>)}
          {!visible.length && <Empty>No records match this filter.</Empty>}
        </div>
        {selected && <div className="event-detail">
          {enabled && <div className={`playhead-decision tone-${classTones[playheadClass]}`}>
            <span>At playhead</span>
            <strong className={`tone-${classTones[playheadClass]}`}><i />{labels[playheadClass]}</strong>
            <small>{playheadDecision?.status === "finalized" ? "Finalized" : playheadDecision ? "Provisional" : "No classification recorded at this time"}</small>
          </div>}
          <div className="recorded-decision">
            <span>{selected.status === "finalized" ? "Final recorded outcome" : "Last provisional record"}</span>
            <h3>{labels[selected.classification]}</h3>
            {selected.decisionTime !== null && <button type="button" className="decision-seek" disabled={!enabled}
              onClick={() => seek(selected.decisionTime!)}><Clock3 size={15} /> Decision at <time>{seconds(selected.decisionTime)}</time></button>}
          </div>
          {crossings.map(crossingEntry)}
          {!crossings.length && <p className="quiet">No directional crossing record is available for this episode.</p>}
          <details className="inline-details">
            <summary>Decision rationale and evidence limits</summary>
            <p>{selected.reason}</p>
            <ul>{selected.limitations.map((text) => <li key={text}>{text}</li>)}</ul>
            {selected.transitions.map((step) => <div className="decision-step" key={`${step.frame}-${step.to}`}>
              <button type="button" disabled={!enabled} onClick={() => seek(step.time)}>{seconds(step.time)} · {labels[step.to]}</button><small>{step.status} · {step.reason}</small></div>)}
          </details>
        </div>}
      </section>
    </div>
    <div className="lower-grid">
      <section className="evidence-panel">
        <div className="section-heading"><h2>Evidence</h2><p>Synchronized stills</p></div>
        {!images.length ? <Empty>No evidence stills were recorded for this episode.</Empty> :
          <div className="evidence-grid">{images.map((item) => <button className="evidence-item" key={`${item.frame}-${item.title}`}
            type="button" disabled={!item.src} onClick={() => showEvidence(item)} aria-label={`Open ${item.title}, excerpt frame ${item.frame}`}>
            {item.src ? <Still src={item.src} alt="" /> : <span className="missing-still">Still unavailable</span>}
            <span className="evidence-caption"><span><strong>{item.title}</strong><small>Frame {item.frame} · {seconds(item.time)}</small></span><Maximize2 size={14} /></span>
          </button>)}</div>}
        <dialog ref={dialog} className="evidence-dialog" aria-labelledby="evidence-title"
          onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
          {evidence && <div className="dialog-content">
            <div className="panel-heading"><div><h2 id="evidence-title">{evidence.title}</h2><p>Excerpt frame {evidence.frame} · {seconds(evidence.time)}{originalFrame(evidence.frame) && ` · Original frame ${originalFrame(evidence.frame)}`}</p></div>
              <Button size="icon" variant="ghost" onClick={() => dialog.current?.close()} aria-label="Close evidence"><X /></Button></div>
            {evidence.src && <Still src={evidence.src} alt={`${scene.name}: ${evidence.title}`} />}
          </div>}
        </dialog>
      </section>
      <section className="scene-data">
        <div className="section-heading"><h2>Scene notes</h2><p>Calibration & replay</p></div>
        <div className="scene-data-content">
          <dl className="data-pairs">
            <div><dt>Monitored tracker episodes</dt><dd>{scene.monitored ?? "Unavailable"}</dd></div>
            <div><dt>Scene role</dt><dd>{scene.role ?? "Unavailable"}</dd></div>
            {scene.processing.map((run) => <div key={run.method}><dt>{methodNames[run.method]} offline replay</dt><dd>{run.median_clip_ms.toFixed(3)} ms</dd></div>)}
            {!scene.processing.length && <div><dt>Offline replay timing</dt><dd>Unavailable</dd></div>}
          </dl>
          <details className="inline-details">
            <summary>Calibration and limitations</summary>
            {scene.calibration ? <dl className="data-pairs">
              <div><dt>Signal ROI · x/y/w/h</dt><dd>{scene.calibration.roi.join(", ")}</dd></div>
              {(["A", "B"] as const).map((line) => <div key={line}><dt>Line {line} · normalized</dt><dd>{scene.calibration!.lines[line].map((point) => point.map((value) => value.toFixed(3)).join(", ")).join(" → ")}</dd></div>)}
              <div><dt>Approach polygon</dt><dd>{scene.calibration.approach.length} vertices</dd></div>
            </dl> : <p>Calibration metadata is unavailable.</p>}
            {scene.calibrationImage && <a className="text-link" href={scene.calibrationImage} target="_blank" rel="noreferrer">Open calibration still</a>}
            <ul>{scene.limitations.map((text) => <li key={text}>{text}</li>)}</ul>
          </details>
        </div>
      </section>
    </div>
  </>;
}
