// DOM screens for desktop (and the 2D page around an XR session): loading, title + menu panels,
// in-round HUD, countdown, pause, results, toasts and the engineering overlay.

import type { Settings, BestEntry, Mode } from './settings.ts';
import { ACHIEVEMENTS } from '../sim/gallery/achievements.ts';
import type { RoundResult } from '../sim/gallery/rules.ts';

export type ScreenName = 'loading' | 'title' | 'play';

const html = `
<div id="loading" class="screen on">
  <div class="wrap">
    <div class="logo"><span class="a">KNOCKDOWN</span><span class="b">ALLEY</span></div>
    <div class="bar"><i id="ld-bar"></i></div>
    <div class="status" id="ld-status">warming up the neon…</div>
  </div>
</div>
<div id="title" class="screen">
  <div class="center">
    <div class="logo-backdrop"></div>
    <div class="logo"><span class="a">KNOCKDOWN</span><span class="b">ALLEY</span></div>
    <div class="tag">a neon arcade throwing gallery · VR first, desktop ready</div>
  </div>
  <div class="menu">
    <div class="row">
      <button class="btn big" id="b-play">Click to play</button>
      <button class="btn big rush" id="b-rush">Rush mode</button>
    </div>
    <div class="row">
      <button class="btn vr" id="b-vr">Enter VR</button>
      <button class="btn" id="b-tut">Tutorial</button>
      <button class="btn" id="b-how">How to play</button>
      <button class="btn" id="b-set">Settings</button>
      <button class="btn" id="b-best">Top 10</button>
      <button class="btn" id="b-ach">Achievements</button>
      <button class="btn" id="b-cred">Credits</button>
    </div>
    <div class="hint" id="t-hint"></div>
  </div>
</div>
<div id="play" class="screen">
  <div class="top">
    <div class="stat"><small>SCORE</small><span id="h-score">0</span></div>
    <div class="stat time" id="h-time-wrap"><small>TIME</small><span id="h-time">60</span></div>
    <div class="stat combo"><small>COMBO</small><span class="mult" id="h-mult">x1</span></div>
  </div>
  <div class="hot" id="h-hot"></div>
  <div class="cross" id="h-cross"></div>
  <div class="power" id="h-power"><i></i></div>
  <div class="prompt" id="h-prompt"></div>
  <div class="station" id="h-station"></div>
  <div class="big-center" id="h-big"></div>
  <div class="touchbar">
    <button class="btn" id="t-prev">◀</button>
    <button class="btn" id="t-pause">❚❚</button>
    <button class="btn" id="t-next">▶</button>
  </div>
</div>
<div class="toast" id="toast"></div>
<div id="eng"></div>
<div class="modal" id="m-how"><div class="card">
  <h2>How to play</h2>
  <p>60 seconds, three stations. Knock every can off the shelf, smash the bottles, flip the ducks (centre hits score double) and ring the far bell for a bonus. Clearing a whole station pays extra. Consecutive scoring throws build your multiplier up to x5; a miss resets it.</p>
  <p><b>Rush mode:</b> a 30-second clock that every hit extends (the bell adds 4 s). One station is HOT and pays double; it moves every 8 seconds. Keep the clock alive.</p>
  <div class="grid2">
    <span class="key">Desktop</span><span>Look with the mouse. <b>Hold left mouse</b> to pick up a ball, <b>flick the mouse up</b> and release to throw. Flick faster to throw harder.</span>
    <span class="key">1 2 3 · Q / E</span><span>Jump between stations (Cans, Bottles, Ducks)</span>
    <span class="key">Gamepad</span><span>Right stick looks, hold RT to grab and charge, release to throw. LB/RB stations, Start pauses.</span>
    <span class="key">Touch</span><span>Drag to look. Touch the lower screen to take a ball, swipe up and lift to throw. ◀ ▶ switch stations.</span>
    <span class="key">Esc · P</span><span>Pause · <span class="key">M</span> mute · <span class="key">F1</span> or <span class="key">\`</span> engineering overlay</span>
    <span class="key">VR</span><span>Grip or trigger to grab a ball from the tray (or point at it), swing and let go to throw. Left stick: teleport. Right stick: snap turn.</span>
  </div>
  <div class="actions"><button class="btn" data-close>Got it</button></div>
</div></div>
<div class="modal" id="m-set"><div class="card">
  <h2>Settings</h2>
  <div class="set">
    <label>Master volume</label><input type="range" min="0" max="1" step="0.05" data-k="master" />
    <label>Music</label><input type="range" min="0" max="1" step="0.05" data-k="music" />
    <label>Sound effects</label><input type="range" min="0" max="1" step="0.05" data-k="sfx" />
    <label>Trajectory hint (desktop)</label><input type="checkbox" data-k="hint" />
    <label>Screen shake (desktop)</label><input type="checkbox" data-k="shake" />
    <label>Comfort vignette (VR smooth move)</label><input type="checkbox" data-k="vignette" />
    <label>Snap turning (VR)</label><input type="checkbox" data-k="snapTurn" />
    <label>Engineering overlay</label><input type="checkbox" data-k="overlay" />
  </div>
  <div class="actions"><button class="btn" data-close>Done</button></div>
</div></div>
<div class="modal" id="m-ach"><div class="card">
  <h2>Achievements</h2>
  <div id="ach-body"></div>
  <div class="actions"><button class="btn" data-close>Close</button></div>
</div></div>
<div class="modal" id="m-cred"><div class="card">
  <h2>Credits</h2>
  <p><b>Knockdown Alley</b>: design, code, art and audio are original to this project. Every model and texture is procedural (three.js geometry and canvas drawing); every sound and the music loop are synthesized live with the Web Audio API. No third-party art, fonts or samples are used.</p>
  <div class="grid2">
    <span class="key">three.js</span><span>rendering and WebXR (MIT licence)</span>
    <span class="key">cannon-es</span><span>physics (MIT licence)</span>
    <span class="key">Vite</span><span>build (MIT licence)</span>
    <span class="key">Fonts</span><span>system font stacks</span>
  </div>
  <p class="hint">Throw velocity uses the quad-3 estimator and locomotion uses the comfort defaults chosen by this repo's seeded benchmarks.</p>
  <div class="actions"><button class="btn" data-close>Close</button></div>
</div></div>
<div class="modal" id="m-best"><div class="card">
  <h2>Top 10</h2>
  <div class="tabs"><button class="btn tab" data-mode="classic">Classic</button><button class="btn tab" data-mode="rush">Rush</button></div>
  <div id="best-body"></div>
  <div class="actions"><button class="btn" data-close>Close</button></div>
</div></div>
<div class="modal" id="m-pause"><div class="card">
  <h2>Paused</h2>
  <div class="actions">
    <button class="btn big" id="p-resume">Resume</button>
  </div>
  <div class="actions">
    <button class="btn" id="p-restart">Restart</button>
    <button class="btn" id="p-set">Settings</button>
    <button class="btn" id="p-quit">Quit to title</button>
  </div>
</div></div>
<div class="modal" id="m-res"><div class="card">
  <h2>Time!</h2>
  <div class="stars" id="r-stars"><span>★</span><span>★</span><span>★</span></div>
  <div class="score-big" id="r-score">0</div>
  <div class="newbest" id="r-new" hidden>NEW BEST!</div>
  <div class="prize" id="r-prize"></div>
  <div class="initials" id="r-init" hidden>
    <span>Top 10! Your initials</span>
    <input id="r-init-in" maxlength="3" autocomplete="off" spellcheck="false" />
    <button class="btn" id="r-init-save">Save</button>
  </div>
  <div class="ach-new" id="r-ach"></div>
  <div class="res-grid">
    <div><b id="r-acc">0%</b><span>accuracy</span></div>
    <div><b id="r-combo">0</b><span>best combo</span></div>
    <div><b id="r-throws">0</b><span>throws</span></div>
    <div><b id="r-cans">0</b><span>cans · bottles</span></div>
    <div><b id="r-ducks">0</b><span>ducks (centre)</span></div>
    <div><b id="r-bell">0</b><span>bells</span></div>
  </div>
  <div class="actions"><button class="btn big" id="r-again">Play again</button><button class="btn" id="r-menu">Menu</button></div>
</div></div>
`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export class UI {
  private toastTimer = 0;
  private bigTimer = 0;
  constructor() {
    $('ui').innerHTML = html;
    document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => this.closeModals()));
  }

  screen(name: ScreenName): void {
    for (const s of ['loading', 'title', 'play']) $(s).classList.toggle('on', s === name);
  }

  progress(frac: number, status: string): void {
    $('ld-bar').style.width = `${Math.round(frac * 100)}%`;
    $('ld-status').textContent = status;
  }

  modal(id: 'm-how' | 'm-set' | 'm-best' | 'm-pause' | 'm-res' | 'm-cred' | 'm-ach', on = true): void {
    $(id).classList.toggle('on', on);
  }

  closeModals(except?: string): void {
    document.querySelectorAll('.modal').forEach((m) => { if (m.id !== except) m.classList.remove('on'); });
  }

  anyModal(): boolean {
    return document.querySelector('.modal.on') !== null;
  }

  on(id: string, fn: () => void): void {
    $(id).addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  }

  bindSettings(s: Settings, changed: (s: Settings) => void): void {
    document.querySelectorAll<HTMLInputElement>('#m-set [data-k]').forEach((el) => {
      const k = el.dataset.k as keyof Settings;
      if (el.type === 'checkbox') el.checked = Boolean(s[k]);
      else el.value = String(s[k]);
      el.addEventListener('input', () => {
        (s as unknown as Record<string, unknown>)[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
        changed(s);
      });
    });
  }

  syncSetting(k: keyof Settings, v: boolean): void {
    const el = document.querySelector<HTMLInputElement>(`#m-set [data-k="${k}"]`);
    if (el) el.checked = v;
  }

  titleHint(text: string): void {
    $('t-hint').textContent = text;
  }

  bests(list: BestEntry[], mode: Mode, highlight = -1): void {
    document.querySelectorAll<HTMLElement>('#m-best .tab').forEach((t) => t.classList.toggle('on', t.dataset.mode === mode));
    $('best-body').innerHTML = list.length
      ? `<table class="best"><tr><th>#</th><th>name</th><th>score</th><th>stars</th><th>acc</th><th>combo</th><th>date</th></tr>${list
          .map((e, i) => `<tr class="${e.id === highlight ? 'me' : ''}"><td>${i + 1}</td><td>${(e.initials ?? '---').replace(/[<>&]/g, '')}</td><td>${e.score.toLocaleString()}</td><td>${'★'.repeat(e.stars)}${'☆'.repeat(3 - e.stars)}</td><td>${Math.round(e.accuracy * 100)}%</td><td>${e.bestCombo}</td><td>${e.date}</td></tr>`)
          .join('')}</table>`
      : `<p class="hint">No ${mode} scores yet. Go knock something down.</p>`;
  }

  achievements(unlocked: Set<string>): void {
    $('ach-body').innerHTML = `<div class="achs">${ACHIEVEMENTS.map((a) => `<div class="ach ${unlocked.has(a.id) ? 'got' : ''}"><b>${unlocked.has(a.id) ? '🏆' : '🔒'} ${a.name}</b><span>${a.desc}</span></div>`).join('')}</div><p class="hint">${unlocked.size} / ${ACHIEVEMENTS.length} unlocked</p>`;
  }

  initials(show: boolean, value = ''): void {
    $('r-init').hidden = !show;
    ($('r-init-in') as HTMLInputElement).value = value;
  }

  initialsValue(): string {
    return (($('r-init-in') as HTMLInputElement).value || '---').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || '---';
  }

  newAchievements(names: string[]): void {
    $('r-ach').textContent = names.length ? `🏆 Unlocked: ${names.join(' · ')}` : '';
  }

  hot(text: string): void {
    const el = $('h-hot');
    if (el.textContent !== text) el.textContent = text;
  }

  hud(score: number, timeLeft: number, mult: number): void {
    $('h-score').textContent = score.toLocaleString();
    $('h-time').textContent = String(Math.ceil(timeLeft));
    $('h-time-wrap').classList.toggle('warn', timeLeft <= 10 && timeLeft > 0);
    const m = $('h-mult');
    const txt = `x${mult}`;
    if (m.textContent !== txt) { m.textContent = txt; m.classList.add('bump'); setTimeout(() => m.classList.remove('bump'), 150); }
  }

  prompt(text: string): void {
    const el = $('h-prompt');
    if (el.textContent !== text) el.textContent = text;
  }

  station(text: string): void {
    $('h-station').textContent = text;
  }

  power(frac: number | null): void {
    const el = $('h-power');
    el.classList.toggle('on', frac !== null);
    (el.firstElementChild as HTMLElement).style.height = `${Math.round(Math.min(1, frac ?? 0) * 100)}%`;
  }

  crosshair(on: boolean): void {
    $('h-cross').style.display = on ? '' : 'none';
  }

  big(text: string, secs = 0.8): void {
    const el = $('h-big');
    el.textContent = text;
    el.classList.remove('anim');
    void el.offsetWidth;
    el.classList.add('anim');
    clearTimeout(this.bigTimer);
    this.bigTimer = window.setTimeout(() => { el.textContent = ''; }, secs * 1000);
  }

  toast(text: string, secs = 3): void {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('on'), secs * 1000);
  }

  results(r: RoundResult, newBest: boolean, onStar: (i: number) => void): void {
    $('r-score').textContent = r.score.toLocaleString();
    $('r-acc').textContent = `${Math.round(r.accuracy * 100)}%`;
    $('r-combo').textContent = String(r.bestCombo);
    $('r-throws').textContent = String(r.throws);
    $('r-cans').textContent = `${r.hits.can} · ${r.hits.bottle}`;
    $('r-ducks').textContent = `${r.hits.target + r.hits.bullseye} (${r.hits.bullseye})`;
    $('r-bell').textContent = String(r.hits.bell);
    $('r-new').hidden = !newBest;
    $('r-prize').textContent = ['No prize this time. One more go?', 'You win: a rubber duck keychain!', 'You win: a medium plush bear!', 'You win: the GIANT plush bear!'][r.stars];
    const stars = [...$('r-stars').children] as HTMLElement[];
    stars.forEach((s) => s.classList.remove('on'));
    for (let i = 0; i < r.stars; i++) setTimeout(() => { stars[i].classList.add('on'); onStar(i); }, 450 + i * 380);
    this.modal('m-res');
  }

  eng(on: boolean): HTMLElement {
    const el = $('eng');
    el.classList.toggle('on', on);
    return el;
  }
}
