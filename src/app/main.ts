// Entry: the interactive lab, or the render-budget benchmark page when ?bench=perf.
const params = new URLSearchParams(location.search);
if (params.get('bench') === 'perf') {
  import('./perf.ts').then((m) => m.runPerf(params));
} else {
  import('./lab.ts').then((m) => m.runLab());
}
