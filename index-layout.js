/* =====================================================================
   index-layout.js — トップページ（index.html）専用
   ・共有ボタンを #share の中に作る（Author 行の並び）
   ・配下ページは page-layout.js が目次の上に作る。こちらは index だけ。
   ・SHARE（共有先の定義）と URL・コピーの処理は page-layout.js と同じ内容のコピー。
     共有先を増減する・直すときは両方直すこと。
   ===================================================================== */
(function () {
  'use strict';

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }

  // 共有ボタン（配列の順番がそのまま表示順）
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
    var wrap = document.getElementById('share');
    if (!wrap) return;

    var page = sharePageUrl();
    var title = document.title;
    wrap.appendChild(el('span', { 'class': 'share-label', 'aria-hidden': 'true' }, SHARE_LABEL));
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
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderShare);
  else renderShare();
})();
