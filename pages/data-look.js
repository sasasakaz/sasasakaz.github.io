// =====================================================================
// data-look.html 用のJS。このページ専用の部分（入力欄・2つのグラフパネル・details・サンプル）だけを書く。
// Pyodide・数値のパース・エラー表示は tool-common.js（ToolCommon）が担当する。
//
// 【仕組み】
//  - 入力は x と y の2欄（#data-x / #data-y）と、それぞれのラベル欄（#label-x / #label-y。初期値は x / y で、書き換えなくても実行できる）。classical-means と同じ入力形式。
//    ボタンは Sample（独立2群 / x→y）・x と y の入れ替え・Reset All の4つ。
//  - グラフのパネルが2つ（a / b）。パネルごとに「視点（独立2群 / x→y）→ グラフ → Run」を持ち、独立して実行する。
//    独立2群は、片方（y など）が空欄でも1群だけで実行できる。x→y は x と y が同じ件数のペアで必要。
//      視点を切り替える -> グラフのラジオの中身が入れ替わり、描いていたグラフは消える（Run で描き直す）
//      Run              -> 入力を確認して描く。グラフの下の要約統計量・相関と回帰も更新する（グラフが描けないときも更新する）
//      Run のあとにグラフのラジオを変える -> そのときの入力欄のデータで描き直す（Run と同じ入力チェックをする。要約統計量・相関と回帰は更新しない）
//    データは描くたびに入力欄から読み直す。パネルにデータを保存しておくことはしない（入力欄を直したあとに、古いデータで描かないため）。
//  - 計算と描画は data-look-py.js の Python（draw_chart / summarize / fit_distributions）がPyodide上で行い、
//    SVG・表（HTML）を JSON で返す。ここで下記idの要素に入れる。
//      #chart-a / #chart-b                 パネルのグラフ
//      #summary-table / #corr-table        要約統計量、相関と回帰（x と y の件数が同じときだけ）。グラフの下に置く。グラフの Run で更新する（説明は #table-help の details）
//      #fit-table-x / #fit-table-y         分布の当てはめ（details の中。専用の Run で別に実行。重い計算）
//  - これらのidは data-look.html と page-common.css に対応する。id を変えるときは html / css / このファイル（と py.js の戻り値）を同時に直す。
//  - 古い結果の表示: 結果を作った時点の入力（x / y の欄の文字とラベル。resultKey）を覚えておき、いまの入力と食い違った結果は薄く表示する（.is-stale）。
//    入力を元に戻せば、また濃くなる。結果は2つのまとまりに分け、説明の文もまとまりごとに出す。
//      graph: グラフ A / グラフ B / 要約統計量・相関と回帰（グラフの Run で更新される）-> 上部の #stale-notice
//      fit  : 分布の当てはめ（専用の Run で更新する。details の中）               -> #fit-stale-notice と、details の見出しの目印 #fit-stale-badge
//    説明の文は短く、2か所とも同じ文（STALE_TEXT）。RESULT_BLOCKS が、結果ごとの名前・まとまり・薄くする要素の id・入力のどの欄に依存するか。
//  - 状態メッセージは、共通の #running-message などではなく、パネルごと・当てはめごとに持つ（#status-a / #status-b / #fit-status）。
//    入力の不備だけは、共通の #error-message（ToolCommon.showInputError / clearInputError）に出す。
// =====================================================================
const MAX_VALUES = 10000;   // 1欄あたりの件数の上限（classical-means と同じ）
const PANELS = ['a', 'b'];
const DEFAULT_LABELS = { x: 'x', y: 'y' };
const SAMPLE_CONFIRM_TEXT = '入力データをサンプルデータで置き換えます。よろしいですか？';

// グラフのラジオ（[値, 表示名]）。値は data-look-py.js の INDEP_DRAWERS / XY_DRAWERS のキーと対応する。先頭が初期値
const CHARTS = {
  indep: [
    ['hist', 'ヒストグラム (%)'], ['kde', 'KDE + rug'], ['ecdf', 'ECDF'], ['box', '箱ひげ'],
    ['strip', 'ストリップ'], ['violin', 'バイオリン'], ['meanci', '平均 + 95%CI'],
  ],
  xy: [['scatter', '散布図'], ['regress', '散布図 + 回帰'], ['resid', '残差プロット']],
};

