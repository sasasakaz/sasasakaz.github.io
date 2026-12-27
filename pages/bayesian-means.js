// =====================================================================
// bayesian-means.js — Bayesian Comparison of Means（計算は Cloud Run の FastAPI。グラフはPNG画像で返る）
//
// 入力欄・確認表・サンプル/Clear・状態メッセージ・実行の流れは tool-common.js（ToolCommon）を使う。
// このファイルに残すのは、このページだけの部分:
//   サンプルデータ / Tune・Draws のステッパー / API呼び出し / 結果（表と画像）の描画
// 読み込み順: page-layout.js → tool-common.js → 本ファイル（すべて defer）
// 結果欄は「収束診断」「全体動向」「群間の差」の3タブ（HTMLの .result-tabs）。切り替えは ToolCommon.createResultTabs() が担当し、
// Clear のときは既定のタブ（data-default を付けたタブ。なければ先頭の収束診断）に戻す。
// 収束診断の表（#mcse-ratios）は、目安（DIAGNOSTIC_LIMITS）を外れたセルに is-warn を付けて着色する。
// 全体動向の表（#means-summary）は、サーバーの means_summary（各群の Sample Size・Observed Mean と、mu の事後分布の Mean・89%ETI）を表にする。
//   注記（#estimation-note）には、サーバーが返す chains・tune・draws から事後サンプル数を書く。
// 群間の差タブの詳細表（#diff-table。<details>の中）は、サーバーの diff_summary（各ペアの差・P(diff)・相対差）を表にする。
// =====================================================================
const GROUPS = ["A", "B", "C", "D", "E"];
const SAMPLE_DATA = [
  "465.0, 458.6, 466.5, 475.2, 457.7, 457.7, 475.8, 467.7, 455.3, 465.4, 455.4, 455.3, 462.4, 440.9",
  "454.1, 471.6, 464.8, 484.7, 466.4, 458.8, 502.0, 476.6, 481.0, 458.6, 471.8, 481.7, 462.7, 485.6",
  "462.8, 466.5, 462.8, 492.2, 469.8, 457.3, 479.9, 455.3, 472.5, 446.5, 454.1, 472.4, 478.9, 472.1",
  "498.3, 495.5, 477.8, 489.2, 493.1, 515.9, 505.2, 473.6, 504.9, 494.2, 489.8, 509.2, 515.5, 514.0",
  "446.6, 451.9, 458.3, 464.8, 450.2, 453.1, 443.9, 443.0, 463.1, 468.6, 454.3, 465.0, 458.6, 448.5"
];
const PLACEHOLDER_DATA = [
  "14.63, 20.18, 19.85",
  "14.34, 13.09, 14.62"
];

// Cloud Run のサービスURL（末尾のスラッシュなし）
const API_BASE_URL = "https://web-tools-app-697789875302.asia-northeast1.run.app";

const { UserError, Cancelled, execute, setStatus } = ToolCommon;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------
// Tune / Draws のステッパー（1000〜4000、1000刻み）
// ---------------------------------------------------------------------
function setupParameterStepper(name) {
  const valueElement = $(`${name}-value`);
  const decrementButton = $(`${name}-decrement`);
  const incrementButton = $(`${name}-increment`);
  let value = 1000;

  const render = () => {
    valueElement.value = String(value);
    valueElement.textContent = String(value);
    decrementButton.disabled = value <= 1000;
    incrementButton.disabled = value >= 4000;
  };

  decrementButton.addEventListener("click", () => {
    value = Math.max(1000, value - 1000);
    render();
  });
  incrementButton.addEventListener("click", () => {
    value = Math.min(4000, value + 1000);
    render();
  });
  render();

  return () => value;
}

const getTune = setupParameterStepper("tune");
const getDraws = setupParameterStepper("draws");

// ---------------------------------------------------------------------
// 結果の描画・クリア
// ---------------------------------------------------------------------
const PLOT_IDS = {
  means: "means-plot",
  forest: "forest-plot",
  differences: "differences-plot",
  trace: "trace-plot"
};
// const TABLE_IDS = ["means-summary", "diagnostics", "mcse-ratios"];
const TABLE_IDS = ["means-summary", "mcse-ratios", "diff-table"];

/** 収束診断の目安（HTMLの本文「基本パラメータの要約統計量」の記載と揃える）。外れたセルは is-warn で着色する */
const DIAGNOSTIC_LIMITS = {
  essMin: 400,        // ess_bulk / ess_tail は 400 以上
  rHatMax: 1.01,      // r_hat は 1.01 未満
  mcseRatioMax: 5     // mcse_mean / sd (%) は 5 以下
};

