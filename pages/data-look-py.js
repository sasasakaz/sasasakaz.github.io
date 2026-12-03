// =====================================================================
// data-look のPythonコード（Pyodide上で実行）を、JS文字列 DATA_LOOK_PY として保持するファイル。
//
// 【仕組み】
//  - data-look.html が tool-common-py.js → 本ファイル → tool-common.js → data-look.js の順に <script> で読み込む。
//  - tool-common.js の getPyodide() が TOOL_COMMON_PY（共通部分）→ 下のコード の順に pyodide.runPython() で評価する。
//    共通部分の COLORS / style_axes / new_fig / to_svg / html_table を、そのまま使う（同じ名前空間）。
//  - data-look.js が callPython で下の3つの関数を呼ぶ。どれも JSON 文字列を返す。入力が不正なときは {"error": "..."}。
//      draw_chart(view, kind, xs, ys, lx, ly) -> {"svg": "..."}      パネルのグラフ（1枚だけ描く）
//      summarize(xs, ys, lx, ly)               -> {"summary": 表HTML, "corr": 表HTML or "", "corr_note": 文}
//      fit_distributions(names, groups)        -> {"fits": [{"name", "n", "table": 表HTML, "skipped": [...]}]}
//  - view は "indep"（独立2群: x と y を別々の群として比べる。片方が空欄なら1群だけ描く）/ "xy"（x→y: 件数が同じペアのデータ）。
//    kind は下の DRAWERS のキー。JS側のラジオ（data-look.js の CHARTS）と対応させている。
//  - 変数名の方針は classical-means に合わせる: Std = n で割る標準偏差、Unbiased Std = n-1 で割る標準偏差。
//
// 【編集時の注意】
//  - file:// でも動くよう fetch せず文字列で埋め込んでいる。バッククォートと ${ は文字列を壊すので、
//    Pythonコード内に書かないこと（f-stringの {} 単体は可。$ が必要なときは chr(36) を使う）。
//  - 純粋なPythonは先頭/末尾のバッククォート行の間だけ。インデントはPythonの文法そのもの。
//  - seaborn / pandas は使わず、numpy・scipy・matplotlib だけで書いている。
//  - 分布の当てはめは、候補分布のルールも含めて data_look.ipynb の AIC/BIC・KS 部分に対応している。
// =====================================================================
const DATA_LOOK_PY = String.raw`
"""data-look: 2変量データの描画・要約・分布の当てはめ（Pyodide上で実行）。
共通部分（COLORS / style_axes / new_fig / to_svg / html_table）は tool-common-py.js"""
import html
import json
import warnings

import numpy as np
from scipy import stats as sps


def plain(s):
    """ラベルをグラフの文字にするとき、$ で数式扱いされないようにする"""
    return str(s).replace(chr(36), chr(92) + chr(36))


def to_arrays(xs, ys):
    return np.array([float(v) for v in xs]), np.array([float(v) for v in ys])


def check_series(series):
    for name, v in series:
        if len(v) < 2:
            raise ValueError(f"{name} は2件以上のデータが必要です")


def check_pairs(x, y, lx, ly):
    if len(x) != len(y):
        raise ValueError(f"x→y では件数が同じである必要があります（{lx}: {len(x)}件, {ly}: {len(y)}件）")
    if len(x) < 3:
        raise ValueError("x→y では3件以上のペアが必要です")


def group_ticks(ax, series):
    k = len(series)
    ax.set_xticks(list(range(1, k + 1)))
    ax.set_xticklabels([plain(name) for name, _ in series])
    ax.set_xlim(0.4, k + 0.6)


def need_spread(series, what):
    for name, v in series:
        if np.std(v, ddof=1) == 0:
            raise ValueError(f"{name} の値がすべて同じため、{what}を描けません")


# ---------------------------------------------------------------------
# 独立2群のグラフ（series = [(ラベル, 配列), (ラベル, 配列)]）
# ---------------------------------------------------------------------
def draw_hist(ax, series):
    edges = np.histogram_bin_edges(np.concatenate([v for _, v in series]), bins="auto")
    for i, (name, v) in enumerate(series):
        weights = np.full(len(v), 100.0 / len(v))  # 群ごとに合計100%（件数が違う群を比べやすい）
        ax.hist(v, bins=edges, weights=weights, color=COLORS[i % len(COLORS)], alpha=0.6,
                edgecolor="white", label=plain(name))
    ax.set_xlabel("Value")
    ax.set_ylabel("Percent")
    ax.legend(frameon=False, fontsize=9)


def draw_kde(ax, series):
    need_spread(series, "KDE")
    for i, (name, v) in enumerate(series):
        c = COLORS[i % len(COLORS)]
        kde = sps.gaussian_kde(v)
        bw = kde.factor * np.std(v, ddof=1)
        grid = np.linspace(v.min() - 3 * bw, v.max() + 3 * bw, 400)
        ax.plot(grid, kde(grid), color=c, linewidth=2, label=plain(name))
        # rug: データの位置を、軸の下端に短い線で示す
        ax.vlines(v, 0, 0.05, transform=ax.get_xaxis_transform(), color=c, alpha=0.5, linewidth=1)
    ax.set_xlabel("Value")
    ax.set_ylabel("Density")
    ax.legend(frameon=False, fontsize=9)


def draw_ecdf(ax, series):
    for i, (name, v) in enumerate(series):
        s = np.sort(v)
        y = np.arange(1, len(s) + 1) / len(s)
        ax.step(np.r_[s[0], s], np.r_[0.0, y], where="post", color=COLORS[i % len(COLORS)],
                linewidth=2, label=plain(name))
    ax.set_xlabel("Value")
    ax.set_ylabel("Proportion")
    ax.set_ylim(0, 1.02)
    ax.legend(frameon=False, fontsize=9)


def draw_box(ax, series):
    bp = ax.boxplot([v for _, v in series], patch_artist=True, widths=0.5,
                    medianprops=dict(color="black", linewidth=1.5),
                    flierprops=dict(marker="o", markersize=4, markerfacecolor="none", markeredgecolor="#555555"))
    for i, patch in enumerate(bp["boxes"]):
        patch.set_facecolor(COLORS[i % len(COLORS)])
        patch.set_alpha(0.6)
    group_ticks(ax, series)
    ax.set_ylabel("Value")


def draw_strip(ax, series):
    rng = np.random.RandomState(0)  # ジッター（横のばらつき）は毎回同じ
    for i, (name, v) in enumerate(series):
        ax.scatter(i + 1 + rng.uniform(-0.2, 0.2, len(v)), v, s=16, alpha=0.7,
                   color=COLORS[i % len(COLORS)], linewidths=0)
    group_ticks(ax, series)
    ax.set_ylabel("Value")


def draw_violin(ax, series):
    need_spread(series, "バイオリン")
    parts = ax.violinplot([v for _, v in series], positions=list(range(1, len(series) + 1)),
                          widths=0.8, showmedians=True, showextrema=False)
    for i, body in enumerate(parts["bodies"]):
        body.set_facecolor(COLORS[i % len(COLORS)])
        body.set_edgecolor(COLORS[i % len(COLORS)])
        body.set_alpha(0.6)
    parts["cmedians"].set_color("black")
    group_ticks(ax, series)
    ax.set_ylabel("Value")


def draw_meanci(ax, series):
    for i, (name, v) in enumerate(series):
        n = len(v)
        half = sps.t.ppf(0.975, n - 1) * np.std(v, ddof=1) / np.sqrt(n)
        ax.errorbar([i + 1], [np.mean(v)], yerr=[half], fmt="o", color=COLORS[i % len(COLORS)],
                    capsize=6, linewidth=2, markersize=7, markerfacecolor="white")
    group_ticks(ax, series)
    ax.set_ylabel("Average")


# ---------------------------------------------------------------------
# x→y のグラフ（x, y は同じ長さの配列）
# ---------------------------------------------------------------------
def regression(x, y):
    if np.std(x) == 0:
        raise ValueError("x の値がすべて同じため、回帰直線を求められません")
    res = sps.linregress(x, y)
    return res.intercept, res.slope, res.rvalue


def draw_scatter(ax, x, y, lx, ly):
    ax.scatter(x, y, s=22, alpha=0.7, color=COLORS[0], linewidths=0)
    ax.set_xlabel(plain(lx))
    ax.set_ylabel(plain(ly))


def draw_regress(ax, x, y, lx, ly):
    a, b, r = regression(x, y)
    n = len(x)
    xbar = np.mean(x)
    sxx = np.sum((x - xbar) ** 2)
    s = np.sqrt(np.sum((y - (a + b * x)) ** 2) / (n - 2)) if n > 2 else 0.0
    grid = np.linspace(x.min(), x.max(), 200)
    fit = a + b * grid
    se = s * np.sqrt(1 / n + (grid - xbar) ** 2 / sxx)  # 回帰直線の平均値の95%信頼帯（t分布）
    t_crit = sps.t.ppf(0.975, n - 2)
    ax.fill_between(grid, fit - t_crit * se, fit + t_crit * se, color=COLORS[0], alpha=0.2, linewidth=0)
    ax.scatter(x, y, s=22, alpha=0.7, color=COLORS[0], linewidths=0)
    ax.plot(grid, fit, color=COLORS[0], linewidth=2)
    ax.set_xlabel(plain(lx))
    ax.set_ylabel(plain(ly))
    ax.set_title(f"Regression line with 95% CI band (r = {r:.3f})")


def draw_resid(ax, x, y, lx, ly):
    a, b, _ = regression(x, y)
    ax.scatter(x, y - (a + b * x), s=22, alpha=0.7, color=COLORS[0], linewidths=0)
    ax.axhline(0, color="gray", linestyle="--", linewidth=1.5, zorder=0)
    ax.set_xlabel(plain(lx))
    ax.set_ylabel("Residual (y - fitted)")


# 図のサイズは 480x360。2つのパネルを横並びにしても文字が小さくなりすぎないよう、classical-means（640幅）より小さくしてある
# kind -> (描く関数, タイトル, 縦の罫線も出すか)
INDEP_DRAWERS = {
    "hist": (draw_hist, "Histogram (percent)", False),
    "kde": (draw_kde, "KDE + rug", False),
    "ecdf": (draw_ecdf, "ECDF", False),
    "box": (draw_box, "Box plot", False),
    "strip": (draw_strip, "Strip plot", False),
    "violin": (draw_violin, "Violin plot", False),
    "meanci": (draw_meanci, "Average with 95% CI", False),
}
XY_DRAWERS = {
    "scatter": (draw_scatter, "Scatter plot", True),
    "regress": (draw_regress, None, True),
    "resid": (draw_resid, "Residual plot", True),
}


def draw_chart(view, kind, xs, ys, lx, ly):
    try:
        x, y = to_arrays(xs, ys)
        if view == "indep":
            # 空欄の群は使わない（1群だけでも描ける）。入っている群は2件以上が必要
            series = [(name, v) for name, v in [(lx, x), (ly, y)] if len(v) > 0]
            if not series:
                raise ValueError("データを入力してください")
            check_series(series)
            draw, title, grid_x = INDEP_DRAWERS[kind]
        elif view == "xy":
            check_pairs(x, y, lx, ly)
            draw, title, grid_x = XY_DRAWERS[kind]
        else:
            raise ValueError("視点の指定が正しくありません")

        fig, ax = new_fig(480, 360)
        style_axes(ax, grid_y=True, grid_x=grid_x)
        if view == "indep":
            draw(ax, series)
        else:
            draw(ax, x, y, lx, ly)
        if title:
            ax.set_title(title)
        fig.tight_layout()
        return json.dumps({"svg": to_svg(fig)})
    except ValueError as e:
        plt.close("all")
        return json.dumps({"error": str(e)})


# ---------------------------------------------------------------------
# 要約統計量・相関と回帰（details）
# ---------------------------------------------------------------------
def plain_table(headers, rows):
    """値を文字にしてある表（1列目だけラベル扱い）"""
    head = "".join(f"<th>{h}</th>" for h in headers)
    body = "".join(
        "<tr>" + "".join(f'<td class="col-label">{c}</td>' if j == 0 else f"<td>{c}</td>"
                         for j, c in enumerate(row)) + "</tr>"
        for row in rows)
    return f'<table class="summary-table"><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>'


def summarize(xs, ys, lx, ly):
    try:
        x, y = to_arrays(xs, ys)
        rows = []
        for name, v in [(lx, x), (ly, y)]:
            if len(v) == 0:
                continue
            q1, q2, q3 = np.percentile(v, [25, 50, 75])
            std_unbiased = float(np.std(v, ddof=1)) if len(v) > 1 else None
            rows.append([html.escape(name), len(v), np.mean(v), np.std(v, ddof=0), std_unbiased,
                         np.min(v), q1, q2, q3, np.max(v)])
        summary = html_table(
            ["Variable", "N", "Mean", "Std", "Unbiased Std", "Min", "25%", "50%", "75%", "Max"],
            ["text", "int"] + ["f2"] * 8, rows)

        corr, note = "", ""
        if len(x) == 0 or len(y) == 0:
            note = "x と y の両方にデータがあるときだけ、相関・回帰を表示します。"
        elif len(x) != len(y):
            note = f"x と y の件数が違う（{len(x)}件と{len(y)}件）ため、相関・回帰は表示しません。"
        elif len(x) < 3:
            note = "相関・回帰には3件以上のペアが必要です。"
        elif np.std(x) == 0 or np.std(y) == 0:
            note = "x または y の値がすべて同じため、相関・回帰は計算できません。"
        else:
            res = sps.linregress(x, y)
            rho = float(sps.spearmanr(x, y)[0])
            corr = plain_table(
                ["N", "Pearson r", "Spearman ρ", "R²", "Slope (y per x)", "Intercept"],
                [[f"{len(x):,}", f"{res.rvalue:.3f}", f"{rho:.3f}", f"{res.rvalue ** 2:.3f}",
                  f"{res.slope:.4g}", f"{res.intercept:.4g}"]])
        return json.dumps({"summary": summary, "corr": corr, "corr_note": note})
    except ValueError as e:
        return json.dumps({"error": str(e)})


# ---------------------------------------------------------------------
# 分布の当てはめ（details。重い計算なので、専用のRunボタンで別に実行する）
# ---------------------------------------------------------------------
LOC_FIXED = ("Exponential", "HalfNormal", "HalfCauchy", "Pareto")  # 左端を0に固定して推定する分布


def candidate_distributions(v):
    dists = {"Normal": sps.norm, "Student_t": sps.t, "Cauchy": sps.cauchy}
    lo, hi = np.min(v), np.max(v)
    if lo >= 0:
        dists.update({
            "Exponential": sps.expon, "Gamma": sps.gamma, "LogNormal": sps.lognorm,
            "Weibull": sps.weibull_min, "Pareto": sps.pareto,
            "HalfNormal": sps.halfnorm, "HalfCauchy": sps.halfcauchy,
        })
    if lo >= 0 and hi <= 1:
        dists.update({"Beta": sps.beta, "Uniform": sps.uniform})
    return dists


def fit_one(v, name, dist):
    if name in LOC_FIXED:
        params = dist.fit(v, floc=0)
        k = dist.numargs + 1  # 自由パラメータ数（loc を固定した分を引く）
    else:
        params = dist.fit(v)
        k = dist.numargs + 2  # 形状 + loc + scale
    log_lik = float(np.sum(dist.logpdf(v, *params)))
    if not np.isfinite(log_lik):
        raise ValueError("対数尤度が計算できません")
    n = len(v)
    d_stat, _ = sps.kstest(v, dist.cdf, args=params)
    return 2 * k - 2 * log_lik, k * np.log(n) - 2 * log_lik, float(d_stat)


def fit_table(rows):
    """Distribution | AIC | BIC | KS D（AIC の小さい順）。各列の最小値を黄色（is-sig）にする"""
    best = [min(r[j] for r in rows) for j in (1, 2, 3)]
    body = []
    for r in rows:
        cells = [f'<td class="col-label">{r[0]}</td>']
        for j, fmt in ((1, ".2f"), (2, ".2f"), (3, ".4f")):
            cls = ' class="is-sig"' if r[j] == best[j - 1] else ""
            cells.append(f"<td{cls}>{r[j]:{fmt}}</td>")
        body.append("<tr>" + "".join(cells) + "</tr>")
    return ('<table class="summary-table"><thead><tr><th>Distribution</th><th>AIC</th><th>BIC</th>'
            f'<th>KS D</th></tr></thead><tbody>{"".join(body)}</tbody></table>')


def fit_distributions(names, groups):
    try:
        out = []
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            for name, g in zip(list(names), list(groups)):
                v = np.array([float(a) for a in g])
                if len(v) < 5:
                    raise ValueError(f"{name} は5件以上のデータが必要です")
                if np.std(v) == 0:
                    raise ValueError(f"{name} の値がすべて同じため、当てはめできません")
                rows, skipped = [], []
                for dname, dist in candidate_distributions(v).items():
                    try:
                        aic, bic, d_stat = fit_one(v, dname, dist)
                        rows.append((dname, float(aic), float(bic), d_stat))
                    except Exception:
                        skipped.append(dname)
                if not rows:
                    raise ValueError(f"{name} はどの分布も当てはめできませんでした")
                rows.sort(key=lambda r: r[1])
                out.append({"name": name, "n": len(v), "table": fit_table(rows), "skipped": skipped})
        return json.dumps({"fits": out})
    except ValueError as e:
        return json.dumps({"error": str(e)})
`;