// 視点ごとの、グラフの初期値（ここにないものは、CHARTS の先頭）。B の独立2群は KDE + rug（データを入れて Run するだけで、分布が見えるように）、x→y は散布図 + 回帰
const DEFAULT_CHART = { b: { indep: 'kde', xy: 'regress' } };

// サンプル（independent: 独立2群 / xy: 相関のあるペア）。data_look.ipynb の設定（平均460・SD70・n=140 と 平均480・SD95・n=120）
const SAMPLES = {
  indep: {
    x: '494.8, 450.3, 505.3, 566.6, 443.6, 443.6, 570.5, 513.7, 427.1, 498.0, 427.6, 427.4, 476.9, 326.1, 339.3, 420.6, 389.1, 482.0, 396.4, 361.1, 562.6, 444.2, 464.7, 360.3, 421.9, 467.8, 379.4, 486.3, 418.0, 439.6, 417.9, 589.7, 459.1, 386.0, 517.6, 374.5, 474.6, 322.8, 367.0, 473.8, 511.7, 472.0, 451.9, 438.9, 356.5, 409.6, 427.8, 534.0, 484.1, 336.6, 482.7, 433.0, 412.6, 502.8, 532.2, 525.2, 401.3, 438.4, 483.2, 528.3, 426.5, 447.0, 382.6, 376.3, 516.9, 554.9, 455.0, 530.2, 485.3, 414.8, 485.3, 567.7, 457.5, 569.5, 276.6, 517.5, 466.1, 439.1, 466.4, 320.9, 444.6, 485.0, 563.5, 423.7, 403.4, 424.9, 524.1, 483.0, 422.9, 495.9, 466.8, 527.8, 410.9, 437.1, 432.6, 357.6, 480.7, 478.3, 460.4, 443.6, 360.9, 430.6, 436.0, 403.8, 448.7, 488.3, 592.0, 472.2, 478.0, 454.8, 325.7, 458.1, 464.2, 632.4, 446.5, 481.1, 457.6, 378.2, 540.0, 512.6, 515.4, 396.3, 558.2, 361.9, 501.1, 613.3, 390.7, 420.4, 467.0, 424.8, 351.5, 464.8, 385.6, 493.2, 395.6, 568.5, 405.2, 437.5, 516.9, 373.8',
    y: '501.6, 604.2, 327.3, 497.5, 504.7, 554.3, 362.5, 354.6, 529.6, 508.2, 503.8, 512.9, 415.4, 502.1, 507.8, 412.1, 657.2, 525.0, 366.8, 542.4, 387.4, 554.8, 590.1, 402.0, 571.5, 519.2, 558.1, 660.2, 456.7, 408.4, 395.5, 402.5, 472.7, 512.4, 506.3, 558.6, 481.2, 618.1, 454.9, 738.4, 539.4, 398.6, 378.3, 525.8, 458.8, 547.8, 525.0, 473.1, 399.6, 336.1, 437.6, 561.4, 500.3, 361.7, 496.5, 516.6, 396.0, 494.6, 485.5, 371.4, 514.0, 533.3, 582.9, 580.1, 349.1, 390.9, 528.9, 528.8, 528.9, 846.0, 534.2, 587.9, 570.6, 541.9, 450.0, 552.1, 406.6, 457.5, 433.9, 487.8, 699.9, 302.6, 545.2, 326.8, 435.2, 583.5, 486.1, 377.6, 412.0, 544.6, 410.6, 500.6, 484.3, 418.1, 683.7, 540.2, 287.6, 497.7, 417.1, 561.0, 404.7, 469.1, 528.0, 562.2, 366.0, 448.2, 434.9, 417.9, 647.7, 518.5, 360.2, 567.2, 681.6, 578.1, 335.7, 434.0, 600.4, 412.8, 522.2, 553.6',
    lx: 'Group_1', ly: 'Group_2',
  },
  xy: {
    x: '66.2, 43.9, 44.7, 39.3, 58.7, 27.0, 67.4, 42.4, 53.2, 47.5, 64.6, 29.4, 46.8, 46.2, 61.3, 39.0, 48.3, 41.2, 50.4, 55.8, 39.0, 61.4, 59.0, 55.0, 59.0, 43.2, 48.8, 40.6, 47.3, 55.3',
    y: '138.8, 103.1, 100.2, 88.1, 125.6, 78.4, 134.6, 109.8, 150.7, 126.6, 143.4, 69.6, 103.0, 138.5, 141.1, 90.6, 119.8, 135.7, 122.5, 139.7, 104.7, 135.2, 119.1, 123.8, 133.1, 116.6, 130.4, 117.0, 119.4, 142.8',
    lx: '広告費', ly: '売上',
  },
};

