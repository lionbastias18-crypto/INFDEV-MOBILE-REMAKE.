import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  WELCOME_AUDIO_SRC,
  WELCOME_BPM,
  WELCOME_BEAT_PERIOD_SEC,
  WELCOME_DURATION_SEC,
  WELCOME_ENVELOPE_STEP_SEC,
  WELCOME_HIGH_ENV,
  WELCOME_KICK_PEAKS,
  WELCOME_KICK_STRENGTHS,
  WELCOME_MAJOR_DROPS,
  WELCOME_MID_ENV,
  WELCOME_RMS_ENV,
  WELCOME_SECTIONS,
  WELCOME_BASS_ENV,
  formatWelcomeTime,
  getWelcomeSection,
  hasWelcomeBeenDismissed,
  markWelcomeDismissed,
  sampleWelcomeAudioState,
} from "../services/welcomeTimeline";

const ROOT = process.cwd();

test("official audio file exists intact and matches runtime source path", () => {
  assert.equal(WELCOME_AUDIO_SRC, "./assets/aistudio/Nueva_Dimensi_n_f413d686.mp3");
  const audioPath = path.join(ROOT, "public", "assets", "aistudio", "Nueva_Dimensi_n_f413d686.mp3");
  assert.ok(fs.existsSync(audioPath), "Expected official MP3 under public/assets/aistudio");
  const stat = fs.statSync(audioPath);
  assert.ok(stat.size > 1_000_000, `Expected full MP3 (>1MB), got ${stat.size} bytes`);
  assert.ok(Math.abs(WELCOME_DURATION_SEC - 203.592) < 0.05, `Unexpected duration ${WELCOME_DURATION_SEC}`);
  assert.equal(formatWelcomeTime(WELCOME_DURATION_SEC), "3:23");
  assert.equal(formatWelcomeTime(0), "0:00");
  assert.equal(formatWelcomeTime(61.12), "1:01");
});

test("real DSP acoustic envelopes and BPM are normalized and complete", () => {
  assert.ok(WELCOME_BPM > 120 && WELCOME_BPM < 140, `Expected ~130.5 BPM, got ${WELCOME_BPM}`);
  assert.ok(Math.abs(WELCOME_BEAT_PERIOD_SEC - 60 / WELCOME_BPM) < 0.005);
  assert.equal(WELCOME_ENVELOPE_STEP_SEC, 0.5);

  const envs = [WELCOME_RMS_ENV, WELCOME_BASS_ENV, WELCOME_MID_ENV, WELCOME_HIGH_ENV];
  for (const env of envs) {
    assert.ok(env.length >= 400, `Expected >=400 envelope frames, got ${env.length}`);
    for (const v of env) {
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 1.001, `Envelope value out of range: ${v}`);
    }
  }
  assert.equal(WELCOME_RMS_ENV.length, WELCOME_BASS_ENV.length);
  assert.equal(WELCOME_RMS_ENV.length, WELCOME_MID_ENV.length);
  assert.equal(WELCOME_RMS_ENV.length, WELCOME_HIGH_ENV.length);
});

test("kick onset peaks are strictly ascending and aligned with strengths", () => {
  assert.ok(WELCOME_KICK_PEAKS.length > 200, `Expected >200 kick peaks, got ${WELCOME_KICK_PEAKS.length}`);
  assert.equal(WELCOME_KICK_PEAKS.length, WELCOME_KICK_STRENGTHS.length);
  for (let i = 0; i < WELCOME_KICK_PEAKS.length; i++) {
    const t = WELCOME_KICK_PEAKS[i];
    assert.ok(t >= 0 && t <= WELCOME_DURATION_SEC, `Kick peak out of bounds: ${t}`);
    if (i > 0) {
      assert.ok(t > WELCOME_KICK_PEAKS[i - 1], `Kick peaks must be strictly ascending at ${i}`);
    }
    const s = WELCOME_KICK_STRENGTHS[i];
    assert.ok(Number.isFinite(s) && s >= 0 && s <= 1.5, `Invalid kick strength ${s}`);
  }
});

test("structural sections cover entire 0..203.592s song continuously", () => {
  assert.ok(WELCOME_SECTIONS.length >= 12, `Expected >=12 sections, got ${WELCOME_SECTIONS.length}`);
  assert.equal(WELCOME_SECTIONS[0].startSec, 0);
  const last = WELCOME_SECTIONS[WELCOME_SECTIONS.length - 1];
  assert.ok(Math.abs(last.endSec - WELCOME_DURATION_SEC) < 0.01, `Last section end ${last.endSec} != ${WELCOME_DURATION_SEC}`);

  for (let i = 1; i < WELCOME_SECTIONS.length; i++) {
    const prev = WELCOME_SECTIONS[i - 1];
    const curr = WELCOME_SECTIONS[i];
    assert.ok(
      Math.abs(curr.startSec - prev.endSec) < 0.01,
      `Gap/overlap between ${prev.id} (${prev.endSec}) and ${curr.id} (${curr.startSec})`
    );
    assert.ok(curr.endSec > curr.startSec, `Section ${curr.id} has non-positive length`);
  }

  // Sampling boundary timestamps returns valid sections
  assert.equal(getWelcomeSection(-5).id, WELCOME_SECTIONS[0].id);
  assert.equal(getWelcomeSection(999).id, last.id);
});

