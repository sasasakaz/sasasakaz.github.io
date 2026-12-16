/*!
 * page-layout.js — 3カラムレイアウト（左: ページ一覧 / 中央: 本文 / 右: 目次）
 *
 * 使い方（各ページ）
 *   1. <body class="layout-3col"> にする
 *   2. <head> に <script src="page-layout.js" defer></script> を入れる
 *   3. 本文を <main id="content"> で囲み、左右に <nav id="site-nav"> / <nav id="page-toc"> を置く
 *   4. 標準（下の A/B）のページは、左右の開閉状態を復元する短い <script> を <head> に入れる
 *      （ちらつき防止。ml-for-structured-data.html の <head> のものと同じ。ドロワー型には不要）
 *
 * 4つの型（詳しくは page-common.css 冒頭）
 *                 目次あり                  目次なし
 *   標準          A: layout-3col            B: layout-3col（#page-toc と #btn-right を置かない）
 *   ドロワー型    C: layout-3col l3-drawer  D: layout-3col l3-drawer（#page-toc と #btn-right を置かない）
 *
 *   ・標準: 広い画面では左右を常設し、閉じても本文の幅と位置は変わらない。狭い画面ではドロワー。
 *   ・ドロワー型: 画面幅に関係なく、左右カラムは閉じた状態から、ボタンで本文に重ねて開く（オーバーレイ）。
 *
 * 上部バー中央(#topbar-title)の表示
 *   ・目次あり(A/C): いま読んでいる章の名前を出す。
 *   ・目次なし(B/D): 本文の h1 が上部バーの下に隠れたときだけ、ページ名を出す。
 *     対象は「#topbar-title と #content #header h1 の両方があるページ」。どちらかがなければ何もしない
 *     （markdown-converter は #topbar-title を置かないので対象外）。
 *     バーに出す文字を変えたいときは <h1 data-topbar-title="短い名前"> にする（なければ h1 の文字を使う）。
 *
 * 共有ボタン: #page-toc があるページでは、目次の一番上（Contents の上）に共有ボタンを出す。
 *   増減・順番・文言は下の SHARE を編集する。目次がない(#page-toc を置かない)ページには出ない。
 *
 * ページを追加したとき: 下の SITE_NAV に1行足すだけでよい。
 */
