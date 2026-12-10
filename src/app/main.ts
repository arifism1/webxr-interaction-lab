// Entry: the game (default), the engineering lab (?lab) or the render-budget page (?bench=perf).
const params = new URLSearchParams(location.search);
if (params.get('bench') === 'perf') {
  document.body.classList.add('mode-bench');
  import('./perf.ts').then((m) => m.runPerf(params));
} else if (params.has('lab')) {
  document.body.classList.add('mode-lab');
  import('./lab.ts').then((m) => m.runLab());
} else {
  document.body.classList.add('mode-game');
  import('../game/game.ts').then((m) => m.runGame());
}