ToolCommon.configurePyodide({
  packages: ['numpy', 'scipy', 'matplotlib'],
  sources: [TOOL_COMMON_PY, DATA_LOOK_PY],
});

const $ = (id) => document.getElementById(id);
const labelOf = (key) => $(`label-${key}`).value.trim() || DEFAULT_LABELS[key];
const quote = (token) => `「${token.length > 12 ? `${token.slice(0, 12)}…` : token}」`;

let busy = false;
let fitParts = ['x', 'y'];   // 分布の当てはめを最後に実行したときの対象（x / y / 両方）。古いかの判定に使う

// 結果ごとの名前・まとまり（graph / fit）・薄くする要素の id・入力のどの欄（x / y）に依存するか。作った結果がなければ薄くしない
const RESULT_BLOCKS = {
  a: { group: 'graph', label: 'グラフ A', ids: ['chart-a'], parts: () => ['x', 'y'] },
  b: { group: 'graph', label: 'グラフ B', ids: ['chart-b'], parts: () => ['x', 'y'] },
  summary: { group: 'graph', label: '要約統計量・相関と回帰', ids: ['summary-table', 'corr-note', 'corr-table'], parts: () => ['x', 'y'] },
  fit: { group: 'fit', label: '分布の当てはめ', ids: ['fit-heading-x', 'fit-table-x', 'fit-skipped-x', 'fit-heading-y', 'fit-table-y', 'fit-skipped-y'], parts: () => fitParts },
};
// 結果を作ったときの入力（snapshot）。まだ結果がなければ null
const resultKey = { a: null, b: null, summary: null, fit: null };
const ran = { a: false, b: false };   // そのパネルで、いまの視点のまま Run を押したか。押していれば、グラフのラジオを変えたときに描き直す

// ---------------------------------------------------------------------
// 入力欄
// ---------------------------------------------------------------------

/** x と y の入力を数値にする。読めない部分・件数超過があれば error（入力欄の下の共通エラー欄に出す文） */
function readInput() {
  const values = {};
  for (const key of ['x', 'y']) {
    const { values: vs, invalid } = ToolCommon.parseNumbers($(`data-${key}`).value);
    if (invalid.length) {
      return { error: `${labelOf(key)} の入力に数値として解釈できない部分があります: ${quote(invalid[0])}` };
    }
    if (vs.length > MAX_VALUES) {
      return { error: `${labelOf(key)} の入力は${MAX_VALUES.toLocaleString()}件までです（${vs.length.toLocaleString()}件入力されています）。` };
    }
    values[key] = vs;
  }
  // key: 結果を作った時点から入力が変わったかの判定に使う（updateStale）
  return { xs: values.x, ys: values.y, lx: labelOf('x'), ly: labelOf('y'), key: snapshot() };
}

/** いまの入力（x と y の欄の文字とラベル）。結果を作った時点の分を覚えておき、あとで isChanged で見比べる */
function snapshot() {
  const snap = {};
  for (const k of ['x', 'y']) snap[k] = { text: $(`data-${k}`).value, label: labelOf(k) };
  return snap;
}

/** 結果を作った時点（snap）から、parts の欄の文字かラベルが変わったか */
function isChanged(snap, parts) {
  return parts.some((k) => snap[k].text !== $(`data-${k}`).value || snap[k].label !== labelOf(k));
}

const STALE_TEXT = '入力データが変更されました。薄い表示箇所は「変更前」のデータです。🚀 で更新できます。';

/** 入力を変えたあとも残っている古い結果を薄くして、説明の文をまとまりごとに出す（入力を元に戻せば、また濃くなる） */
function updateStale() {
  const stale = { graph: false, fit: false };
  for (const block of Object.values(RESULT_BLOCKS)) {
    const name = Object.keys(RESULT_BLOCKS).find((n) => RESULT_BLOCKS[n] === block);
    const isStale = resultKey[name] !== null && isChanged(resultKey[name], block.parts());
    for (const id of block.ids) $(id).classList.toggle('is-stale', isStale);
    if (isStale) stale[block.group] = true;
  }
  $('stale-notice').hidden = !stale.graph;
  $('stale-notice-text').textContent = stale.graph ? STALE_TEXT : '';
  $('fit-stale-notice').hidden = !stale.fit;
  $('fit-stale-badge').hidden = !stale.fit;
  $('fit-stale-notice-text').textContent = stale.fit ? STALE_TEXT : '';
}