test("measured drops exhibit stronger bass/RMS than quiet breakdowns and outro fades cleanly", () => {
  assert.ok(WELCOME_MAJOR_DROPS.length >= 4);

  const drop1 = sampleWelcomeAudioState(61.5);
  const quietBeforeDrop1 = sampleWelcomeAudioState(58.0);
  assert.ok(
    drop1.rms > quietBeforeDrop1.rms + 0.15 || drop1.bass > quietBeforeDrop1.bass + 0.15,
    `Expected drop 1 (rms=${drop1.rms}, bass=${drop1.bass}) > breakdown (rms=${quietBeforeDrop1.rms}, bass=${quietBeforeDrop1.bass})`
  );

  const climax1 = sampleWelcomeAudioState(113.0);
  const buildBeforeClimax1 = sampleWelcomeAudioState(110.0);
  assert.ok(
    climax1.rms > buildBeforeClimax1.rms || climax1.bass > buildBeforeClimax1.bass,
    "Expected climax 1 energy > pre-drop breakdown"
  );

  const finale = sampleWelcomeAudioState(179.0);
  const quietBeforeFinale = sampleWelcomeAudioState(174.0);
  assert.ok(
    finale.rms > quietBeforeFinale.rms || finale.bass > quietBeforeFinale.bass,
    "Expected grand finale energy > pre-finale anticipation"
  );

  const startSample = sampleWelcomeAudioState(0);
  const endSample = sampleWelcomeAudioState(WELCOME_DURATION_SEC);
  assert.equal(startSample.fadeOutAlpha, 0);
  assert.equal(endSample.fadeOutAlpha, 1);
  assert.ok(sampleWelcomeAudioState(202.5).fadeOutAlpha > 0.3 && sampleWelcomeAudioState(202.5).fadeOutAlpha < 0.7);

  // Beat pulse fires right after a real kick peak
  const peakT = WELCOME_KICK_PEAKS[25];
  const atPeak = sampleWelcomeAudioState(peakT + 0.01);
  const afterPeak = sampleWelcomeAudioState(peakT + 0.45);
  assert.ok(atPeak.beatPulse > 0.05, "Expected positive beatPulse right after kick peak");
  assert.ok(afterPeak.beatPulse < atPeak.beatPulse, "Expected beatPulse to decay after kick peak");
});

test("session dismissal helper is safe without browser storage", () => {
  assert.equal(hasWelcomeBeenDismissed(), false);
  assert.doesNotThrow(() => markWelcomeDismissed());
});

test("CinematicWelcome3D and App.tsx maintain strict audio sync, GPU cleanup, and no music overlap", () => {
  const compSrc = fs.readFileSync(path.join(ROOT, "components", "CinematicWelcome3D.tsx"), "utf8");
  assert.ok(compSrc.includes("audio.currentTime"), "Must synchronize 3D animation to audio.currentTime");
  assert.ok(compSrc.includes("audio.loop = false"), "Must play song exactly once without looping");
  assert.ok(compSrc.includes("InstancedMesh"), "Must use InstancedMesh for Android performance");
  assert.ok(compSrc.includes("renderer.dispose()"), "Must dispose Three.js renderer");
  assert.ok(compSrc.includes("geos.forEach((g) => g.dispose())"), "Must dispose geometries");
  assert.ok(compSrc.includes("mats.forEach((m) => m.dispose())"), "Must dispose materials");
  assert.ok(compSrc.includes("texs.forEach((t) => t.dispose())"), "Must dispose textures");
  assert.ok(compSrc.includes("Omitir") && compSrc.includes("Skip"), "Must expose discreet Omitir/Skip button");
  const compNoComments = compSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.ok(!compNoComments.includes("backdrop-blur") && !compNoComments.includes("backdrop-filter"), "Avoid backdrop-filter over WebGL canvas");

  const appSrc = fs.readFileSync(path.join(ROOT, "App.tsx"), "utf8");
  assert.ok(appSrc.includes("CinematicWelcome3D"), "App.tsx must mount CinematicWelcome3D");
  assert.ok(appSrc.includes("!showCinematicWelcome"), "App.tsx must guard startChristmasMenuMusic against overlapping welcome audio");
});
