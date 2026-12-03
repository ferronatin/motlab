// motlab sfx: which labels a sound is scored against, how a verdict is reached, and which files are read, without the
// model. With MOTLAB_MODEL_TESTS=1 it also runs the model (LAION CLAP, 160 to 310 MB the first time) on two sounds made
// with ffmpeg: a beep it should pass as a beep, and pink noise it should not pass as a dog barking.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ALWAYS_NOT, COMMON, audioFiles, checkSounds, rivalsFor, tally, verdict } from '../src/sfx.js';

const dir = mkdtempSync(join(tmpdir(), 'motlab-sfx-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('the rivals are the --not lines, music, speech and noise, and the common sounds that share no word with the request', () => {
  const r = rivalsFor(['a door slamming'], ['knocking on a door']);
  assert.deepEqual(r.slice(0, 4), ['knocking on a door', ...ALWAYS_NOT]);
  assert.equal(r.length, 4 + COMMON.length, 'no common sound shares a word with "a door slamming"');
  assert.ok(!rivalsFor(['an old car horn']).includes('a car horn'), 'a common sound that names the request is left out');
  assert.ok(!rivalsFor(['rain on a window']).includes('rain falling'));
  assert.ok(!rivalsFor(['music']).includes('music'), 'a request that is a rival is not scored against itself');
  assert.equal(new Set(rivalsFor(['a coin'], ['music', 'keys'])).size, rivalsFor(['a coin'], ['music', 'keys']).length, 'no label twice');
});

test('a match needs half the score on the request and a request line above every rival', () => {
  assert.equal(verdict([0.6, 0.3, 0.1], 1).result, 'match');
  assert.equal(verdict([0.3, 0.3, 0.4], 2).result, 'unsure', '0.6 on the request, but a rival is above both lines');
  assert.equal(verdict([0.3, 0.7], 1).result, 'unsure');
  assert.equal(verdict([0.1, 0.9], 1).result, 'no');
  assert.equal(verdict([0.1, 0.9], 1).top, 1);
  assert.ok(Math.abs(verdict([0.3, 0.25, 0.45], 2).score - 0.55) < 1e-9, 'the score is the sum over the request lines');
});

test('folders are searched for sound files in a stable order, leaving out hidden ones and other files', () => {
  const lib = join(dir, 'lib');
  mkdirSync(join(lib, 'b'), { recursive: true }); mkdirSync(join(lib, '.cache'), { recursive: true });
  for (const f of ['b/2.MP3', 'a.wav', 'notes.txt', '.cache/x.wav', 'c.flac', 'd.aiff', 'e.aif']) writeFileSync(join(lib, f), '');
  assert.deepEqual(audioFiles([lib]).map(f => f.slice(lib.length + 1).replaceAll('\\', '/')), ['a.wav', 'b/2.MP3', 'c.flac']);
  assert.throws(() => audioFiles([join(lib, 'notes.txt')]), /notes\.txt: not a sound file/);
  assert.throws(() => audioFiles([join(lib, 'gone.wav')]), /gone\.wav: not found/);
  assert.throws(() => audioFiles([join(lib, 'd.aiff')]), /not a sound file/, 'Chrome cannot decode AIFF');
});

test('the count line adds up to the files read, with silent and broken files in it', () => {
  const of = rs => rs.map(result => ({ result }));
  assert.equal(tally(of(['match', 'match', 'match', 'no', 'no', 'no', 'no', 'no', 'no', 'error'])), '3 match, 0 unsure, 6 no, 1 error of 10');
  assert.equal(tally(of(['match', 'silent', 'unsure'])), '1 match, 1 unsure, 0 no, 1 silent of 3');
  assert.equal(tally(of(['no'])), '0 match, 0 unsure, 1 no of 1');
});

test('CLAP passes a beep as a beep and does not pass noise as a dog barking', { skip: !process.env.MOTLAB_MODEL_TESTS && 'set MOTLAB_MODEL_TESTS=1 to download and run the model', timeout: 600000 }, async () => {
  const beep = join(dir, 'beep.wav'), noise = join(dir, 'noise.wav');
  const ff = args => assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]).status, 0);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.4', '-af', 'apad=pad_dur=0.6', '-ar', '48000', beep]);
  ff(['-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=2:amplitude=0.3', '-ar', '48000', noise]);
  const yes = await checkSounds([beep], { want: ['an electronic beep'] });
  assert.equal(yes.sounds[0].result, 'match', JSON.stringify(yes.sounds[0]));
  const no = await checkSounds([noise], { want: ['a dog barking'] });
  assert.equal(no.sounds[0].result, 'no', JSON.stringify(no.sounds[0]));
});