function describe(values) {
  const count = values.length;
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / count;
  let sumSq = 0;
  for (const v of values) sumSq += (v - mean) ** 2;
  // Std は標本標準偏差（n で割る・biased）
  return { count, mean, stdBiased: Math.sqrt(sumSq / count) };
}

/** 確認表・ラベル表示・Run ボタンの有効/無効・入力エラーを、いまの入力に合わせる */
function refresh() {
  const data = readInput();
  for (const tr of document.querySelectorAll('#confirmation-table tbody tr')) {
    const key = tr.dataset.var;
    tr.querySelector('th').textContent = labelOf(key);
    const values = data.error ? [] : data[`${key}s`];
    const texts = values.length > 0
      ? (({ count, mean, stdBiased }) => [count.toLocaleString(), mean.toFixed(2), stdBiased.toFixed(2)])(describe(values))
      : ['', '', ''];
    tr.querySelectorAll('td').forEach((cell, i) => { cell.textContent = texts[i]; });
    $(`clear-data-${key}`).hidden = $(`data-${key}`).value.trim() === '';
    $(`fit-label-${key}`).textContent = labelOf(key);
  }
  const empty = !data.error && data.xs.length === 0 && data.ys.length === 0;
  for (const p of PANELS) $(`run-${p}`).disabled = busy || Boolean(data.error) || empty;
  $('fit-run').disabled = busy || Boolean(data.error) || empty;
  if (data.error) ToolCommon.showInputError(data.error); else ToolCommon.clearInputError();
  updateStale();
}

// ---------------------------------------------------------------------
// パネル（a / b）
// ---------------------------------------------------------------------
const viewOf = (p) => document.querySelector(`input[name="view-${p}"]:checked`).value;
const chartOf = (p) => document.querySelector(`input[name="chart-${p}"]:checked`).value;

/** 視点に合わせて、グラフのラジオを作り直す（初期値を選ぶ。DEFAULT_CHART） */
function buildChartOptions(p) {
  const box = $(`chart-options-${p}`);
  box.replaceChildren();
  const initial = DEFAULT_CHART[p]?.[viewOf(p)] ?? CHARTS[viewOf(p)][0][0];
  CHARTS[viewOf(p)].forEach(([value, text]) => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = `chart-${p}`;
    radio.value = value;
    radio.checked = value === initial;
    radio.addEventListener('change', () => redraw(p));
    label.append(radio, ` ${text}`);
    box.appendChild(label);
  });
}

/** 状態メッセージ（実行中 / エラー）の共通の表示。state: 'idle'（非表示）/ 'running' / 'error' */
function setBoxStatus(boxId, state, text = '') {
  const box = $(boxId);
  box.replaceChildren();
  box.hidden = state === 'idle';
  box.className = state === 'running' ? 'mdc-warn-box running-message' : 'mdc-alert-box';
  if (state === 'idle') return;
  if (state === 'running') {
    const spinner = document.createElement('span');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');
    box.appendChild(spinner);
  }
  const message = document.createElement('p');
  message.textContent = text;
  box.appendChild(message);
}

const setPanelStatus = (p, state, text) => setBoxStatus(`status-${p}`, state, text);
const setFitStatus = (state, text) => setBoxStatus('fit-status', state, text);

function clearChart(p) {
  $(`chart-${p}`).replaceChildren();
  resultKey[p] = null;
  updateStale();
  // $(`hint-${p}`).hidden = false;
}

/** 視点を切り替えたとき: グラフのラジオを入れ替えて、描いていたグラフを消す（Run で描き直す） */
function onViewChange(p) {
  buildChartOptions(p);
  ran[p] = false;
  clearChart(p);
  setPanelStatus(p, 'idle');
}

/** 視点ごとの入力チェック（問題があればその文、なければ null） */
function validate(view, data) {
  const nx = data.xs.length;
  const ny = data.ys.length;
  if (view === 'indep') {
    // 片方が空欄でもよい（1群だけで見る）。入っている群は2件以上が必要
    if (nx === 0 && ny === 0) return 'データを入力してください。';
    if (nx === 1) return `${data.lx} は2件以上のデータが必要です（使わない場合は空欄にしてください）。`;
    if (ny === 1) return `${data.ly} は2件以上のデータが必要です（使わない場合は空欄にしてください）。`;
    return null;
  }
  if (nx !== ny) {
    return `x→y では x と y の件数が同じである必要があります（${data.lx}: ${nx.toLocaleString()}件, ${data.ly}: ${ny.toLocaleString()}件）。ペアが崩れるため、切り詰めはしません。`;
  }
  if (nx < 3) return 'x→y では3件以上のペアが必要です。';
  return null;
}