/** 基準を満たさないときに true を返す判定を作る。
 *  数値でない・有限でない値（NaN・null で「—」と表示されるもの）は、推定がうまくいっていないとみなして警告にする */
const warnUnless = (isOk) => (value) =>
  !(typeof value === "number" && Number.isFinite(value) && isOk(value));

/** 表を作る。1列目（Group / パラメータ名）は他ページと同じく class="col-label"（中央揃え）。
 *  columns は [key, label, options] の配列。options（省略可）:
 *    digits … この列だけの小数点以下の桁数（省略時は引数 digits）
 *    warn   … 値を受け取り、true なら is-warn を付ける関数（warnUnless で作る） */
function renderTable(tableId, rows, columns, digits = 2) {
  const table = $(tableId);
  table.replaceChildren();
  if (!rows.length) return;

  const header = document.createElement("thead");
  const headerRow = document.createElement("tr");
  columns.forEach(([, label]) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headerRow.appendChild(cell);
  });
  header.appendChild(headerRow);
  table.appendChild(header);

  const body = document.createElement("tbody");
  rows.forEach(row => {
    const tableRow = document.createElement("tr");
    columns.forEach(([key, , options = {}], index) => {
      const cell = document.createElement("td");
      if (index === 0) cell.className = "col-label";
      const value = row[key];
      const columnDigits = options.digits ?? digits;
      cell.textContent = typeof value === "number"
        ? (Number.isFinite(value) ? value.toFixed(columnDigits) : "—")
        : String(value ?? "—");
      if (options.warn?.(value)) cell.classList.add("is-warn");
      tableRow.appendChild(cell);
    });
    body.appendChild(tableRow);
  });
  table.appendChild(body);
}

function showPlots(plots) {
  Object.entries(PLOT_IDS).forEach(([key, elementId]) => {
    $(elementId).src = `data:image/png;base64,${plots[key]}`;
  });
}

/** 結果の表・画像・警告を空にする。見出しと解説は残す（Clear と、実行を始めるときに使う） */
function resetResults() {
  $("large-values").hidden = true;
  $("estimation-note").textContent = "";
  TABLE_IDS.forEach(id => $(id).replaceChildren());
  Object.values(PLOT_IDS).forEach(id => $(id).removeAttribute("src"));
}

// ---------------------------------------------------------------------
// 実行中の通信の中止（Clear で使う）
// ---------------------------------------------------------------------
let activeController = null;
let runId = 0;

function cancelRunning() {
  runId += 1;
  activeController?.abort();
  activeController = null;
}

// ---------------------------------------------------------------------
// 結果タブ（ToolCommon）。Clear のときは既定のタブに戻す
// ---------------------------------------------------------------------
const resultTabs = ToolCommon.createResultTabs();

// ---------------------------------------------------------------------
// 入力欄（ToolCommon）
// ---------------------------------------------------------------------
const input = ToolCommon.createMeansInput({
  groups: GROUPS,
  sampleData: SAMPLE_DATA,
  placeholders: PLACEHOLDER_DATA,
  onClear: () => {
    cancelRunning();
    resetResults();
    resultTabs?.reset();
  }
});

// ---------------------------------------------------------------------
// 実行
// ---------------------------------------------------------------------

/** サーバー(bayesian_means.py)は文字列を自前でパースするので、ブラウザで読み取った数値を空白区切りで渡す。
 *  （全角数字・セミコロン区切りなど、サーバー側のパースが対応していない入力も、ここで正規化される） */
function toRequestGroups(parsedGroups) {
  const groups = Object.fromEntries(GROUPS.map(name => [name, ""]));
  parsedGroups.forEach(([name, values]) => {
    const tokens = values.map(String);
    if (tokens.some(token => /e/i.test(token))) {
      throw new UserError(`Group ${name} に極端に大きい（小さい）値が含まれています。桁を下げるなどして入力してください。`);
    }
    groups[name] = tokens.join(" ");
  });
  return groups;
}