(function () {
  'use strict';

  /* ===================== 設定 ===================== */

  // 一覧のパスは「トップページ基準」で書く（pages/xxx.html）。
  // このスクリプトを使うページは pages/ 配下にあるため、先頭に LINK_BASE を付けて解決する。
  // （トップページ側で使う場合は '' にする）
  var LINK_BASE = '../';

  var HOME = ['🏠 Home', ''];

  var SITE_NAV = [
    {
      group: 'Articles',
      items: [
        ['📘 AI 70年', 'pages/ai-70-years.html'],
        ['📈 統計的推測', 'pages/statistical-inference.html'],
        ['📈 統計的推測その2', 'pages/statistical-inference-2.html'],
        ['🤖 機械学習の歴史', 'pages/ml-history.html'],
        ['🤖 機械学習の手法', 'pages/ml-for-structured-data.html'],
        ['🤖 機械学習の評価指標', 'pages/ml-evaluation.html'],
        ['🤖 機械学習モデルの解釈', 'pages/ml-interpretation.html'],
        ['🎯 アップリフト（基礎）', 'pages/uplift-basic.html'],
        ['🎯 アップリフト（実践）', 'pages/uplift-advanced.html']
      ]
    },
    {
      group: 'Tools',
      items: [
        ['🦊 Bayesian Means', 'pages/bayesian-means.html'],
        ['🦊 Bayesian Proportions', 'pages/bayesian-props.html'],
        ['🦁 Classical Means', 'pages/classical-means.html'],
        ['🦁 Classical Proportions', 'pages/classical-props.html'],
        ['🐶 Markdown Converter', 'pages/markdown-converter.html'],
        ['🐯 Diff Viewer', 'pages/diff-viewer.html'],
        ['🦉 Data Look', 'pages/data-look.html'],
        ['🐿️ List Formatter', 'pages/list-formatter.html'],
        ['🦄 Color Comparison', 'pages/color-comparison.html'],
        ['💬 Dify', 'pages/dify.html'],
        ['🐹 Amazon Clean', 'pages/amazon-clean.html'],
        ['🐼 QR Code Creator', 'pages/qr-code-creator.html']
      ]
    },
    {
      group: 'Others',
      items: [
        ['⭐ Profile', 'pages/profile.html'],
        ['📘 Bookshelf', 'pages/bookshelf.html'],
        ['✉️ Contact', 'pages/contact.html']
      ]
    }
  ];

  // 共有ボタン（目次の上に並べる。配列の順番がそのまま表示順）
  //   label : aria-label / title に使う名前
  //   svg   : アイコン（viewBox 24 の SVG 文字列）。なければ text をそのまま表示する
  //   text  : svg がないときに表示する文字
  //   hover : ホバー時の文字（アイコン）の色（普段は目次の文字色に寄せたグレー）
  //   hoverBg / hoverFg : ホバー時に背景を塗り、文字を白抜きにしたいとき（hover より優先）
  //   href  : 共有先のURL。page=共有するページのURL(ハッシュなし) / title=ページ名 を受け取る。null を返すとボタンを出さない
  //   copy  : true なら共有先を開かず、ページのURLをクリップボードにコピーする
  var SHARE_LABEL = 'Share';
  var ICON_BASE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">';
  var ICON_STROKE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
  var SHARE = [
    {
      id: 'x', label: 'Xで共有', hoverBg: '#000000', hoverFg: '#ffffff',
      svg: ICON_BASE + '<path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"/></svg>',
      href: function (page, title) {
        return 'https://x.com/intent/tweet?url=' + encodeURIComponent(page) + '&text=' + encodeURIComponent(title);
      }
    },
    {
      // LINE 公式ガイドラインは「公式アイコンを改変せずに使う」か「LINE指定の文言を使う」ことを求めている。
      // グレー化したロゴは改変にあたりそうなので、公式アイコンの素材を用意するまでは文言で表示する。
      id: 'line', label: 'LINEで送る', text: 'LINEで送る', hoverBg: '#06C755', hoverFg: '#ffffff',
      href: function (page) {
        return 'https://social-plugins.line.me/lineit/share?url=' + encodeURIComponent(page);
      }
    },
    {
      id: 'hatena', label: 'はてなブックマークに追加', hover: '#00A4DE',
      svg: ICON_BASE + '<path d="M20.47 0C22.42 0 24 1.58 24 3.53v16.94c0 1.95-1.58 3.53-3.53 3.53H3.53C1.58 24 0 22.42 0 20.47V3.53C0 1.58 1.58 0 3.53 0h16.94zm-3.705 14.47c-.78 0-1.41.63-1.41 1.41s.63 1.414 1.41 1.414 1.41-.645 1.41-1.425-.63-1.41-1.41-1.41zM8.61 17.247c1.2 0 2.056-.042 2.58-.12.526-.084.976-.222 1.32-.412.45-.232.78-.564 1.02-.99s.36-.915.36-1.48c0-.78-.21-1.403-.63-1.87-.42-.48-.99-.734-1.74-.794.66-.18 1.156-.45 1.456-.81.315-.344.465-.824.465-1.424 0-.48-.103-.885-.3-1.26-.21-.36-.493-.645-.883-.87-.345-.195-.735-.315-1.215-.405-.464-.074-1.29-.12-2.474-.12H5.654v10.486H8.61zm.736-4.185c.705 0 1.185.088 1.44.262.27.18.39.495.39.93 0 .405-.135.69-.42.855-.27.18-.765.254-1.44.254H8.31v-2.297h1.05zm8.656.706v-7.06h-2.46v7.06H18zM8.925 9.08c.71 0 1.185.08 1.432.24.245.16.367.435.367.83 0 .38-.13.646-.39.804-.265.154-.747.232-1.452.232h-.57V9.08h.615z"/></svg>',
      href: function (page) {
        // はてブのエントリーページ: https は /entry/s/ホスト/パス、http は /entry/ホスト/パス
        var m = /^(https?):\/\/(.+)$/.exec(page);
        if (!m) return null;
        return 'https://b.hatena.ne.jp/entry/' + (m[1] === 'https' ? 's/' : '') + m[2];
      }
    },
    {
      id: 'copy', label: 'URLをコピー', copy: true, hover: '',
      svg: ICON_STROKE + ' class="icon-link"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>' +
        '<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>' +
        ICON_STROKE + ' class="icon-check"><path d="M20 6 9 17l-5-5"/></svg>'
    }
  ];
  var SHARE_COPIED = 'コピーしました';
  var SHARE_COPY_FAILED = 'コピーできませんでした';
  var SHARE_STATUS_MS = 2000;               // コピー結果の表示時間

  var TOC_SELECTOR = 'h1, h2, h3';              // 目次に出す見出し
  var ACTIVE_OFFSET = 80;                   // この位置(px)より上に来た最後の見出しを「現在地」とする
  var STORAGE_KEY = 'layout3col.v1';        // <head> の早期スクリプトと同じキーにする
  var WIDE_QUERY = '(min-width: 1150px)';   // CSS のブレークポイントと揃える

  /* ===================== 共通 ===================== */

  var root = document.documentElement;
  var mq = window.matchMedia(WIDE_QUERY);
  var state = loadState();

  // ドロワー型(body.l3-drawer)かどうか。画面幅に関係なく、ドロワー(オーバーレイ)として動かす。
  function isDrawerType() {
    var c = document.body.classList;
    return c.contains('l3-drawer');
  }

  // 広い画面で左右を並べる（常設する）動作かどうか。標準(A/B)の広い画面だけ true。
  function isWide() {
    return mq.matches && !isDrawerType();
  }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }

  function loadState() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { /* 保存できなくても動作には影響しない */ }
  }

  /* ===================== 左: ページ一覧 ===================== */

  function normalizePath(p) {
    return p.replace(/\/index\.html$/, '/');
  }

  function makeLink(label, path, here) {
    var a = el('a', {}, label);
    if (/^https?:\/\//.test(path)) {
      a.href = path;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'external';
    } else {
      a.href = LINK_BASE + path;
      if (normalizePath(new URL(a.href).pathname) === here) {
        a.className = 'current';
        a.setAttribute('aria-current', 'page');
      }
    }
    return a;
  }

  function renderSiteNav() {
    var box = document.getElementById('site-nav');
    if (!box) return;
    var here = normalizePath(location.pathname);
    var frag = document.createDocumentFragment();

    var top = el('div', { 'class': 'site-nav-group' });
    top.appendChild(makeLink(HOME[0], HOME[1], here));
    frag.appendChild(top);

    SITE_NAV.forEach(function (g) {
      var sec = el('div', { 'class': 'site-nav-group' });
      sec.appendChild(el('div', { 'class': 'side-title' }, g.group));
      g.items.forEach(function (it) { sec.appendChild(makeLink(it[0], it[1], here)); });
      frag.appendChild(sec);
    });

    box.textContent = '';
    box.appendChild(frag);
  }

  /* ===================== 右: 目次 ===================== */

  function slugify(s) {
    return s.trim().toLowerCase()
      .replace(/[\s\u3000]+/g, '-')
      .replace(/[^\p{L}\p{N}_-]/gu, '')
      .replace(/^-+|-+$/g, '');
  }

  // id がない見出しにだけ id を自動付与する（既存の id は変更しない）
  function ensureIds(heads) {
    var used = {};
    Array.prototype.forEach.call(document.querySelectorAll('[id]'), function (e) { used[e.id] = true; });
    heads.forEach(function (h, i) {
      if (h.id) return;
      var base = slugify(h.textContent) || ('section-' + (i + 1));
      var id = base, n = 2;
      while (used[id]) id = base + '-' + (n++);
      h.id = id;
      used[id] = true;
    });
  }

  function buildToc() {
    var box = document.getElementById('page-toc');
    var content = document.getElementById('content');
    if (!box || !content) return [];

    var heads = Array.prototype.slice.call(content.querySelectorAll(TOC_SELECTOR));
    ensureIds(heads);

    var list = el('ul', { 'class': 'page-toc-list' });
    var items = heads.map(function (h) {
      var li = el('li', { 'class': 'lv' + h.tagName.charAt(1) });
      var a = el('a', { href: '#' + h.id }, h.textContent.trim());
      li.appendChild(a);
      list.appendChild(li);
      return { heading: h, link: a };
    });

    box.textContent = '';
    box.appendChild(el('div', { 'class': 'side-title' }, 'Contents'));
    box.appendChild(list);

    // 狭い画面では、目次をタップしたら閉じる
    list.addEventListener('click', function (e) {
      if (e.target.closest('a') && !isWide()) closeDrawers();
    });
    return items;
  }

  /* ===================== 右: 共有ボタン（目次の上） ===================== */

  // 共有するURL。canonical があればそれを使い、なければ今のURL。
  // 目次をクリックすると #見出し が付くので、ハッシュは外す。
  function sharePageUrl() {
    var c = document.querySelector('link[rel="canonical"]');
    var u = (c && c.href) || (location.origin + location.pathname + location.search);
    return u.replace(/#.*$/, '');
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    // HTTPS でない環境（ローカル確認など）の代替
    return new Promise(function (resolve, reject) {
      var ta = el('textarea', { readonly: '', 'aria-hidden': 'true' });
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }

  function renderShare() {
    var box = document.getElementById('page-toc');
    if (!box) return;                                   // 目次がないページには出さない

    var page = sharePageUrl();
    var title = document.title;
    var wrap = el('div', { 'class': 'share', role: 'group', 'aria-label': 'このページを共有' });
    wrap.appendChild(el('div', { 'class': 'share-label', 'aria-hidden': 'true' }, SHARE_LABEL));
    var list = el('ul', { 'class': 'share-list' });
    var status = el('div', { 'class': 'share-status', role: 'status', 'aria-live': 'polite' });
    var timer = null;

    function say(msg) {
      status.textContent = msg;
      clearTimeout(timer);
      timer = setTimeout(function () { status.textContent = ''; }, SHARE_STATUS_MS);
    }

    SHARE.forEach(function (s) {
      var node;
      if (s.copy) {
        node = el('button', { type: 'button' });
        node.addEventListener('click', function () {
          copyText(page).then(function () {
            node.classList.add('is-copied');
            say(SHARE_COPIED);
            setTimeout(function () { node.classList.remove('is-copied'); }, SHARE_STATUS_MS);
          }, function () { say(SHARE_COPY_FAILED); });
        });
      } else {
        var href = s.href(page, title);
        if (!href) return;
        node = el('a', { href: href, target: '_blank', rel: 'noopener noreferrer' });
      }
      node.className = 'share-btn share-' + s.id;
      node.setAttribute('aria-label', s.label);
      node.setAttribute('title', s.label);
      if (s.hover) node.style.setProperty('--share-hover', s.hover);
      if (s.hoverBg) node.style.setProperty('--share-hover-bg', s.hoverBg);
      if (s.hoverFg) node.style.setProperty('--share-hover-fg', s.hoverFg);
      if (s.svg) node.innerHTML = s.svg; else node.textContent = s.text || s.label;
      var li = el('li');
      li.appendChild(node);
      list.appendChild(li);
    });

    wrap.appendChild(list);
    wrap.appendChild(status);
    box.insertBefore(wrap, box.firstChild);             // 「Contents」の上
  }

  // 目次を一番上までスクロールし直す（共有ボタンと Contents が見える位置）
  function resetTocScroll(box) {
    if (box.getClientRects().length) box.scrollTop = 0;
  }

  function keepVisible(box, link) {
    if (!box.getClientRects().length) return;
    var b = box.getBoundingClientRect();
    var l = link.getBoundingClientRect();
    if (l.top < b.top + 8) box.scrollTop -= (b.top + 8 - l.top);
    else if (l.bottom > b.bottom - 8) box.scrollTop += (l.bottom - (b.bottom - 8));
  }

  function setupScrollSpy(items) {
    if (!items.length) return;
    var box = document.getElementById('page-toc');
    var title = document.getElementById('topbar-title');
    var current = -2;
    var ticking = false;

    // 非表示（タブで隠れているなど）の見出しは、位置が取れず top が 0 になるので、現在地の判定から外す
    function isShown(h) { return h.getClientRects().length > 0; }

    function update() {
      ticking = false;
      var idx = -1;
      for (var i = 0; i < items.length; i++) {
        if (!isShown(items[i].heading)) continue;
        if (items[i].heading.getBoundingClientRect().top <= ACTIVE_OFFSET) idx = i;
        else break;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
        for (var k = items.length - 1; k >= 0; k--) {
          if (isShown(items[k].heading)) { idx = k; break; }
        }
      }
      if (idx === current) return;
      current = idx;

      items.forEach(function (it, i) {
        var on = (i === idx);
        it.link.classList.toggle('active', on);
        if (on) it.link.setAttribute('aria-current', 'location');
        else it.link.removeAttribute('aria-current');
      });

      // 上部バーには、いま読んでいる章（h2）の名前を出す
      var h2 = '';
      for (var j = idx; j >= 0; j--) {
        if (items[j].heading.tagName === 'H2' && isShown(items[j].heading)) { h2 = items[j].heading.textContent.trim(); break; }
      }
      if (title) title.textContent = h2;

      // 目次を追従させる。keepVisible は「現在地のリンクが見える最小限」しか動かさないので、
      // 先頭に戻ったときは、リンクの上にある共有ボタン・Contents まで見えるよう一番上に戻す
      if (box) {
        if (idx < 0) resetTocScroll(box);
        else {
          if (idx === 0) resetTocScroll(box);
          keepVisible(box, items[idx].link);
        }
      }
    }

    function onScroll() {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    // 本文の表示が切り替わったとき（結果タブなど）。スクロールしなくても見出しの位置が変わるので、現在地を取り直す
    document.addEventListener('l3-content-change', onScroll);
    update();
  }

  /* ===================== 左右の開閉 ===================== */
  // 広い画面: 閉じた状態を localStorage に保存（html に left-closed / right-closed）
  // 狭い画面（と2カラム版）: ドロワーとして開く（html に left-open / right-open）。保存しない。

  var buttons = {
    left: document.getElementById('btn-left'),
    right: document.getElementById('btn-right')
  };

  function isOpen(side) {
    return isWide()
      ? !root.classList.contains(side + '-closed')
      : root.classList.contains(side + '-open');
  }

  function updateAria() {
    ['left', 'right'].forEach(function (side) {
      if (buttons[side]) buttons[side].setAttribute('aria-expanded', String(isOpen(side)));
    });
  }

  function closeDrawers() {
    root.classList.remove('left-open', 'right-open');
    updateAria();
  }

  // 左右を開閉すると中央の幅が変わり、本文の折り返しが変わる。
  // 画面上部あたりにある要素の位置を覚えておき、開閉後に同じ位置へ戻す。
  function keepReadingPosition(change) {
    var content = document.getElementById('content');
    var anchor = null;
    var before = 0;
    if (content) {
      var r = content.getBoundingClientRect();
      anchor = document.elementFromPoint(r.left + r.width / 2, 80);
      if (anchor && !content.contains(anchor)) anchor = null;
      if (anchor) before = anchor.getBoundingClientRect().top;
    }
    change();
    if (anchor) {
      var diff = anchor.getBoundingClientRect().top - before;
      // behavior:'instant' … CSS の scroll-behavior:smooth を無視して即座に移動する
      if (Math.abs(diff) > 1) window.scrollTo({ top: window.scrollY + diff, left: 0, behavior: 'instant' });
    }
  }

  function toggle(side) {
    if (isWide()) {
      keepReadingPosition(function () {
        state[side] = root.classList.toggle(side + '-closed');
      });
      saveState();
    } else {
      var cls = side + '-open';
      var willOpen = !root.classList.contains(cls);
      root.classList.remove('left-open', 'right-open');
      if (willOpen) root.classList.add(cls);
    }
    updateAria();
  }

  // ボタンの見た目: 左 = ハンバーガー、右 = 行頭に点の付いたリスト
  var SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">';
  var ICONS = {
    left: SVG_OPEN + '<path d="M4 6h16M4 12h16M4 18h16"/></svg>',
    right: SVG_OPEN + '<path d="M10 6h10M10 12h10M10 18h10"/>' +
      '<circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none"/>' +
      '<circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/>' +
      '<circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none"/></svg>'
  };
  var LABELS = { left: 'Toggle Primary Sidebar', right: 'Toggle Secondary Sidebar' };

  function decorateButtons() {
    ['left', 'right'].forEach(function (side) {
      var b = buttons[side];
      if (!b) return;
      b.innerHTML = ICONS[side];
      b.setAttribute('aria-label', LABELS[side]);
      b.setAttribute('data-tooltip', LABELS[side]);   // ツールチップは CSS(::after)で表示
    });
  }

  function setupToggles() {
    decorateButtons();
    ['left', 'right'].forEach(function (side) {
      if (buttons[side]) buttons[side].addEventListener('click', function () { toggle(side); });
    });
    var backdrop = document.getElementById('side-backdrop');
    if (backdrop) backdrop.addEventListener('click', closeDrawers);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !isWide()) closeDrawers();
    });
    var onChange = function () { closeDrawers(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
    updateAria();
  }

  /* ===================== 表の横スクロール ===================== */

  function wrapTables() {
    var content = document.getElementById('content');
    if (!content) return;
    Array.prototype.forEach.call(content.querySelectorAll('table'), function (t) {
      if (t.parentElement.classList.contains('table-scroll')) return;
      var w = el('div', { 'class': 'table-scroll' });
      t.parentNode.insertBefore(w, t);
      w.appendChild(t);
    });
  }

  /* ===================== 目次なしページ: 上部バーのページ名 ===================== */
  // 本文の h1 が上部バーの下に隠れたら #topbar-title にページ名を出し、見えたら消す。
  // 目次があるページ（章名を #topbar-title に出す）とは干渉しないよう、目次がないページ(B/D)だけで動かす。
  // 表示・非表示の切り替えは page-common.css（:has(#page-toc) で判定）。

  function setupPageTitle() {
    var box = document.getElementById('topbar-title');
    var h1 = document.querySelector('#content #header h1');
    var bar = document.querySelector('.topbar');
    if (!box || !h1 || !bar || !('IntersectionObserver' in window)) return;
    if (document.getElementById('page-toc')) return;   // 目次があるなら章名の更新と衝突するので何もしない

    var text = (h1.getAttribute('data-topbar-title') || h1.textContent).replace(/\s+/g, ' ').trim();
    if (!text) return;
    box.textContent = text;
    box.setAttribute('aria-hidden', 'true');   // 本文に同じ h1 があるので、読み上げ対象にしない

    // rootMargin には CSS 変数が使えないので、バーの実測値(px)で、バーの下端を監視の上端にする
    var barH = Math.round(bar.getBoundingClientRect().height);
    new IntersectionObserver(function (entries) {
      var e = entries[entries.length - 1];
      var r = e.boundingClientRect;
      // 「バーの上に隠れた」ときだけ表示する（画面の下に外れたときや、高さ0のときは表示しない）
      var gone = !e.isIntersecting && r.height > 0 && !!e.rootBounds && r.top < e.rootBounds.top;
      box.classList.toggle('is-visible', gone);
    }, { rootMargin: '-' + barH + 'px 0px 0px 0px', threshold: 0 }).observe(h1);
  }

  /* ===================== 数式 (KaTeX) ===================== */
  // 本文に $ があるページだけ KaTeX と auto-render を読み込み、$...$ と $$...$$ を数式にする。
  // 数式にしたくない場所には class="no-math" を付ける（markdown-converter の出力欄など）。
  // 見出し(h1〜h3)の中には数式を書かない（目次・上部バーの文字が崩れるため）。
  // バージョンを上げるときは、markdown-converter.html の Preview用head も同じバージョンに揃える。

  var KATEX_BASE = 'https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/';

  function addAsset(tag, props) {
    var e = document.createElement(tag);
    for (var k in props) e[k] = props[k];
    e.crossOrigin = 'anonymous';
    document.head.appendChild(e);
  }

  function setupMath() {
    var content = document.getElementById('content');
    if (!content || content.textContent.indexOf('$') === -1) return;

    addAsset('link', {
      rel: 'stylesheet',
      href: KATEX_BASE + 'katex.min.css',
      integrity: 'sha384-WwGtaC6ywCHxA5cstpj/3+xIZvTez8dq2IcBQaXRkenHZ7FVVq1ZROtURwfbtTlG'
    });
    addAsset('script', {
      src: KATEX_BASE + 'katex.min.js',
      integrity: 'sha384-a1WQdjRj162i159OYq041X6I4K8NenkrI09LlPmiHg0YOb7CR+wJOraXwK9abpnE',
      onload: function () {
        // auto-render は KaTeX 本体の読み込み後に読む
        addAsset('script', {
          src: KATEX_BASE + 'contrib/auto-render.min.js',
          integrity: 'sha384-bjyGPfbij8/NDKJhSGZNP/khQVgtHUE5exjm4Ydllo42FwIgYsdLO2lXGmRBf5Mz',
          onload: function () {
            renderMathInElement(content, {
              delimiters: [
                { left: '$$', right: '$$', display: true },
                { left: '$', right: '$', display: false }
              ],
              ignoredClasses: ['no-math'],
              throwOnError: false
            });
          }
        });
      }
    });
  }

  /* ===================== 初期化 ===================== */

  function init() {
    renderSiteNav();
    var items = buildToc();
    renderShare();   // buildToc の後（buildToc が #page-toc を作り直すため）
    wrapTables();
    setupToggles();
    setupScrollSpy(items);
    setupPageTitle();
    setupMath();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