/** 実行中の共通の流れ: Run ボタンを無効 → 「描画中」表示 → work() → 非表示。失敗時はパネルにエラー表示 */
async function withBusy(p, runningText, work) {
  busy = true;
  refresh();
  setPanelStatus(p, 'running', runningText);
  try {
    await work();
    setPanelStatus(p, 'idle');
  } catch (e) {
    console.error(e);
    clearChart(p);
    setPanelStatus(p, 'error', e instanceof ToolCommon.UserError ? e.message : `描画に失敗しました: ${e.message}`);
  } finally {
    busy = false;
    refresh();
  }
}

/** 入力 data を、視点 view・選ばれているグラフで描く */
async function draw(p, view, data) {
  const result = await ToolCommon.callPython('draw_chart', view, chartOf(p), data.xs, data.ys, data.lx, data.ly);
  if (result.error) throw new ToolCommon.UserError(result.error);
  $(`chart-${p}`).innerHTML = result.svg;
  resultKey[p] = data.key;
  // $(`hint-${p}`).hidden = true;
}

/**
 * グラフのラジオを変えたとき: Run 済みなら、いまの入力欄のデータで描き直す。
 * 入力欄を直したあとでも古いデータで描かないよう、Run と同じ入力チェックをして、通らなければグラフを消してエラーを出す。
 */
function redraw(p) {
  if (!ran[p] || busy) return;
  const data = readInput();
  if (data.error) {
    clearChart(p);
    return setPanelStatus(p, 'error', '入力欄に問題があるため、描けません（入力欄の下のエラーを確認してください）。');
  }
  const view = viewOf(p);
  const problem = validate(view, data);
  if (problem) {
    clearChart(p);
    return setPanelStatus(p, 'error', problem);
  }
  withBusy(p, '描画中...', () => draw(p, view, data));
}

/**
 * Run ボタン: 入力を確認して描く。グラフの下の要約統計量・相関と回帰も、いまの入力で更新する。
 * グラフが描けないとき（件数が違うなど）も、要約は更新してから、パネルにエラーを出す。
 */
async function runPanel(p) {
  const data = readInput();
  if (data.error) return;   // 入力エラーは共通のエラー欄に出ている
  ran[p] = true;
  const view = viewOf(p);
  const problem = validate(view, data);
  await withBusy(p, '描画中... 初回はPythonの準備で数秒かかります', async () => {
    let failure = problem ? new ToolCommon.UserError(problem) : null;
    if (!failure) {
      try {
        await draw(p, view, data);
      } catch (e) {
        failure = e;
      }
    }
    await updateSummary(data);
    if (failure) throw failure;   // withBusy がグラフを消して、パネルにエラーを出す
  });
}

// ---------------------------------------------------------------------
// 要約統計量・相関と回帰（グラフの下） / 分布の当てはめ（details）
// ---------------------------------------------------------------------
async function updateSummary(data) {
  const result = await ToolCommon.callPython('summarize', data.xs, data.ys, data.lx, data.ly);
  if (result.error) throw new ToolCommon.UserError(result.error);
  $('summary-table').innerHTML = result.summary;
  $('corr-table').innerHTML = result.corr;
  $('corr-note').textContent = result.corr_note;
  $('table-help').hidden = false;
  resultKey.summary = data.key;
}

function clearFitResults() {
  resultKey.fit = null;
  for (const key of ['x', 'y']) {
    $(`fit-table-${key}`).replaceChildren();
    $(`fit-heading-${key}`).hidden = true;
    $(`fit-skipped-${key}`).textContent = '';
  }
}

