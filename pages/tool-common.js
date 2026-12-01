// =====================================================================
// tool-common.js — ツール系ページ共通のJS（classical-means / classical-props / bayesian-props / bayesian-means）
//
// 【役割】 画面まわりの共通処理。計算とグラフ描画はPython（tool-common-py.js と ページ別の *-py.js）が
//         Pyodide上で行い、このファイルは「入力 → 実行 → 結果の表示」の流れを支える。
//   1. Pyodide の読み込みと Python 関数の呼び出し（getPyodide / callPython）
//   2. 状態メッセージの切り替え（setStatus / showInputError / clearInputError / execute）
//   3. 数値入力のパース（parseNumbers）
//   4. 入力欄: props型（分母・分子の2欄）と means型（群ごとの入力欄）、確認表の更新、サンプル / Clear
//   5. グラフのツールチップ（showTooltip / hideTooltip / attachPairChartTooltips）
//   6. 結果タブ（createResultTabs: 結果欄をタブで切り替える。目次・URLの #〜 からも該当タブを開く）
//   7. グラフ・表の出力ボタン（画像のコピー / PNG保存 / 表のコピー / CSV保存。ページ読み込み時に自動で付く）
//
// 【使い方】 各ページのJSは、先頭で configurePyodide() を呼び、createPropsInput() か createMeansInput() で
//         入力欄をつくり、実行ボタンの処理で execute() に「結果を取って画面に入れる処理」を渡す。
//         ページごとに違うもの（サンプルデータ・結果の描画・実行ボタンの処理）は、各ページのJSに書く。
//         bayesian-means は Pyodide ではなく Cloud Run のAPIを fetch するので、1.（Pyodide）は使わない。
//
// 【読み込み順】 HTML で、tool-common-py.js → ページ別 *-py.js → 本ファイル → ページ別JS の順に defer で読む。
//
// 【HTML側の前提】 id は下記（どのページも同じ）。
//   #initial-message / #running-message(+#running-message-text) / #completion-message / #error-message(+#error-message-text)
//   #run-button / #sample-button / #clear-button / #confirmation-table（tbody に5行）
//   <body> には最初に class="results-pending" を付ける（結果が出るまで #results / #page-toc / #btn-right を隠す。setStatus が外す）
//   props型: #denoms / #numers    means型: #group-inputs（中に .sample-buttons）、確認表の各 tr に data-group="A〜E"
//   結果タブ（使うページだけ）: .result-tabs[role=tablist] の中に、タブ用の button[role=tab]（aria-controls=パネルのid）。
//     パネルは [role=tabpanel]。最初に隠しておくパネルには hidden を付ける（最初に開くタブは aria-selected="true"）。
//     Clear で戻す先は、data-default を付けたタブ（なければ先頭のタブ）。タブは2つでも3つ以上でも動く。
// =====================================================================
const ToolCommon = (() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  /** 入力ミスなど、そのまま画面に出してよいエラー（throw すると、メッセージだけが表示される） */
  class UserError extends Error { }

  /** 実行中に Clear などで中止されたことを表す。execute() は、これを throw されたら何も表示せずに終わる（サーバー通信型のページ用） */
  class Cancelled extends Error { }

  const SAMPLE_CONFIRM_TEXT = '入力データをサンプルデータで置き換えます。よろしいですか？';

  // ===================================================================
  // 1. Pyodide
  // ===================================================================
  const PYODIDE_VERSION = 'v0.27.7';
  const PYODIDE_BASE = `https://cdn.jsdelivr.net/pyodide/${PYODIDE_VERSION}/full/`;
  let pyodideConfig = null;
  let pyodidePromise = null;

  /**
   * 読み込むPythonパッケージと、評価するPythonコードを登録する（ページのJSの先頭で1回呼ぶ）
   * @param {{packages: string[], sources: string[]}} config  sources は [TOOL_COMMON_PY, ページ別のPython] の順
   */
  function configurePyodide(config) {
    pyodideConfig = config;
  }

  function getPyodide() {
    if (pyodidePromise) return pyodidePromise;
    if (!pyodideConfig) return Promise.reject(new Error('configurePyodide() が呼ばれていません'));
    const { packages, sources } = pyodideConfig;
    pyodidePromise = (async () => {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = `${PYODIDE_BASE}pyodide.js`;
        s.onload = resolve;
        s.onerror = () => reject(new UserError('Pyodideの読み込みに失敗しました。ネットワーク環境などを確認してもう一度試してみてにゃん'));
        document.head.appendChild(s);
      });
      const pyodide = await loadPyodide({ indexURL: PYODIDE_BASE });
      await pyodide.loadPackage(packages);
      sources.forEach((source) => pyodide.runPython(source));
      return pyodide;
    })().catch((e) => {
      pyodidePromise = null;
      throw e;
    });
    return pyodidePromise;
  }

  /** 初回ロードに時間がかかるため、ページ表示時に裏で読み込みを始めておく */
  function preloadPyodide() {
    getPyodide().catch(console.error);
  }

  /** 次の描画が終わるまで待つ（Pythonの計算は画面を固めるので、その前に状態メッセージを描画させる） */
  const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

  /**
   * Python の関数を呼んで、返ってきたJSON文字列をオブジェクトにして返す
   * （Pyodideの準備を待ち、状態メッセージを描画させてから計算に入る）
   */
  async function callPython(name, ...args) {
    const pyodide = await getPyodide();
    await nextPaint();
    const fn = pyodide.globals.get(name);
    try {
      return JSON.parse(fn(...args));
    } finally {
      fn.destroy();
    }
  }

  // ===================================================================
  // 2. 状態メッセージ
  // ===================================================================

  /**
   * 結果欄・目次・フッターの表示を切り替える（実体は body.results-pending。CSS は page-common.css）。
   * 見出しの表示が変わるので、目次の現在地の更新を促す（page-layout.js が受け取るイベント）
   */
  function setResultsVisible(visible) {
    const body = document.body;
    if (body.classList.contains('results-pending') !== visible) return;
    body.classList.toggle('results-pending', !visible);
    if (!visible) document.documentElement.classList.remove('right-open');   // 隠れる目次ドロワーが開いたまま残らないように
    document.dispatchEvent(new CustomEvent('l3-content-change'));
  }

  /**
   * 状態メッセージの表示を1つに切り替える
   * @param {'initial'|'running'|'completed'|'error'} state
   * @param {string} [text]  running / error のときの文言
   * @param {{inputError?: boolean}} [opts]  inputError: true なら、入力を直したときに自動で消える（入力由来のエラー扱い）
   */
  function setStatus(state, text = '', opts = {}) {
    if (state === 'completed') setResultsVisible(true);
    else if (state === 'initial') setResultsVisible(false);
    $('initial-message').hidden = state !== 'initial';
    $('running-message').hidden = state !== 'running';
    $('completion-message').hidden = state !== 'completed';
    $('error-message').hidden = state !== 'error';
    $('running-message-text').textContent = state === 'running' ? text : '';
    $('error-message-text').textContent = state === 'error' ? text : '';
    delete $('error-message').dataset.inputError;
    if (state === 'error' && opts.inputError) $('error-message').dataset.inputError = 'true';
  }

  /** 入力欄の内容が不正なときのエラー表示（他の状態メッセージは触らない。入力が直ったら clearInputError で消える） */
  function showInputError(text) {
    $('error-message-text').textContent = text;
    $('error-message').dataset.inputError = 'true';
    $('error-message').hidden = false;
  }

  /** showInputError / setStatus(..., {inputError:true}) で出したエラーだけを消す（実行時エラーは消さない） */
  function clearInputError() {
    const box = $('error-message');
    if (!box.dataset.inputError) return;
    box.hidden = true;
    $('error-message-text').textContent = '';
    delete box.dataset.inputError;
  }

  /**
   * 実行の共通の流れ: 実行ボタンを無効 → 「実行中」表示 → work() → 「完了」表示。失敗時はエラー表示。
   * @param {object} p
   * @param {{setBusy: function(boolean)}} p.input  createPropsInput / createMeansInput の戻り値
   * @param {string} p.runningText  実行中に出す文言
   * @param {string} [p.errorPrefix]  想定外のエラーのとき、メッセージの前に付ける文言
   * @param {function(): Promise<void>} p.work  結果を取得して画面に入れる処理（入力の不備は UserError、中止は Cancelled を throw する）
   */
  async function execute({ input, runningText, errorPrefix = '実行に失敗しました', work }) {
    input.setBusy(true);
    setStatus('running', runningText);
    try {
      await work();
      setStatus('completed');
    } catch (e) {
      if (e instanceof Cancelled) return;   // 中止: 状態メッセージは Clear 側が初期状態に戻している
      console.error(e);
      setStatus('error', e instanceof UserError ? e.message : `${errorPrefix}: ${e.message}`);
    } finally {
      input.setBusy(false);
    }
  }

  /** 指定したidの要素の中身を空にする（結果欄のクリア用） */
  function clearElements(ids) {
    ids.forEach((id) => { const el = $(id); if (el) el.replaceChildren(); });
  }

  // ===================================================================
  // 3. 数値入力のパース
  // ===================================================================

  /** 全角の数字・記号を半角にする */
  function toHalfWidth(str) {
    return str
      .replace(/[０-９．，－＋]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
      .replace(/[−]/g, '-')   // U+2212 マイナス記号
      .replace(/　/g, ' ');   // 全角スペース
  }

  const NUMBER_TOKEN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
  // 桁区切りのカンマとみなすのは、3桁ずつの形に完全に一致するときだけ（1,000 / 12,345,678 / 12,345.67）
  const THOUSANDS_TOKEN = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;

  /**
   * テキストを数値の配列にする。区切りは、スペース・改行・タブ・カンマ・セミコロン・読点。
   * 空白などで区切った1かたまりが 1,000 や 12,345,678 のような桁区切りの形なら、カンマを消して1つの数値にする（Excelの表示対応）。
   * それ以外のカンマは区切りとして扱う（70, 120, 95 も 70,120,95 も 14.63,20.18 も3件に分かれる）。
   * ※ 70,120 のようにカンマの後がちょうど3桁だけのときは桁区切りと区別できず、70120 になる。区切りのカンマの後にはスペースを入れてもらう。
   * @returns {{values: number[], invalid: string[]}}  invalid: 数値として読めなかった部分（黙って捨てずに呼び出し側でエラーにする）
   */
  function parseNumbers(raw) {
    const values = [];
    const invalid = [];
    toHalfWidth(raw).split(/[\s;、]+/).forEach((chunk) => {
      const body = chunk.replace(/^,+|,+$/g, '');   // 「1,000, 2,000」の末尾カンマなど
      if (body === '') return;
      const tokens = THOUSANDS_TOKEN.test(body) ? [body.replace(/,/g, '')] : body.split(',').filter((x) => x !== '');
      tokens.forEach((token) => {
        if (NUMBER_TOKEN.test(token)) values.push(Number(token));
        else invalid.push(token);
      });
    });
    return { values, invalid };
  }

  /** エラー文に入れる、読めなかった部分の表示（長いときは短くする） */
  function quoteToken(token) {
    return `「${token.length > 12 ? `${token.slice(0, 12)}…` : token}」`;
  }

  // ===================================================================
  // 4. 入力欄（確認表・実行ボタンの有効/無効・サンプル・Clear）
  // ===================================================================

  /**
   * props型の入力欄: #denoms（分母）と #numers（分子）の2欄。確認表は5行×(分母, 分子, 比率)。
   * 入力の不備（数値でない・整数でない・分子>分母・片方だけ・6件以上）は、確認表の赤表示と入力エラーで知らせ、実行ボタンを無効にする。
   * @param {{sample: {denoms: string, numers: string}, maxGroups?: number, onClear?: function()}} p
   *        onClear: Clear ボタンで、結果欄を空にするためにページ側が渡す関数
   * @returns {{getData: function(), refresh: function(), setBusy: function(boolean)}}
   */
  function createPropsInput({ sample, maxGroups = 5, onClear = () => { } }) {
    const dArea = $('denoms');
    const nArea = $('numers');
    const runButton = $('run-button');
    const rows = document.querySelectorAll('#confirmation-table tbody tr');
    let busy = false;

    /** 入力欄から分母・分子を読み取る。error があれば入力に不備あり */
    function getData() {
      const d = parseNumbers(dArea.value);
      const n = parseNumbers(nArea.value);
      let error = null;
      if (d.invalid.length) {
        error = `Sample Size の入力に数値として解釈できない部分があります: ${quoteToken(d.invalid[0])}`;
      } else if (n.invalid.length) {
        error = `Events の入力に数値として解釈できない部分があります: ${quoteToken(n.invalid[0])}`;
      } else if (Math.max(d.values.length, n.values.length) > maxGroups) {
        error = `入力できるのは${maxGroups}群までです（${Math.max(d.values.length, n.values.length)}件入力されています）`;
      }
      const denoms = d.values.slice(0, maxGroups);
      const numers = n.values.slice(0, maxGroups);
      return { denoms, numers, groupCount: Math.min(denoms.length, numers.length), error };
    }

    /** 確認表の5行の文字を更新し、実行ボタンの有効/無効と入力エラー表示を反映する */
    function refresh() {
      const { denoms, numers, error } = getData();
      // 分母・分子のどちらかでも入力のある行までを「入力あり」とする
      const rowCount = Math.max(denoms.length, numers.length);
      let hasError = Boolean(error);

      rows.forEach((tr, i) => {
        const cells = tr.querySelectorAll('td');   // 分母, 分子, 比率
        if (error) {
          cells.forEach((cell) => { cell.textContent = ''; cell.classList.remove('invalid-value'); });
          tr.classList.remove('invalid-cell');
          return;
        }
        const d = denoms[i];
        const n = numers[i];
        const filled = i < rowCount;

        // 異常値の判定（片方しか入力がない、整数でない、分子>分母、マイナス、分母0）
        const isInvalid = filled && (d === undefined || n === undefined
          || !Number.isInteger(d) || !Number.isInteger(n) || n > d || n < 0 || d <= 0);
        if (isInvalid) hasError = true;

        // 入力がない行は空欄、片方だけ入力がない場合は「—」
        const blank = filled ? '—' : '';
        cells[0].textContent = d === undefined ? blank : d.toLocaleString();
        cells[1].textContent = n === undefined ? blank : n.toLocaleString();
        const canCalc = d !== undefined && n !== undefined && d > 0;
        cells[2].textContent = canCalc
          ? `${(100 * n / d).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
          : blank;

        // 異常ならCSSクラスを付与
        tr.classList.toggle('invalid-cell', isInvalid);
        cells[2].classList.toggle('invalid-value', isInvalid);
      });

      // 実行中・不備がある・データが1件もない場合は、実行ボタンを押せなくする
      runButton.disabled = busy || hasError || rowCount === 0;
      if (error) showInputError(error); else clearInputError();
    }

    function setBusy(value) {
      busy = value;
      refresh();
    }

    dArea.addEventListener('input', refresh);
    nArea.addEventListener('input', refresh);

    // サンプルデータ：値を入れても input イベントは出ないので、確認表は自分で更新する
    $('sample-button').addEventListener('click', () => {
      const hasInput = dArea.value.trim() !== '' || nArea.value.trim() !== '';
      if (hasInput && !window.confirm(SAMPLE_CONFIRM_TEXT)) return;
      dArea.value = sample.denoms;
      nArea.value = sample.numers;
      refresh();
    });

    // Clear：入力・結果・状態メッセージをすべて初期状態に戻す。結果が出ていたときだけ、リセットが伝わるよう先頭へ戻す
    $('clear-button').addEventListener('click', () => {
      dArea.value = '';
      nArea.value = '';
      const hadResults = !document.body.classList.contains('results-pending');
      onClear();
      setStatus('initial');
      refresh();
      if (hadResults) window.scrollTo({ top: 0, left: 0 });
    });

    refresh();
    return { getData, refresh, setBusy };
  }

  /**
   * means型の入力欄: 群ごとのテキストエリア（#group-A〜）を #group-inputs の中に作る。
   * 確認表は、各 tr の data-group に対応する行に N / Mean / Std / Min / Max を表示する（Std は n で割る標準偏差）。
   * 数値として読めない部分があるときは、入力エラーで知らせ、実行ボタンを無効にする。
   * 1群あたりの件数の上限は、HTML側の #group-inputs の data-max-values で指定する（省略時は上限なし）。
   * 超えた群は確認表の行を赤くし、入力エラーで知らせて、実行ボタンを無効にする。
   * エラー文の末尾に足す案内は data-over-limit-hint で指定できる（任意）。
   * @param {{groups: string[], sampleData: string[], placeholders?: string[], onClear?: function()}} p
   * @returns {{getData: function(), refresh: function(), setBusy: function(boolean)}}
   */
  function createMeansInput({ groups, sampleData, placeholders = [], onClear = () => { } }) {
    const container = $('group-inputs');
    const sampleButtons = container.querySelector('.sample-buttons');
    const runButton = $('run-button');
    const rows = document.querySelectorAll('#confirmation-table tbody tr');
    const maxValues = Number(container.dataset.maxValues) || Infinity;
    const overLimitHint = container.dataset.overLimitHint || '';
    let busy = false;

    const areaOf = (name) => $(`group-${name}`);
    const clearButtonOf = (name) => $(`clear-group-${name}`);
    const updateClearButton = (name) => { clearButtonOf(name).hidden = areaOf(name).value.trim() === ''; };

    groups.forEach((name, index) => {
      const group = document.createElement('div');
      group.className = `input-group group-${name.toLowerCase()}`;
      const header = document.createElement('div');
      header.className = 'input-group-header';
      const label = document.createElement('label');
      label.htmlFor = `group-${name}`;
      label.textContent = `Group ${name}`;
      const clearButton = document.createElement('button');
      clearButton.id = `clear-group-${name}`;
      clearButton.className = 'input-clear-button';
      clearButton.type = 'button';
      clearButton.textContent = '×';
      clearButton.setAttribute('aria-label', `Group ${name} のデータをクリア`);
      clearButton.hidden = true;
      const textarea = document.createElement('textarea');
      textarea.id = `group-${name}`;
      textarea.name = `group-${name}`;
      textarea.placeholder = placeholders[index] ?? '';
      textarea.setAttribute('aria-label', `Group ${name} のデータ`);
      textarea.addEventListener('input', () => {
        updateClearButton(name);
        refresh();
      });
      clearButton.addEventListener('click', () => {
        textarea.value = '';
        updateClearButton(name);
        refresh();
        textarea.focus();
      });
      header.append(label);
      // × ボタンは、ラベルではなくデータ欄（textarea）の右上に重ねる（ラベルを消すボタンに見えないように）
      const textareaWrap = document.createElement('div');
      textareaWrap.className = 'input-textarea-wrap';
      textareaWrap.append(textarea, clearButton);
      group.append(header, textareaWrap);
      container.appendChild(group);
    });
    container.appendChild(sampleButtons);   // サンプル/Clear ボタンを、群の入力欄の後ろ（グリッドの最後）に移す

    /** 入力のある群だけを [[名前, 数値の配列], ...] にする。読めない部分・件数超過があれば error（overLimit: 超過した群名） */
    function getData() {
      const parsed = [];
      const overLimit = [];
      for (const name of groups) {
        const { values, invalid } = parseNumbers(areaOf(name).value);
        if (invalid.length) {
          return {
            groups: [], groupCount: 0, overLimit: [],
            error: `Group ${name} の入力に数値として解釈できない部分があります: ${quoteToken(invalid[0])}`,
          };
        }
        if (values.length > 0) parsed.push([name, values]);
        if (values.length > maxValues) overLimit.push([name, values.length]);
      }
      let error = null;
      if (overLimit.length) {
        const [name, count] = overLimit[0];
        error = `Group ${name} の入力は${maxValues.toLocaleString()}件までです（${count.toLocaleString()}件入力されています）。${overLimitHint}`;
      }
      return { groups: parsed, groupCount: parsed.length, overLimit: overLimit.map(([name]) => name), error };
    }

    function describe(values) {
      const count = values.length;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      for (const v of values) {
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const mean = sum / count;
      let sumSq = 0;
      for (const v of values) sumSq += (v - mean) ** 2;
      // Std は標本標準偏差（n で割る・biased）。1件のときは 0 になる。
      return { count, mean, stdBiased: Math.sqrt(sumSq / count), min, max };
    }

    function refresh() {
      const { groups: parsed, groupCount, overLimit, error } = getData();
      const statsByGroup = new Map(parsed.map(([name, values]) => [name, describe(values)]));
      rows.forEach((tr) => {
        const s = statsByGroup.get(tr.dataset.group);
        const texts = s
          ? [s.count.toLocaleString(), s.mean.toFixed(2), s.stdBiased.toFixed(2), s.min.toFixed(2), s.max.toFixed(2)]
          : ['', '', '', '', ''];
        const cells = tr.querySelectorAll('td');
        cells.forEach((cell, i) => { cell.textContent = texts[i]; });
        // 件数が上限を超えた群は、行を赤くして N を強調する
        const isOver = overLimit.includes(tr.dataset.group);
        tr.classList.toggle('invalid-cell', isOver);
        cells[0].classList.toggle('invalid-value', isOver);
      });
      runButton.disabled = busy || Boolean(error) || groupCount === 0;
      if (error) showInputError(error); else clearInputError();
    }

    function setBusy(value) {
      busy = value;
      refresh();
    }

    $('sample-button').addEventListener('click', () => {
      const hasInput = groups.some((name) => areaOf(name).value.trim() !== '');
      if (hasInput && !window.confirm(SAMPLE_CONFIRM_TEXT)) return;
      groups.forEach((name, index) => {
        areaOf(name).value = sampleData[index] ?? '';
        updateClearButton(name);
      });
      refresh();
    });

    // Clear：入力・結果・状態メッセージをすべて初期状態に戻す。結果が出ていたときだけ、リセットが伝わるよう先頭へ戻す
    $('clear-button').addEventListener('click', () => {
      groups.forEach((name) => {
        areaOf(name).value = '';
        updateClearButton(name);
      });
      const hadResults = !document.body.classList.contains('results-pending');
      onClear();
      setStatus('initial');
      refresh();
      if (hadResults) window.scrollTo({ top: 0, left: 0 });
    });

    refresh();
    return { getData, refresh, setBusy };
  }

  // ===================================================================
  // 5. グラフのツールチップ（見た目は page-common.css の .chart-tooltip）
  // ===================================================================
  let tooltipEl = null;

  function getTooltipElement() {
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.className = 'chart-tooltip';
      tooltipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(tooltipEl);
    }
    return tooltipEl;
  }

  /** ツールチップをマウス位置の近くに出す。html を渡すとHTMLとして、text なら文字として表示。color は背景色 */
  function showTooltip(event, { text, html, color }) {
    const el = getTooltipElement();
    if (html !== undefined) el.innerHTML = html; else el.textContent = text;
    el.style.background = color || '';
    el.classList.add('visible');
    moveTooltip(event);
  }

  function moveTooltip(event) {
    const el = getTooltipElement();
    el.style.left = `${Math.max(4, Math.min(event.clientX + 12, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(4, Math.min(event.clientY + 12, window.innerHeight - el.offsetHeight - 8))}px`;
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.classList.remove('visible');
  }

  /** 差の信頼区間グラフの手法ごとの名前と色（色は classical-*-py.js の specs と同じにしておく） */
  const PAIR_METHODS = {
    unadjusted: { label: 'Unadjusted', color: '#1f77b4' },
    bonferroni: { label: 'Bonferroni', color: '#2ca02c' },
    tukey: { label: 'Tukey', color: '#ff7f0e' },
  };

  /**
   * 差の信頼区間グラフの線・丸印に、マウスオン時の値表示を付ける。
   * 要素のidは Python の set_gid と対応: {prefix}-ci-{method}-{行} / {prefix}-mean-{method}-{行}
   * @param {HTMLElement} chart  SVGを入れた要素
   * @param {{prefix: string, items: object[], level: number, unit?: string}} p  items は Python の tooltips
   */
  function attachPairChartTooltips(chart, { prefix, items, level, unit = '' }) {
    const svg = chart.querySelector('svg');
    if (!svg) throw new Error('ペア比較グラフのSVGが見つかりません');

    const attach = (id, text, color) => {
      const element = svg.querySelector(`[id="${id}"]`);
      if (!element) return;
      element.setAttribute('aria-label', text);
      element.addEventListener('pointerenter', (event) => showTooltip(event, { text, color }));
      element.addEventListener('pointermove', moveTooltip);
      element.addEventListener('pointerleave', hideTooltip);
    };

    items.forEach((item, row) => {
      Object.entries(PAIR_METHODS).forEach(([method, { label, color }]) => {
        const interval = item.intervals[method];
        if (!interval) return;   // 2群のときは、補正なしの区間だけ
        attach(`${prefix}-ci-${method}-${row}`,
          `${item.pair} / ${label} ${level}% CI: ${interval[0].toFixed(2)}〜${interval[1].toFixed(2)}${unit}`, color);
        attach(`${prefix}-mean-${method}-${row}`,
          `${item.pair} / ${label} difference estimate: ${item.diff.toFixed(2)}${unit}`, color);
      });
    });
  }

  // ===================================================================
  // 6. 結果タブ（見た目は page-common.css の .result-tabs / .result-tab / .result-panel）
  // ===================================================================

  /**
   * 結果欄のタブを動かす（HTML側の前提は、冒頭の【HTML側の前提】を参照）。
   *  ・タブのクリックと、矢印キー・Home・End で切り替える。切り替えてもスクロール位置は変えない。
   *  ・ページ内リンク（目次など）をクリックしたとき、飛び先の見出しが隠れているタブの中なら、そのタブを先に開く。
   *    （タブを開いたあとに、ブラウザ標準のスクロールが働く）
   *  ・URLの #〜 で開いたとき、戻る/進むで #〜 が変わったときも、同じように該当タブを開いてそこへスクロールする。
   *  ・タブを切り替えると、見出しの位置が変わるので、目次の現在地の更新を促す（page-layout.js が受け取るイベント）。
   * @returns {{show: function(string), reset: function()}|null}  show: タブのidで開く / reset: 既定のタブに戻す。タブのないページでは null
   */
  function createResultTabs() {
    const tablist = document.querySelector('.result-tabs');
    if (!tablist) return null;
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    if (tabs.length === 0) return null;
    const panelOf = (tab) => $(tab.getAttribute('aria-controls'));
    const defaultTab = tabs.find((tab) => tab.hasAttribute('data-default')) || tabs[0];

    /** tab だけを選択状態にして、そのパネルだけを見せる */
    function select(tab) {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        const panel = panelOf(t);
        if (panel) panel.hidden = !on;
      });
    }

    /** tab を開く。すでに開いているときは何もしない。切り替えたときだけ true を返す */
    function activate(tab, { focus = false } = {}) {
      if (focus) tab.focus();
      if (tab.getAttribute('aria-selected') === 'true') return false;
      select(tab);
      document.dispatchEvent(new CustomEvent('l3-content-change'));
      return true;
    }

    /** id の要素が入っているパネルのタブを開く。切り替えたときだけ true を返す */
    function revealId(id) {
      const target = id ? document.getElementById(id) : null;
      if (!target) return false;
      const tab = tabs.find((t) => { const p = panelOf(t); return p && p.contains(target); });
      return tab ? activate(tab) : false;
    }

    const idOf = (hash) => {
      const raw = hash.replace(/^#/, '');
      try { return decodeURIComponent(raw); } catch (e) { return raw; }
    };

    // タブのクリックとキー操作
    tabs.forEach((tab) => tab.addEventListener('click', () => activate(tab)));
    tablist.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      activate(tabs[(next + tabs.length) % tabs.length], { focus: true });
    });

    // ページ内リンク（目次など）のクリック: 先にタブを開く（このあとブラウザが見出しまでスクロールする）
    document.addEventListener('click', (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
      if (a) revealId(idOf(a.getAttribute('href')));
    }, true);

    // URLの #〜 が変わったとき（戻る/進む、アドレスバーでの変更）と、#〜 付きで開いたとき。
    // 隠れたタブの中だった場合は、ブラウザが見出しの位置を取れずスクロールしていないので、自分でスクロールする。
    function revealHash() {
      const id = idOf(location.hash);
      if (revealId(id)) document.getElementById(id).scrollIntoView({ behavior: 'instant' });
    }
    window.addEventListener('hashchange', revealHash);

    select(tabs.find((t) => t.getAttribute('aria-selected') === 'true') || defaultTab);
    revealHash();

    return {
      show: (tabId) => { const tab = tabs.find((t) => t.id === tabId); if (tab) activate(tab); },
      reset: () => { activate(defaultTab); },
    };
  }

  // ===================================================================
  // 7. グラフ・表の出力ボタン（見た目は page-common.css の .export-bar / .export-button）
  //    グラフ（.chart-box / img.plot）: 画像をコピー・PNGで保存    表（.table-wrap）: 表をコピー・CSVで保存
  //    ページ読み込み時に自動で付く。ボタンは対象の直前に置くので、対象の中身を innerHTML などで差し替えても消えない。
  //    ボタンは、対象にグラフ・表が入っている間だけ表示する（MutationObserver で追う）。
  //    動的に作る要素（bayesian-props の差の分布など）には addExportBar を直接呼ぶ。
  // ===================================================================

  const EXPORT_PNG_SCALE = 2;
  const CHART_SVG = 'svg:not(.export-icon)';   // ボタンのアイコンのSVGは除く（inside: true のとき、グラフと同じ要素の中に入る）

  const EXPORT_ICONS = {
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    save: '<path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>',
    done: '<path d="m5 12 5 5 9-10"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><path d="M12 17h.01"/>',
  };

  const exportIcon = (name) =>
    '<svg class="export-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXPORT_ICONS[name]}</svg>`;

  const canCopyImage = () => !!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write);
  const canCopyText = () => !!(navigator.clipboard && navigator.clipboard.writeText);

  /** 保存ファイル名: {ページ名}_{対象のid}_{YYYYMMDD}.{拡張子} */
  function exportFileName(name, ext) {
    const page = location.pathname.split('/').pop().replace(/\.html?$/, '') || 'tool';
    const d = new Date();
    const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `${page}_${name}_${date}.${ext}`;
  }

  function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /** グラフ（<img> のPNG、または中のSVG）をPNGのBlobにする。SVGは viewBox の大きさの EXPORT_PNG_SCALE 倍で、白背景に描く */
  async function chartToPngBlob(target) {
    if (target.matches('img')) {
      const blob = await (await fetch(target.src)).blob();
      return new Blob([blob], { type: 'image/png' });
    }
    const svg = target.querySelector(CHART_SVG);
    if (!svg) throw new Error('グラフがありません');
    const box = svg.viewBox.baseVal;
    const width = box && box.width ? box.width : svg.getBoundingClientRect().width;
    const height = box && box.height ? box.height : svg.getBoundingClientRect().height;

    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', width);
    clone.setAttribute('height', height);
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * EXPORT_PNG_SCALE);
      canvas.height = Math.round(height * EXPORT_PNG_SCALE);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNGへの変換に失敗しました'))), 'image/png'));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** 表の中身（画面に表示されているとおりの文字列）を行×列の配列にする。colspan は空セルで埋める */
  function tableToRows(table) {
    return Array.from(table.rows).map((tr) => {
      const row = [];
      Array.from(tr.cells).forEach((cell) => {
        row.push(cell.textContent.replace(/\s+/g, ' ').trim());
        for (let i = 1; i < cell.colSpan; i++) row.push('');
      });
      return row;
    });
  }

  const toTsv = (rows) => rows.map((r) => r.join('\t')).join('\n');

  /** Excelで開いて日本語が文字化けしないよう、先頭にBOMを付ける */
  function toCsv(rows) {
    const cell = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  /** 貼り付け先（Excel・Word など）で罫線付きの表になるよう、class などを除いた <table> のHTMLにする */
  function tableToHtml(table) {
    const clone = table.cloneNode(true);
    [clone, ...clone.querySelectorAll('*')].forEach((el) => {
      ['class', 'id', 'style', 'scope'].forEach((attr) => el.removeAttribute(attr));
    });
    clone.setAttribute('border', '1');
    return clone.outerHTML;
  }

  async function copyTable(table) {
    const rows = tableToRows(table);
    if (!window.ClipboardItem || !navigator.clipboard.write) {
      await navigator.clipboard.writeText(toTsv(rows));
      return;
    }
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([tableToHtml(table)], { type: 'text/html' }),
      'text/plain': new Blob([toTsv(rows)], { type: 'text/plain' }),
    })]);
  }

  function hasExportContent(target, kind) {
    if (kind === 'table') return !!target.querySelector('tr');
    return target.matches('img') ? target.hasAttribute('src') : !!target.querySelector(CHART_SVG);
  }

  /**
   * グラフ・表の出力ボタンを付ける
   * @param {HTMLElement} target  グラフ（SVGを入れた要素 / <img>）または表を入れた要素
   * @param {'chart'|'table'} kind
   * @param {string} name  保存ファイル名に入れる名前
   * @param {{inside?: boolean}} [opts]  inside: true なら、対象の右上に重ねる小さなボタンにする（グリッドの中など、直前に置けないとき・小さいグラフ用）。
   *                                    false のときは対象の直前に置き、幅を対象（表は中の <table>）に合わせて右寄せにする
   */
  function addExportBar(target, kind, name, { inside = false } = {}) {
    const isChart = kind === 'chart';
    const bar = document.createElement('div');
    bar.className = 'export-bar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', isChart ? 'グラフの出力' : '表の出力');
    const status = document.createElement('span');
    status.className = 'export-status';
    status.setAttribute('role', 'status');

    const actions = [];
    if (isChart ? canCopyImage() : canCopyText()) {
      actions.push({
        icon: 'copy', label: isChart ? '画像をコピー' : '表をコピー',
        done: 'コピーしました', fail: 'コピーに失敗しました',
        run: isChart
          ? () => navigator.clipboard.write([new ClipboardItem({ 'image/png': chartToPngBlob(target) })])
          : () => copyTable(target.querySelector('table')),
      });
    }
    actions.push({
      icon: 'save', label: isChart ? 'PNGで保存' : 'CSVで保存',
      done: '保存しました', fail: '保存に失敗しました',
      run: isChart
        ? async () => downloadBlob(await chartToPngBlob(target), exportFileName(name, 'png'))
        : async () => downloadBlob(
          new Blob([toCsv(tableToRows(target.querySelector('table')))], { type: 'text/csv;charset=utf-8' }),
          exportFileName(name, 'csv')),
    });

    actions.forEach((action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'export-button';
      const reset = () => {
        button.classList.remove('is-done', 'is-error');
        button.innerHTML = exportIcon(action.icon);
        button.title = action.label;
        button.setAttribute('aria-label', action.label);
      };
      reset();
      let timer;
      const flash = (ok, message) => {
        clearTimeout(timer);
        button.classList.toggle('is-done', ok);
        button.classList.toggle('is-error', !ok);
        button.innerHTML = exportIcon(ok ? 'done' : 'error');
        button.title = message;
        status.textContent = message;
        timer = setTimeout(() => { reset(); status.textContent = ''; }, ok ? 1500 : 3000);
      };
      button.addEventListener('click', async () => {
        try {
          await action.run();
          flash(true, action.done);
        } catch (err) {
          console.error(err);
          flash(false, action.fail);
        }
      });
      bar.appendChild(button);
    });
    bar.appendChild(status);

    if (inside) {
      bar.classList.add('export-bar--inside');
      target.classList.add('export-host');
      target.prepend(bar);
    } else {
      target.before(bar);
    }
    const sync = () => {
      bar.hidden = !hasExportContent(target, kind);
      if (inside || bar.hidden) return;
      const content = kind === 'table' ? target.querySelector('table') : target;
      bar.style.width = `${Math.min(content.offsetWidth, target.clientWidth)}px`;
    };
    new MutationObserver(sync).observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    if (!inside) new ResizeObserver(sync).observe(target);
    sync();
  }

  /** ページ内のグラフ・表（.chart-box / img.plot / .table-wrap）に出力ボタンを付ける */
  function initExportBars() {
    document.querySelectorAll('.chart-box, img.plot').forEach((el) => {
      addExportBar(el, 'chart', el.id || 'chart');
    });
    document.querySelectorAll('.table-wrap').forEach((el) => {
      const table = el.querySelector('table[id]');
      addExportBar(el, 'table', el.id || (table && table.id) || 'table');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initExportBars);
  else initExportBars();

  return {
    UserError, Cancelled,
    configurePyodide, getPyodide, preloadPyodide, callPython, nextPaint,
    setStatus, setResultsVisible, showInputError, clearInputError, execute, clearElements,
    parseNumbers,
    createPropsInput, createMeansInput,
    showTooltip, moveTooltip, hideTooltip, attachPairChartTooltips,
    createResultTabs,
    addExportBar,
  };
})();