async function fetchEstimate(parsedGroups) {
  const myRun = ++runId;
  const controller = new AbortController();
  activeController = controller;

  let response;
  let data;
  try {
    response = await fetch(`${API_BASE_URL}/api/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        groups: toRequestGroups(parsedGroups),
        tune: getTune(),
        draws: getDraws()
      }),
      signal: controller.signal
    });
    // タイムアウト(504など)のときはJSONではなくHTMLが返るので、読めなかったら null にする
    data = await response.json().catch(() => null);
  } catch (error) {
    if (error.name === "AbortError") throw new Cancelled();
    throw error;
  }
  if (myRun !== runId) throw new Cancelled();   // Clear などで、この実行はもう不要になった

  if (!response.ok) {
    if (!data) {
      throw new Error(response.status === 504 || response.status === 503
        ? "サーバーの処理が時間内に終わりませんでした。件数を減らして、もう一度お試しください。"
        : `サーバーからエラーが返されました（HTTP ${response.status}）`);
    }
    const detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    throw new Error(detail || `HTTP ${response.status}`);
  }
  if (!data) throw new Error("サーバーからの応答を読み取れませんでした。");
  return data;
}

function renderResults(data) {
  renderTable("means-summary", data.means_summary, [
    ["parameter", "Group"],
    ["sample_size", "Sample Size", { digits: 0 }],
    ["observed_mean", "Observed Mean"],
    ["observed_std", "Observed Std"],
    ["mean", "Mean"],
    ["eti_lb", "ETI Lower"],
    ["eti_ub", "ETI Upper"]
  ]);
  // renderTable("diagnostics", data.diagnostics, [
  //   ["parameter", "パラメータ"],
  //   ["mean", "mean"],
  //   ["sd", "sd"],
  //   ["mcse_mean", "mcse_mean"],
  //   ["ess_bulk", "ess_bulk"],
  //   ["ess_tail", "ess_tail"],
  //   ["r_hat", "r_hat"]
  // ]);
  renderTable("mcse-ratios", data.mcse_ratios, [
    ["parameter", "パラメータ"],
    ["mean", "mean"],
    ["sd", "std"],
    ["eti_lb", "eti89_lb"],
    ["eti_ub", "eti89_ub"],
    ["mcse_mean", "mcse_mean"],
    ["ess_bulk", "ess_bulk", { warn: warnUnless(v => v >= DIAGNOSTIC_LIMITS.essMin) }],
    ["ess_tail", "ess_tail", { warn: warnUnless(v => v >= DIAGNOSTIC_LIMITS.essMin) }],
    ["r_hat", "r_hat", { digits: 4, warn: warnUnless(v => v < DIAGNOSTIC_LIMITS.rHatMax) }],
    ["mcse_mean / sd (%)", "mcse_mean / std (%)", { warn: warnUnless(v => v <= DIAGNOSTIC_LIMITS.mcseRatioMax) }]
  ], 2);
  // 古いサーバー（diff_summary なし）でも落ちないよう ?? [] を付けている
  renderTable("diff-table", data.diff_summary ?? [], [
    ["parameter", "Pair"],
    ["mean", "Diff Mean"],
    ["eti_lb", "Diff ETI Lower"],
    ["eti_ub", "Diff ETI Upper"],
    ["p_negative", "P(diff < 0) (%)"],
    ["p_positive", "P(diff > 0) (%)"],
    ["relative_mean", "Relative Mean (%)"],
    ["relative_eti_lb", "Relative ETI Lower (%)"],
    ["relative_eti_ub", "Relative ETI Upper (%)"]
  ]);
  // 古いサーバー（chains などなし）のときは注記を出さない
  if (data.chains && data.draws) {
    $("estimation-note").textContent =
      `※ Meanと89%ETI は、${data.chains}チェーン × ${data.draws.toLocaleString()}回（tune ${data.tune.toLocaleString()}回は除く）＝ ` +
      `${(data.chains * data.draws).toLocaleString()}個の事後サンプルから計算しています。` +
      `ただしMCMCのサンプルは互いに独立ではないため、実質的なサンプル数は「収束診断」タブの ess_bulkおよびess_tail で確認してください。`;
  }
  showPlots(data.plots);
  $("large-values").hidden = !data.large_values;
}

$("run-button").addEventListener("click", () => {
  const { groups: parsedGroups, groupCount } = input.getData();
  if (groupCount < 2) {
    setStatus("error", "推定には少なくとも2つの群にデータ入力が必要です。");
    return;
  }

  resetResults();   // 前回の結果は、実行を始めるときに消す
  ToolCommon.setResultsVisible(false);   // 失敗したときに空の結果欄が残らないよう、完了するまで隠す
  execute({
    input,
    runningText: `${groupCount}群でベイズ推定の実行中... MCMCサンプリングが終わるまで待ってにゃん`,
    errorPrefix: "推定に失敗しました",
    work: async () => {
      renderResults(await fetchEstimate(parsedGroups));
    }
  });
});