/** 分布の当てはめ（専用の Run）。対象に選んだ欄の、いまの入力で計算する */
async function runFit() {
  const data = readInput();
  if (data.error) return;
  const target = document.querySelector('input[name="fit-target"]:checked').value;   // x / y / both
  const jobs = [];
  if (target !== 'y') jobs.push({ key: 'x', name: data.lx, values: data.xs });
  if (target !== 'x') jobs.push({ key: 'y', name: data.ly, values: data.ys });
  // 「両方」のときは、空欄の側は飛ばす（1群だけ入力しているとき）
  if (target === 'both') jobs.splice(0, jobs.length, ...jobs.filter((j) => j.values.length > 0));
  if (jobs.length === 0) {
    clearFitResults();
    return setFitStatus('error', '対象のデータが入力されていません。');
  }
  const tooSmall = jobs.find((j) => j.values.length < 5);
  if (tooSmall) {
    clearFitResults();
    return setFitStatus('error', `${tooSmall.name} は5件以上のデータが必要です（${tooSmall.values.length}件）。`);
  }

  busy = true;
  refresh();
  clearFitResults();
  setFitStatus('running', '分布の当てはめを計算中... 数十秒かかることがあります');
  try {
    const result = await ToolCommon.callPython('fit_distributions', jobs.map((j) => j.name), jobs.map((j) => j.values));
    if (result.error) throw new ToolCommon.UserError(result.error);
    result.fits.forEach((fit, i) => {
      const key = jobs[i].key;
      $(`fit-heading-${key}`).textContent = `${fit.name}（N = ${fit.n.toLocaleString()}）`;
      $(`fit-heading-${key}`).hidden = false;
      $(`fit-table-${key}`).innerHTML = fit.table;
      $(`fit-skipped-${key}`).textContent = fit.skipped.length ? `当てはめできなかった分布: ${fit.skipped.join(', ')}` : '';
    });
    fitParts = jobs.map((j) => j.key);   // 実際に当てはめた欄だけを、古いかの判定の対象にする
    resultKey.fit = data.key;
    setFitStatus('idle');
  } catch (e) {
    console.error(e);
    setFitStatus('error', e instanceof ToolCommon.UserError ? e.message : `当てはめに失敗しました: ${e.message}`);
  } finally {
    busy = false;
    refresh();
  }
}

// ---------------------------------------------------------------------
// サンプル / Reset All
// ---------------------------------------------------------------------
function hasInput() {
  return ['x', 'y'].some((key) => $(`data-${key}`).value.trim() !== '');
}

function fillSample(name) {
  if (hasInput() && !window.confirm(SAMPLE_CONFIRM_TEXT)) return;
  const s = SAMPLES[name];
  $('data-x').value = s.x;
  $('data-y').value = s.y;
  $('label-x').value = s.lx;
  $('label-y').value = s.ly;
  refresh();
}

/** x と y のデータとラベルを入れ替える（グラフは Run で描き直す） */
function swapXY() {
  for (const field of ['data', 'label']) {
    const x = $(`${field}-x`);
    const y = $(`${field}-y`);
    [x.value, y.value] = [y.value, x.value];
  }
  refresh();
}

function resetAll() {
  window.scrollTo(0, 0);   // 画面の表示位置を左上に戻す
  for (const key of ['x', 'y']) {
    $(`data-${key}`).value = '';
    $(`label-${key}`).value = DEFAULT_LABELS[key];
  }
  for (const p of PANELS) {
    document.querySelector(`input[name="view-${p}"][value="indep"]`).checked = true;
    onViewChange(p);
  }
  $('summary-table').replaceChildren();
  $('corr-table').replaceChildren();
  $('corr-note').textContent = '';
  $('table-help').hidden = true;
  resultKey.summary = null;
  clearFitResults();
  setFitStatus('idle');
  document.querySelector('input[name="fit-target"][value="both"]').checked = true;
  refresh();
}

// ---------------------------------------------------------------------
// 初期化
// ---------------------------------------------------------------------
for (const key of ['x', 'y']) {
  $(`data-${key}`).addEventListener('input', refresh);
  $(`label-${key}`).addEventListener('input', refresh);
  $(`clear-data-${key}`).addEventListener('click', () => {
    $(`data-${key}`).value = '';
    refresh();
    $(`data-${key}`).focus();
  });
}
for (const p of PANELS) {
  document.querySelectorAll(`input[name="view-${p}"]`).forEach((radio) => radio.addEventListener('change', () => onViewChange(p)));
  $(`run-${p}`).addEventListener('click', () => runPanel(p));
  buildChartOptions(p);
}
$('fit-run').addEventListener('click', runFit);
$('sample-indep-button').addEventListener('click', () => fillSample('indep'));
$('sample-xy-button').addEventListener('click', () => fillSample('xy'));
$('swap-button').addEventListener('click', swapXY);
$('clear-button').addEventListener('click', resetAll);

refresh();

// 初回ロードに時間がかかるため、先に裏で読み込んでおく
ToolCommon.preloadPyodide();
