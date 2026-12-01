/*
  Web ツール（JSON・XML のフォーマッター・差分比較）の共通の部品。
  - 差分の計算（行ごと → 変わった行どうしは文字ごと。LCS = いちばん長く共通する並びを使う）
  - 画面の動き（入力に合わせて整形・差分を出す、コピー、入れ替え、サンプル など）
  ツールごとの違い（読み取りと整形）は json.js・xml.js から FriegenDiffTool.create() に渡す。
  入力はすべてブラウザの中だけで処理し、どこにも送らない。
*/
(function (global) {
  "use strict";

  // 計算量の上限（これを超えると重くなるので、行ごと・文字ごとの比較をあきらめる）
  var MAX_LINE_CELLS = 4000000;
  var MAX_CHAR_CELLS = 200000;

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // a と b の LCS の長さの表（後ろから作る）
  function lcsTable(a, b) {
    var m = a.length, n = b.length, i, j;
    var dp = new Array(m + 1);
    for (i = 0; i <= m; i++) dp[i] = new Int32Array(n + 1);
    for (i = m - 1; i >= 0; i--) {
      for (j = n - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    return dp;
  }

  // 並び a → b の違いを、each(type, item) で前から順に知らせる（type: equal / remove / add）
  function walkDiff(a, b, each) {
    var dp = lcsTable(a, b), i = 0, j = 0, m = a.length, n = b.length;
    while (i < m && j < n) {
      if (a[i] === b[j]) { each("equal", a[i]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { each("remove", a[i]); i++; }
      else { each("add", b[j]); j++; }
    }
    while (i < m) { each("remove", a[i]); i++; }
    while (j < n) { each("add", b[j]); j++; }
  }

  function diffLines(a, b) {
    if (a.length * b.length > MAX_LINE_CELLS) return null;
    var out = [];
    walkDiff(a, b, function (type, text) { out.push({ type: type, text: text }); });
    return out;
  }

  // 1行の中の違い（同じ種類が続く文字はまとめる）
  function diffChars(a, b) {
    if (a.length * b.length > MAX_CHAR_CELLS) return [{ type: "remove", text: a }, { type: "add", text: b }];
    var segs = [], buf = "", bufType = null;
    function flush() { if (buf) segs.push({ type: bufType, text: buf }); buf = ""; bufType = null; }
    // Array.from で分けると、絵文字など2つ分の文字も1文字として比べられる
    var split = Array.from ? function (s) { return Array.from(s); } : function (s) { return s.split(""); };
    walkDiff(split(a), split(b), function (type, ch) {
      if (bufType !== type) { flush(); bufType = type; }
      buf += ch;
    });
    flush();
    return segs;
  }

  // 消えた行と増えた行が続くところは、組にして文字ごとの違いも付ける
  function pairChanges(lines) {
    var out = [], i = 0, k;
    while (i < lines.length) {
      if (lines[i].type !== "remove") { out.push(lines[i]); i++; continue; }
      var removes = [], adds = [];
      while (i < lines.length && lines[i].type === "remove") removes.push(lines[i++]);
      while (i < lines.length && lines[i].type === "add") adds.push(lines[i++]);
      var pairs = Math.min(removes.length, adds.length);
      for (k = 0; k < pairs; k++) {
        var segs = diffChars(removes[k].text, adds[k].text);
        out.push({ type: "remove", text: removes[k].text, segs: segs.filter(function (s) { return s.type !== "add"; }) });
        out.push({ type: "add", text: adds[k].text, segs: segs.filter(function (s) { return s.type !== "remove"; }) });
      }
      for (k = pairs; k < removes.length; k++) out.push(removes[k]);
      for (k = pairs; k < adds.length; k++) out.push(adds[k]);
    }
    return out;
  }

  // 差分を HTML にする。左に A・B それぞれの行番号を出す
  function renderDiff(items) {
    var html = "", la = 0, lb = 0, added = 0, removed = 0;
    items.forEach(function (it) {
      var marker = " ", na = "", nb = "";
      if (it.type === "equal") { na = ++la; nb = ++lb; }
      else if (it.type === "remove") { na = ++la; marker = "−"; removed++; }
      else { nb = ++lb; marker = "+"; added++; }
      var content = it.segs
        ? it.segs.map(function (s) {
            var t = escapeHtml(s.text);
            return s.type === "equal" ? t : '<mark class="dt-ch-' + s.type + '">' + t + "</mark>";
          }).join("")
        : escapeHtml(it.text);
      html += '<span class="dt-line dt-' + it.type + '">' +
        '<span class="dt-ln" aria-hidden="true">' + na + "</span>" +
        '<span class="dt-ln" aria-hidden="true">' + nb + "</span>" +
        '<span class="dt-mk" aria-hidden="true">' + marker + "</span>" +
        '<span class="dt-tx">' + (content || " ") + "</span></span>";
    });
    return { html: html, added: added, removed: removed };
  }

  function message(el, text, kind) {
    el.innerHTML = '<span class="dt-msg' + (kind ? " dt-msg-" + kind : "") + '">' + escapeHtml(text) + "</span>";
  }

  function selectAll(el) {
    var sel = global.getSelection && global.getSelection();
    if (!sel) return;
    var range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* 何もしない */ }
    document.body.removeChild(ta);
  }

  /*
    opts:
      root    … ツールの外枠の要素
      noun    … "JSON" / "XML"（文言に使う）
      parse(text) → { state: "empty" } | { state: "error", message } | { state: "ok", render(indent, sort) → 文字列 }
        indent: 2・4、または -1（minify）
      sample  … [A の文字列, B の文字列]
      sortWord … 「キー」「属性」（一致したときの文言に使う）
  */
  function create(opts) {
    var root = opts.root;
    function $(role) { return root.querySelector('[data-role="' + role + '"]'); }
    var inputA = $("input-a"), inputB = $("input-b");
    var outputA = $("output-a"), outputB = $("output-b");
    var diffOut = $("diff"), diffStat = $("diff-stat");
    var indentSel = $("indent"), sortOut = $("sort-output"), sortDiff = $("sort-diff");

    function showOutput(el, input, parsed, indent, sort, label) {
      el.classList.remove("dt-error-state");
      input.classList.toggle("dt-error", parsed.state === "error");
      input.setAttribute("aria-invalid", parsed.state === "error" ? "true" : "false");
      if (parsed.state === "empty") { message(el, label + " に " + opts.noun + " を入れると、ここに整形した結果が出ます"); return parsed; }
      if (parsed.state === "error") {
        el.classList.add("dt-error-state");
        el.textContent = opts.noun + " の書き方に誤りがあります\n" + parsed.message;
        return parsed;
      }
      try {
        el.textContent = parsed.render(indent, sort);
      } catch (e) {
        el.classList.add("dt-error-state");
        el.textContent = "整形できませんでした\n" + e.message;
        return { state: "error", message: e.message };
      }
      return parsed;
    }

    function update() {
      var indent = parseInt(indentSel.value, 10);
      if (isNaN(indent)) indent = 2;
      var pa = showOutput(outputA, inputA, opts.parse(inputA.value), indent, sortOut.checked, "入力 A");
      var pb = showOutput(outputB, inputB, opts.parse(inputB.value), indent, sortOut.checked, "入力 B");
      diffStat.textContent = "";

      if (pa.state !== "ok" || pb.state !== "ok") {
        message(diffOut, "A と B の両方に正しい " + opts.noun + " を入れると、違いがここに出ます");
        return;
      }
      // 差分は minify のときも 2 字下げで比べる（1行だと違いが分からないため）
      var di = indent < 0 ? 2 : indent;
      var a = pa.render(di, sortDiff.checked), b = pb.render(di, sortDiff.checked);
      if (a === b) {
        message(diffOut, sortDiff.checked ? "✓ 一致しています（" + opts.sortWord + "の順番は無視して比較）" : "✓ 完全に一致しています", "ok");
        diffStat.textContent = "一致";
        return;
      }
      var lines = diffLines(a.split("\n"), b.split("\n"));
      if (!lines) { message(diffOut, "入力が大きすぎるため、差分の計算をやめました"); return; }
      var r = renderDiff(pairChanges(lines));
      diffOut.innerHTML = r.html;
      diffStat.innerHTML = '<span class="dt-stat-add">+' + r.added + '</span> <span class="dt-stat-rm">−' + r.removed + "</span>";
    }

    var timer = null;
    function schedule() { clearTimeout(timer); timer = setTimeout(update, 150); }
    inputA.addEventListener("input", schedule);
    inputB.addEventListener("input", schedule);
    [indentSel, sortOut, sortDiff].forEach(function (el) { el.addEventListener("change", update); });

    // 結果の欄: クリックで選べるようにし、Ctrl / ⌘ + A でその欄だけを全部選ぶ
    [outputA, outputB, diffOut].forEach(function (el) {
      el.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) { e.preventDefault(); selectAll(el); }
      });
    });

    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action");
      if (action === "clear") {
        inputA.value = ""; inputB.value = ""; update(); inputA.focus();
      } else if (action === "swap") {
        var t = inputA.value; inputA.value = inputB.value; inputB.value = t; update();
      } else if (action === "sample") {
        inputA.value = opts.sample[0]; inputB.value = opts.sample[1]; update();
      } else if (action === "copy") {
        var target = $(btn.getAttribute("data-target"));
        if (!target || target.querySelector(".dt-msg")) return;
        copyText(target.textContent || "").then(function () {
          var orig = btn.getAttribute("data-label") || btn.textContent;
          btn.setAttribute("data-label", orig);
          btn.textContent = "✓ コピーしました";
          setTimeout(function () { btn.textContent = orig; }, 1200);
        });
      }
    });

    update();
  }

  global.FriegenDiffTool = { create: create, diffLines: diffLines, diffChars: diffChars, escapeHtml: escapeHtml };
})(window);
