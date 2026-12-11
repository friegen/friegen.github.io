/*
  テキスト比較・差分チェック（/dev-tools/text-diff/）の動き。見た目は style.css（共通）と text-diff.css。
  - 行の差分: 両方に1回ずつだけ出る行を目印にして分け（patience diff）、残りを Myers の方法で比べる。
    数万行でも速いように、計算量に上限を設け、超えた部分は「まとめて変わった」として扱う（画面に「一部は簡略化」と出す）。
  - 行の中の違い: 文字ごと（または単語ごと）に Myers で比べ、細切れになりすぎないように短い一致をまとめる。
  - 大きい入力は、このファイルを Web Worker として読み込み、裏で計算する（document がないときは計算だけをする）。
  - 表示は 250 行ずつのかたまりに分け、見えるところから順に作る（数万行でも固まらないように）。
  入力はすべてブラウザの中だけで処理し、どこにも送らない。
*/
(function (global) {
  "use strict";

  var MAX_D_LINES = 2000;   // 行の Myers で許す編集の数（これを超えた部分は簡略化）
  var MAX_D_TOKENS = 1200;  // 行の中の Myers で許す編集の数
  var MAX_TOKENS = 30000;   // これより長い行は、行の中の違いを出さない
  var QUICK_D = 64;         // まず Myers で試す編集の数
  var PATIENCE_BUDGET = 3e7;

  // ---------- 計算（Worker でも使う） ----------

  function splitLines(text) {
    var lines = [], eols = [], re = /\r\n|\r|\n/g, last = 0, m;
    while ((m = re.exec(text))) {
      lines.push(text.slice(last, m.index));
      eols.push(m[0]);
      last = re.lastIndex;
    }
    if (last < text.length) { lines.push(text.slice(last)); eols.push(""); }
    return { lines: lines, eols: eols };
  }

  function normalizer(o) {
    return function (s) {
      if (o.width) s = s.normalize("NFKC");
      if (o.caseI) s = s.toLowerCase();
      if (o.ws === "all") s = s.replace(/\s+/g, "");
      else if (o.ws === "trim") s = s.replace(/^\s+|\s+$/g, "");
      return s;
    };
  }

  function lineIds(sp, o, map) {
    var norm = normalizer(o), n = sp.lines.length, ids = new Int32Array(n), i, k, id;
    for (i = 0; i < n; i++) {
      k = norm(sp.lines[i]);
      if (!o.eol) k += "\u0000" + sp.eols[i];
      id = map.get(k);
      if (id === undefined) { id = map.size; map.set(k, id); }
      ids[i] = id;
    }
    return ids;
  }

  // Myers の O(ND) の方法。x・y は数の並び。一致した位置の組を返す（編集が maxD を超えたら null）
  function myers(x, y, maxD) {
    var n = x.length, m = y.length, mi = [], mj = [];
    if (!n || !m) return { i: mi, j: mj };
    var lim = Math.min(n + m, maxD), off = lim + 1;
    var v = new Int32Array(2 * lim + 3), trace = [], d, k, px, py, found = -1;
    outer:
    for (d = 0; d <= lim; d++) {
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (k = -d; k <= d; k += 2) {
        if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) px = v[off + k + 1];
        else px = v[off + k - 1] + 1;
        py = px - k;
        while (px < n && py < m && x[px] === y[py]) { px++; py++; }
        v[off + k] = px;
        if (px >= n && py >= m) { found = d; break outer; }
      }
    }
    if (found < 0) return null;
    px = n; py = m;
    for (d = found; d > 0; d--) {
      var tv = trace[d], base = d + 1;
      k = px - py;
      var pk = (k === -d || (k !== d && tv[k - 1 + base] < tv[k + 1 + base])) ? k + 1 : k - 1;
      var prevX = tv[pk + base], prevY = prevX - pk;
      while (px > prevX && py > prevY) { px--; py--; mi.push(px); mj.push(py); }
      px = prevX; py = prevY;
    }
    while (px > 0 && py > 0) { px--; py--; mi.push(px); mj.push(py); }
    mi.reverse(); mj.reverse();
    return { i: mi, j: mj };
  }

  // 範囲の中で、A・B の両方に1回ずつだけ出る行を目印にする（いちばん長く順番がそろう組）
  function uniqueAnchors(a, a0, a1, b, b0, b1, st) {
    st.budget -= (a1 - a0) + (b1 - b0);
    var map = new Map(), i, j, e;
    for (i = a0; i < a1; i++) {
      e = map.get(a[i]);
      if (!e) map.set(a[i], [1, i, 0, 0]); else e[0]++;
    }
    for (j = b0; j < b1; j++) {
      e = map.get(b[j]);
      if (e) { e[2]++; e[3] = j; }
    }
    var ca = [], cb = [];
    for (i = a0; i < a1; i++) {
      e = map.get(a[i]);
      if (e[0] === 1 && e[2] === 1) { ca.push(i); cb.push(e[3]); }
    }
    if (!ca.length) return [];
    var tails = [], prev = new Int32Array(ca.length), lo, hi, mid, k;
    for (k = 0; k < cb.length; k++) {
      lo = 0; hi = tails.length;
      while (lo < hi) { mid = (lo + hi) >> 1; if (cb[tails[mid]] < cb[k]) lo = mid + 1; else hi = mid; }
      prev[k] = lo > 0 ? tails[lo - 1] : -1;
      tails[lo] = k;
    }
    var out = [];
    for (k = tails[tails.length - 1]; k >= 0; k = prev[k]) out.push([ca[k], cb[k]]);
    return out.reverse();
  }

  // もう片方に一度も出ない行は一致しようがないので、先に外してから Myers で比べる。
  // quick のときは、編集の数が少ないときだけ比べる（多ければ false を返し、何もしない）。
  // そうでないときは、上限を超えたら範囲を同じ割合で区切って比べる（簡略化）
  function myersRange(a, a0, a1, b, b0, b1, maxD, outA, outB, st, quick) {
    if (quick) st.budget -= ((a1 - a0) + (b1 - b0)) * 4;
    var inA = new Set(), inB = new Set(), i, j;
    for (i = a0; i < a1; i++) inA.add(a[i]);
    for (j = b0; j < b1; j++) inB.add(b[j]);
    var xi = [], yj = [];
    for (i = a0; i < a1; i++) if (inB.has(a[i])) xi.push(i);
    for (j = b0; j < b1; j++) if (inA.has(b[j])) yj.push(j);
    if (!xi.length || !yj.length) return true;
    var x = new Int32Array(xi.length), y = new Int32Array(yj.length);
    for (i = 0; i < xi.length; i++) x[i] = a[xi[i]];
    for (j = 0; j < yj.length; j++) y[j] = b[yj[j]];
    var r = myers(x, y, maxD);
    if (r) {
      for (i = 0; i < r.i.length; i++) { outA.push(xi[r.i[i]]); outB.push(yj[r.j[i]]); }
      return true;
    }
    if (quick) return false;
    st.simplified = true;
    var parts = Math.ceil(Math.max(x.length, y.length) / 800), p;
    for (p = 0; p < parts; p++) {
      var xs = Math.floor(p * x.length / parts), xe = Math.floor((p + 1) * x.length / parts);
      var ys = Math.floor(p * y.length / parts), ye = Math.floor((p + 1) * y.length / parts);
      var rp = myers(x.subarray(xs, xe), y.subarray(ys, ye), maxD);
      if (!rp) continue;
      for (i = 0; i < rp.i.length; i++) { outA.push(xi[rp.i[i] + xs]); outB.push(yj[rp.j[i] + ys]); }
    }
    return true;
  }

  // 並び a・b の一致する位置の組を、前から順に返す（再帰を使わず、スタックで進める）
  function diffSeq(a, b, maxD) {
    var outA = [], outB = [], st = { simplified: false, budget: PATIENCE_BUDGET };
    var stack = [[0, a.length, 0, b.length]], t, k;
    while (stack.length) {
      t = stack.pop();
      if (t[0] === -1) { for (k = 0; k < t[3]; k++) { outA.push(t[1] + k); outB.push(t[2] + k); } continue; }
      var a0 = t[0], a1 = t[1], b0 = t[2], b1 = t[3];
      while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { outA.push(a0); outB.push(b0); a0++; b0++; }
      var sa = a1, sb = b1;
      while (sa > a0 && sb > b0 && a[sa - 1] === b[sb - 1]) { sa--; sb--; }
      if (a1 > sa) stack.push([-1, sa, sb, a1 - sa]);
      if (a0 < sa && b0 < sb) {
        // 違いが少なければ、Myers でいちばん短い差分を出す。多いときは、両方に1回だけ出る行で区切る
        if (st.budget > 0 && myersRange(a, a0, sa, b, b0, sb, QUICK_D, outA, outB, st, true)) continue;
        var anchors = st.budget > 0 ? uniqueAnchors(a, a0, sa, b, b0, sb, st) : [];
        if (anchors.length) {
          var pa = sa, pb = sb;
          for (k = anchors.length - 1; k >= 0; k--) {
            stack.push([anchors[k][0] + 1, pa, anchors[k][1] + 1, pb]);
            stack.push([-1, anchors[k][0], anchors[k][1], 1]);
            pa = anchors[k][0]; pb = anchors[k][1];
          }
          stack.push([a0, pa, b0, pb]);
        } else {
          myersRange(a, a0, sa, b, b0, sb, maxD, outA, outB, st, false);
        }
      }
    }
    return { a: outA, b: outB, simplified: st.simplified };
  }

  // 2つのテキストの、一致する行の番号の組
  function computeMatches(textA, textB, o) {
    var map = new Map();
    var ia = lineIds(splitLines(textA), o, map), ib = lineIds(splitLines(textB), o, map);
    var r = diffSeq(ia, ib, MAX_D_LINES);
    return { mA: Int32Array.from(r.a), mB: Int32Array.from(r.b), simplified: r.simplified };
  }

  // Worker として読み込まれたときは、計算だけをする
  if (typeof document === "undefined") {
    global.onmessage = function (e) {
      var d = e.data, r = computeMatches(d.a, d.b, d.o);
      global.postMessage({ id: d.id, mA: r.mA, mB: r.mB, simplified: r.simplified }, [r.mA.buffer, r.mB.buffer]);
    };
    return;
  }

  // ---------- 行の中の違い ----------

  // 1文字: 半角カナ＋濁点、結合文字（é = e＋´）、肌の色・ZWJ でつないだ絵文字、国旗は分けない
  var CHAR_RE = /\p{RI}\p{RI}|(?:[ｦ-ﾝ][ﾞﾟ]?|[\s\S])[\p{M}\u{1F3FB}-\u{1F3FF}]*(?:\u200d[\s\S][\p{M}\u{1F3FB}-\u{1F3FF}]*)*/gu;
  var WORD_RE = /[A-Za-z0-9_À-ɏ０-９Ａ-Ｚａ-ｚ\p{M}]+|[ \t　]+|\p{RI}\p{RI}|(?:[ｦ-ﾝ][ﾞﾟ]?|[\s\S])[\p{M}\u{1F3FB}-\u{1F3FF}]*(?:\u200d[\s\S][\p{M}\u{1F3FB}-\u{1F3FF}]*)*/gu;
  var WS_RE = /^\s+$/;

  function tokenKeys(t, o) {
    var out = new Array(t.length), first = 0, last = t.length - 1, i, s;
    if (o.ws === "trim") {
      while (first < t.length && WS_RE.test(t[first])) first++;
      while (last >= 0 && WS_RE.test(t[last])) last--;
    }
    for (i = 0; i < t.length; i++) {
      s = t[i];
      if (WS_RE.test(s) && (o.ws === "all" || (o.ws === "trim" && (i < first || i > last)))) { out[i] = null; continue; }
      if (o.width) s = s.normalize("NFKC");
      if (o.caseI) s = s.toLowerCase();
      if (o.ws === "all") s = s.replace(/\s+/g, "");
      out[i] = s;
    }
    return out;
  }

  // ops: t=0 同じ（a・b）、1 A だけ（消えた）、2 B だけ（増えた）、3 A の無視した空白、4 B の無視した空白
  function tokenDiff(sa, sb, o, mode) {
    var re = mode === "word" ? WORD_RE : CHAR_RE;
    var ta = sa.match(re) || [], tb = sb.match(re) || [];
    if (ta.length + tb.length > MAX_TOKENS) return null;
    var ka = tokenKeys(ta, o), kb = tokenKeys(tb, o), map = new Map(), fa = [], fb = [], i, j, id;
    function idOf(k) { id = map.get(k); if (id === undefined) { id = map.size; map.set(k, id); } return id; }
    for (i = 0; i < ta.length; i++) if (ka[i] !== null) fa.push(i);
    for (j = 0; j < tb.length; j++) if (kb[j] !== null) fb.push(j);
    var x = new Int32Array(fa.length), y = new Int32Array(fb.length);
    for (i = 0; i < fa.length; i++) x[i] = idOf(ka[fa[i]]);
    for (j = 0; j < fb.length; j++) y[j] = idOf(kb[fb[j]]);
    // 前後の同じところは Myers に渡さない
    var pre = 0, suf = 0;
    while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
    while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
    var r = myers(x.subarray(pre, x.length - suf), y.subarray(pre, y.length - suf), MAX_D_TOKENS) || { i: [], j: [] };
    var mI = [], mJ = [];
    for (i = 0; i < pre; i++) { mI.push(fa[i]); mJ.push(fb[i]); }
    for (i = 0; i < r.i.length; i++) { mI.push(fa[r.i[i] + pre]); mJ.push(fb[r.j[i] + pre]); }
    for (i = suf; i > 0; i--) { mI.push(fa[x.length - i]); mJ.push(fb[y.length - i]); }

    var ops = [], pa = 0, pb = 0;
    function push(t, a, b) {
      var lastOp = ops[ops.length - 1];
      if (lastOp && lastOp.t === t) { lastOp.a += a; lastOp.b += b; }
      else ops.push({ t: t, a: a, b: b });
    }
    function flush(ei, ej) {
      for (; pa < ei; pa++) push(ka[pa] === null ? 3 : 1, ta[pa], "");
      for (; pb < ej; pb++) push(kb[pb] === null ? 4 : 2, "", tb[pb]);
    }
    for (i = 0; i < mI.length; i++) {
      flush(mI[i], mJ[i]);
      push(0, ta[mI[i]], tb[mJ[i]]);
      pa = mI[i] + 1; pb = mJ[i] + 1;
    }
    flush(ta.length, tb.length);
    cleanup(ops);
    return ops;
  }

  // 変わったところに挟まれた短い一致は、変わったところに含める（「の」だけ一致して細切れになるのを防ぐ）
  function cleanup(ops) {
    for (var pass = 0; pass < 8; pass++) {
      var changed = false;
      for (var i = 0; i < ops.length; i++) {
        if (ops[i].t !== 0) continue;
        var d1 = 0, i1 = 0, d2 = 0, i2 = 0, j;
        for (j = i - 1; j >= 0 && ops[j].t !== 0; j--) { if (ops[j].t === 1) d1 += ops[j].a.length; else if (ops[j].t === 2) i1 += ops[j].b.length; }
        if (!d1 && !i1) continue;
        for (j = i + 1; j < ops.length && ops[j].t !== 0; j++) { if (ops[j].t === 1) d2 += ops[j].a.length; else if (ops[j].t === 2) i2 += ops[j].b.length; }
        if (!d2 && !i2) continue;
        var len = ops[i].a.length;
        if (len <= Math.max(d1, i1) && len <= Math.max(d2, i2)) {
          ops.splice(i, 1, { t: 1, a: ops[i].a, b: "" }, { t: 2, a: "", b: ops[i].b });
          changed = true;
        }
      }
      if (!changed) break;
    }
  }

  // 変わったかたまりの中で、似ている行どうしを組にする（2文字ずつの組の重なりで似ているかを測る）。
  // 返すのは表示する順の [A の行, B の行, 組か]（片方だけの行は -1）
  function bigrams(s) {
    s = " " + s.normalize("NFKC").toLowerCase() + " ";
    var m = new Map(), arr = Array.from(s), i, k;
    for (i = 0; i < arr.length - 1; i++) { k = arr[i] + arr[i + 1]; m.set(k, (m.get(k) || 0) + 1); }
    m.total = arr.length - 1;
    return m;
  }
  function similarity(x, y) {
    var common = 0;
    x.forEach(function (c, k) { var d = y.get(k); if (d) common += Math.min(c, d); });
    return 2 * common / (x.total + y.total);
  }
  function alignBlock(la, lb) {
    var n = la.length, m = lb.length, out = [], i, j, k;
    var tooBig = n * m > 2500;
    for (i = 0; i < n && !tooBig; i++) if (la[i].length > 2000) tooBig = true;
    for (j = 0; j < m && !tooBig; j++) if (lb[j].length > 2000) tooBig = true;
    if (!n || !m || tooBig) {
      for (k = 0; k < Math.max(n, m); k++) out.push([k < n ? k : -1, k < m ? k : -1, k < n && k < m]);
      return out;
    }
    var ga = la.map(bigrams), gb = lb.map(bigrams), sim = [], best = [];
    for (i = 0; i <= n; i++) { best.push(new Float64Array(m + 1)); if (i < n) sim.push(new Float64Array(m)); }
    for (i = 0; i < n; i++) for (j = 0; j < m; j++) sim[i][j] = similarity(ga[i], gb[j]);
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        var v = Math.max(best[i + 1][j], best[i][j + 1]);
        if (sim[i][j] >= 0.3) v = Math.max(v, best[i + 1][j + 1] + sim[i][j]);
        best[i][j] = v;
      }
    }
    var ra = [], rb = [];
    function gap() {
      for (k = 0; k < Math.max(ra.length, rb.length); k++) out.push([k < ra.length ? ra[k] : -1, k < rb.length ? rb[k] : -1, false]);
      ra = []; rb = [];
    }
    i = 0; j = 0;
    while (i < n && j < m) {
      if (sim[i][j] >= 0.3 && best[i][j] === best[i + 1][j + 1] + sim[i][j]) { gap(); out.push([i, j, true]); i++; j++; }
      else if (best[i][j] === best[i + 1][j]) ra.push(i++);
      else rb.push(j++);
    }
    while (i < n) ra.push(i++);
    while (j < m) rb.push(j++);
    gap();
    return out;
  }

  // ---------- 表示の部品 ----------

  var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }

  // 空白だけが変わったところは、見える記号にする（· 半角スペース、□ 全角スペース、→ タブ、¤ 幅のない文字）
  function markText(s) {
    if (/^[\s​-‍﻿]+$/.test(s)) {
      return '<span class="td-ws">' + esc(s.replace(/ /g, "·").replace(/　/g, "□").replace(/\t/g, "→").replace(/[​-‍﻿]/g, "¤").replace(/[\r\n]/g, "")) + "</span>";
    }
    return esc(s);
  }

  function sideHtml(ops, side) {
    var html = "", cls = null, buf = "", i, op, text, c;
    function flush() {
      if (!buf) return;
      html += cls ? '<mark class="dt-ch-' + cls + '">' + markText(buf) + "</mark>" : esc(buf);
      buf = "";
    }
    for (i = 0; i < ops.length; i++) {
      op = ops[i];
      if (side === "a") { if (op.t === 2 || op.t === 4) continue; text = op.a; c = op.t === 1 ? "remove" : null; }
      else { if (op.t === 1 || op.t === 3) continue; text = op.b; c = op.t === 2 ? "add" : null; }
      if (c !== cls) { flush(); cls = c; }
      buf += text;
    }
    flush();
    return html;
  }

  function eolName(e) { return e === "\r\n" ? "CRLF" : e === "\n" ? "LF" : e === "\r" ? "CR" : "改行なし"; }

  function eolInfo(text) {
    var crlf = (text.match(/\r\n/g) || []).length;
    var cr = (text.match(/\r/g) || []).length - crlf;
    var lf = (text.match(/\n/g) || []).length - crlf;
    var kinds = [];
    if (crlf) kinds.push("CRLF");
    if (lf) kinds.push("LF");
    if (cr) kinds.push("CR");
    return {
      kind: kinds.length > 1 ? "混在（" + kinds.join("・") + "）" : kinds[0] || "",
      endsNl: /[\r\n]$/.test(text),
      bom: text.charCodeAt(0) === 0xfeff,
      lines: crlf + cr + lf + (text && !/[\r\n]$/.test(text) ? 1 : 0),
      chars: text.length - crlf * 2 - cr - lf - (text.match(/[\uD800-\uDBFF]/g) || []).length
    };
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

  // ファイルを文字に直す（BOM → UTF-8 → Shift_JIS の順に試す）
  function decode(buf) {
    var u8 = new Uint8Array(buf), enc = "UTF-8", text;
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return { text: new TextDecoder("utf-8").decode(u8), enc: "UTF-8（BOM 付き）" };
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(u8), enc: "UTF-16" };
    if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(u8), enc: "UTF-16" };
    var head = u8.subarray(0, 8192);
    for (var i = 0; i < head.length; i++) if (head[i] === 0) return { binary: true };
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(u8); }
    catch (e) {
      try { text = new TextDecoder("shift_jis", { fatal: true }).decode(u8); enc = "Shift_JIS"; }
      catch (e2) { text = new TextDecoder("utf-8").decode(u8); enc = "UTF-8（読めない文字あり）"; }
    }
    return { text: text, enc: enc };
  }

  // ---------- 画面 ----------

  var CHUNK = 250, EST_ROW = 21, CTX = 3;
  var SCRIPT_URL = document.currentScript && document.currentScript.src;

  function init(root) {
    function $(role) { return root.querySelector('[data-role="' + role + '"]'); }
    var inA = $("input-a"), inB = $("input-b"), metaA = $("meta-a"), metaB = $("meta-b");
    var wsSel = $("ws"), widthCb = $("width"), caseCb = $("case"), blankCb = $("blank"), eolCb = $("eol");
    var viewSel = $("view"), intraSel = $("intra"), foldCb = $("fold"), wrapCb = $("wrap"), wrapLabel = $("wrap-label");
    var view = $("diff"), stat = $("stat"), pos = $("pos"), note = $("note"), fileInput = $("file");
    var prevBtn = root.querySelector('[data-action="prev"]'), nextBtn = root.querySelector('[data-action="next"]');
    var copyBtn = root.querySelector('[data-action="copy"]');
    var names = { a: "", b: "" }, fileSide = "a";
    // 読み込んだファイルの元の文字（入力欄に入れると改行が LF にそろうため、改行コードを比べるのに取っておく）
    var raw = { a: null, b: null };
    function textOf(side) {
      var input = side === "a" ? inA : inB, r = raw[side];
      if (r && input.value === r.lf) return r.text;
      raw[side] = null;
      return input.value;
    }

    if (global.matchMedia && global.matchMedia("(max-width: 760px)").matches) viewSel.value = "unified";

    var seq = 0, pending = null, worker = null, busyTimer = null;
    var cache = null;      // 最後の計算結果
    var rows = [], hunkRows = [], cur = -1, gen = 0, chunkEls = [], filled = null, observer = null, pairCache = null;
    var expanded = new Set();

    function opts() {
      return { ws: wsSel.value, width: widthCb.checked, caseI: caseCb.checked, blank: blankCb.checked, eol: eolCb.checked };
    }

    function message(text, kind) {
      gen++;
      if (observer) { observer.disconnect(); observer = null; }
      cache = null; rows = []; hunkRows = []; cur = -1;
      view.classList.remove("td-stale");
      view.innerHTML = '<span class="dt-msg' + (kind ? " dt-msg-" + kind : "") + '">' + esc(text) + "</span>";
      stat.innerHTML = kind === "ok" ? "一致" : "";
      updateNav();
    }

    function metaText(info, name) {
      var s = info.lines.toLocaleString() + " 行 · " + info.chars.toLocaleString() + " 文字";
      return name ? name + " · " + s : s;
    }

    function updateNote(a, b, ia, ib, o) {
      var msgs = [];
      if (a && b) {
        var suffix = o.eol ? "「改行コードを無視」がオンなので、差分には出していません。" : "違う行の末尾に印を付けています。";
        if (ia.kind && ib.kind && ia.kind !== ib.kind) msgs.push("改行コードが違います（A: " + ia.kind + "、B: " + ib.kind + "）。" + suffix);
        if (ia.endsNl !== ib.endsNl) msgs.push("最後の行の改行: A は" + (ia.endsNl ? "あり" : "なし") + "、B は" + (ib.endsNl ? "あり" : "なし") + "。" + suffix);
        if (ia.bom !== ib.bom) msgs.push((ia.bom ? "A" : "B") + " の先頭に BOM（U+FEFF。目に見えない文字）があります。");
      }
      note.hidden = !msgs.length;
      note.textContent = msgs.join(" ");
    }

    function setBusy(on) {
      clearTimeout(busyTimer);
      if (on) busyTimer = setTimeout(function () { view.classList.add("td-stale"); stat.textContent = "計算中…"; }, 200);
      else view.classList.remove("td-stale");
    }

    function getWorker() {
      if (worker) return worker;
      if (!global.Worker || !SCRIPT_URL) return null;
      try {
        worker = new Worker(SCRIPT_URL);
        worker.onmessage = function (e) {
          var d = e.data;
          if (!pending || d.id !== pending.id) return;
          var p = pending; pending = null;
          setBusy(false);
          onResult(p.a, p.b, p.o, d);
        };
        worker.onerror = function () { worker = null; if (pending) { var p = pending; pending = null; setBusy(false); onResult(p.a, p.b, p.o, computeMatches(p.a, p.b, p.o)); } };
      } catch (e) { worker = null; }
      return worker;
    }

    function run() {
      var a = textOf("a"), b = textOf("b"), o = opts();
      var ia = eolInfo(a), ib = eolInfo(b);
      metaA.textContent = metaText(ia, names.a);
      metaB.textContent = metaText(ib, names.b);
      updateNote(a, b, ia, ib, o);
      seq++;
      if (pending && worker) { worker.terminate(); worker = null; }
      pending = null; setBusy(false);
      if (!a && !b) { message("A と B にテキストを入れると、違いがここに出ます"); return; }
      if (!a || !b) { message((a ? "B" : "A") + " にもテキストを入れると、違いがここに出ます"); return; }
      if (a === b) { message("✓ 完全に一致しています（" + ia.lines.toLocaleString() + " 行）", "ok"); return; }
      if (ia.lines + ib.lines > 2000000) { message("テキストが大きすぎるため、比べられません（合わせて 200 万行まで）"); return; }
      var big = a.length + b.length > 200000 || ia.lines + ib.lines > 5000;
      var w = big && getWorker();
      if (w) {
        pending = { id: seq, a: a, b: b, o: o };
        setBusy(true);
        w.postMessage({ id: seq, a: a, b: b, o: o });
      } else {
        onResult(a, b, o, computeMatches(a, b, o));
      }
    }

    function ignoredWords(o) {
      var w = [];
      if (o.ws === "trim") w.push("行頭・行末の空白");
      if (o.ws === "all") w.push("空白");
      if (o.width) w.push("全角・半角");
      if (o.caseI) w.push("大文字・小文字");
      if (o.blank) w.push("空行");
      if (o.eol) w.push("改行コード");
      return w.join("・");
    }

    function onResult(a, b, o, r) {
      var A = splitLines(a), B = splitLines(b), segs = [], pa = 0, pb = 0, k, i, j, last;
      function chg(ea, eb) {
        if (ea > pa || eb > pb) segs.push({ t: "chg", a: pa, an: ea - pa, b: pb, bn: eb - pb });
      }
      for (k = 0; k < r.mA.length; k++) {
        i = r.mA[k]; j = r.mB[k];
        chg(i, j);
        last = segs[segs.length - 1];
        if (last && last.t === "eq" && last.a + last.n === i && last.b + last.n === j) last.n++;
        else segs.push({ t: "eq", a: i, b: j, n: 1 });
        pa = i + 1; pb = j + 1;
      }
      chg(A.lines.length, B.lines.length);
      var added = 0, removed = 0, hunks = 0;
      segs.forEach(function (s) {
        if (s.t !== "chg") return;
        if (o.blank) {
          var allBlank = true;
          for (k = 0; k < s.an && allBlank; k++) if (!/^\s*$/.test(A.lines[s.a + k])) allBlank = false;
          for (k = 0; k < s.bn && allBlank; k++) if (!/^\s*$/.test(B.lines[s.b + k])) allBlank = false;
          s.neutral = allBlank;
        }
        if (!s.neutral) { s.h = hunks++; added += s.bn; removed += s.an; }
        s.layout = s.neutral ? [] : alignBlock(A.lines.slice(s.a, s.a + s.an), B.lines.slice(s.b, s.b + s.bn));
        s.pairA = new Int32Array(s.an).fill(-1);
        s.pairB = new Int32Array(s.bn).fill(-1);
        s.layout.forEach(function (L) { if (L[2]) { s.pairA[L[0]] = s.b + L[1]; s.pairB[L[1]] = s.a + L[0]; } });
      });
      if (!hunks) {
        message("✓ 一致しています（無視した違い: " + (ignoredWords(o) || "なし") + "）", "ok");
        return;
      }
      cache = { A: A, B: B, segs: segs, o: o, hunks: hunks, added: added, removed: removed, simplified: r.simplified };
      expanded = new Set();
      cur = -1;
      render(false);
    }

    function buildRows() {
      var side = viewSel.value === "side", fold = foldCb.checked, out = [], hr = [];
      cache.segs.forEach(function (s, si) {
        var k;
        if (s.t === "eq") {
          var head = s.n, tail = 0;
          if (fold && !expanded.has(si)) {
            head = si === 0 ? 0 : CTX;
            tail = si === cache.segs.length - 1 ? 0 : CTX;
            if (s.n - head - tail < 2) { head = s.n; tail = 0; }
          }
          for (k = 0; k < head; k++) out.push({ k: 0, a: s.a + k, b: s.b + k });
          if (head < s.n) {
            out.push({ k: 4, seg: si, n: s.n - head - tail });
            for (k = s.n - tail; k < s.n; k++) out.push({ k: 0, a: s.a + k, b: s.b + k });
          }
          return;
        }
        var h = s.neutral ? -1 : s.h;
        if (h >= 0) hr[h] = out.length;
        if (side) {
          if (s.neutral) {
            for (k = 0; k < Math.max(s.an, s.bn); k++) out.push({ k: 1, a: k < s.an ? s.a + k : -1, b: k < s.bn ? s.b + k : -1, h: h, nu: true });
          } else {
            s.layout.forEach(function (L) { out.push({ k: 1, a: L[0] >= 0 ? s.a + L[0] : -1, b: L[1] >= 0 ? s.b + L[1] : -1, p: L[2], h: h }); });
          }
        } else {
          for (k = 0; k < s.an; k++) out.push({ k: 2, a: s.a + k, b: s.neutral ? -1 : s.pairA[k], h: h, nu: s.neutral });
          for (k = 0; k < s.bn; k++) out.push({ k: 3, b: s.b + k, a: s.neutral ? -1 : s.pairB[k], h: h, nu: s.neutral });
        }
      });
      rows = out; hunkRows = hr;
    }

    function pairOps(ai, bi) {
      var key = ai + ":" + bi;
      if (pairCache.has(key)) return pairCache.get(key);
      var ops = tokenDiff(cache.A.lines[ai], cache.B.lines[bi], cache.o, intraSel.value);
      pairCache.set(key, ops);
      return ops;
    }

    function eolBadge(side, ai, bi) {
      if (cache.o.eol || ai < 0 || bi < 0) return "";
      var ea = cache.A.eols[ai], eb = cache.B.eols[bi];
      if (ea === eb) return "";
      return '<span class="td-eol">' + eolName(side === "a" ? ea : eb) + "</span>";
    }

    function cellText(side, ai, bi, nu) {
      var line = side === "a" ? cache.A.lines[ai] : cache.B.lines[bi];
      var html;
      if (!nu && ai >= 0 && bi >= 0 && intraSel.value !== "none") {
        var ops = pairOps(ai, bi);
        html = ops ? sideHtml(ops, side) : esc(line);
      } else html = esc(line);
      return html + eolBadge(side, ai, bi);
    }

    var SR = { a: '<span class="td-sr">削除: </span>', b: '<span class="td-sr">追加: </span>' };

    function rowHtml(r) {
      var A = cache.A, B = cache.B, hAttr = r.h >= 0 && r.h !== undefined ? ' data-h="' + r.h + '"' : "";
      if (r.k === 4) {
        return '<div class="td-fold-row"><button type="button" class="td-fold" data-seg="' + r.seg + '">同じ行が ' + r.n.toLocaleString() + " 行続いています（クリックで表示）</button></div>";
      }
      if (viewSel.value === "side") {
        if (r.k === 0) {
          return '<div class="td-row"><span class="td-ln" aria-hidden="true">' + (r.a + 1) + '</span><span class="td-tx">' + esc(A.lines[r.a]) +
            '</span><span class="td-ln td-ln-b" aria-hidden="true">' + (r.b + 1) + '</span><span class="td-tx">' + esc(B.lines[r.b]) + "</span></div>";
        }
        var left = r.a >= 0
          ? '<span class="td-ln" aria-hidden="true">' + (r.a + 1) + '</span><span class="td-tx ' + (r.nu ? "td-neu" : "td-rm") + '">' + (r.nu ? "" : SR.a) + cellText("a", r.a, r.p ? r.b : -1, r.nu) + "</span>"
          : '<span class="td-ln td-e" aria-hidden="true"></span><span class="td-tx td-e"></span>';
        var right = r.b >= 0
          ? '<span class="td-ln td-ln-b" aria-hidden="true">' + (r.b + 1) + '</span><span class="td-tx ' + (r.nu ? "td-neu" : "td-add") + '">' + (r.nu ? "" : SR.b) + cellText("b", r.p ? r.a : -1, r.b, r.nu) + "</span>"
          : '<span class="td-ln td-ln-b td-e" aria-hidden="true"></span><span class="td-tx td-e"></span>';
        return '<div class="td-row td-c"' + hAttr + ">" + left + right + "</div>";
      }
      if (r.k === 0) {
        return '<div class="dt-line dt-equal"><span class="dt-ln" aria-hidden="true">' + (r.a + 1) + '</span><span class="dt-ln" aria-hidden="true">' + (r.b + 1) +
          '</span><span class="dt-mk" aria-hidden="true"> </span><span class="dt-tx">' + (esc(A.lines[r.a]) || " ") + "</span></div>";
      }
      var isA = r.k === 2;
      var cls = r.nu ? "td-neu" : isA ? "dt-remove" : "dt-add";
      var mk = r.nu ? " " : isA ? "−" : "+";
      var content = isA ? cellText("a", r.a, r.b, r.nu) : cellText("b", r.a, r.b, r.nu);
      return '<div class="dt-line ' + cls + '"' + hAttr + '><span class="dt-ln" aria-hidden="true">' + (isA ? r.a + 1 : "") + '</span><span class="dt-ln" aria-hidden="true">' + (isA ? "" : r.b + 1) +
        '</span><span class="dt-mk" aria-hidden="true">' + mk + '</span><span class="dt-tx">' + (r.nu ? "" : isA ? SR.a : SR.b) + (content || " ") + "</span></div>";
    }

    function fillChunk(c) {
      if (filled[c]) return;
      filled[c] = 1;
      var html = "", end = Math.min(rows.length, (c + 1) * CHUNK);
      for (var i = c * CHUNK; i < end; i++) html += rowHtml(rows[i]);
      var el = chunkEls[c];
      el.innerHTML = html;
      el.style.height = "";
      el.style.containIntrinsicSize = "auto " + el.getAttribute("data-est") + "px";
      el.classList.add("td-filled");
      if (observer) observer.unobserve(el);
      if (cur >= 0) markCurrent(el);
    }

    function render(keepScroll) {
      var g = ++gen, scroll = view.scrollTop;
      if (observer) { observer.disconnect(); observer = null; }
      pairCache = new Map();
      buildRows();
      var side = viewSel.value === "side";
      view.classList.toggle("td-side", side);
      view.classList.toggle("td-unified", !side);
      view.classList.toggle("td-wrap", side || wrapCb.checked);
      view.classList.remove("td-stale");
      wrapLabel.hidden = side;
      view.style.setProperty("--digits", String(Math.max(cache.A.lines.length, cache.B.lines.length)).length);
      var n = Math.ceil(rows.length / CHUNK), parts = [], c;
      for (c = 0; c < n; c++) {
        var est = Math.min(CHUNK, rows.length - c * CHUNK) * EST_ROW;
        parts.push('<div class="td-chunk" data-est="' + est + '" style="height:' + est + 'px"></div>');
      }
      view.innerHTML = parts.join("");
      chunkEls = Array.prototype.slice.call(view.children);
      filled = new Uint8Array(n);
      for (c = 0; c < Math.min(n, 3); c++) fillChunk(c);
      if ("IntersectionObserver" in global && n > 3) {
        observer = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) { if (en.isIntersecting) fillChunk(chunkEls.indexOf(en.target)); });
        }, { root: view, rootMargin: "800px 0px" });
        for (c = 3; c < n; c++) observer.observe(chunkEls[c]);
      }
      // 残りは、画面を止めないように少しずつ作る（ページ内検索で見つかるように）
      var next = 3;
      (function bg() {
        if (g !== gen) return;
        var t = Date.now();
        while (next < n && Date.now() - t < 12) fillChunk(next++);
        if (next < n) setTimeout(bg, 16);
      })();
      if (keepScroll) view.scrollTop = scroll; else view.scrollTop = 0;
      var s = '<span class="dt-stat-add">+' + cache.added.toLocaleString() + '</span> <span class="dt-stat-rm">−' + cache.removed.toLocaleString() + "</span> 行 · " + cache.hunks.toLocaleString() + " か所";
      if (cache.simplified) s += ' · <span class="td-simplified" title="違いがとても入り組んでいる部分は、計算を軽くするため、まとめて「変わった」として出しています">一部は簡略化</span>';
      stat.innerHTML = s;
      if (cur >= cache.hunks) cur = -1;
      updateNav();
    }

    function markCurrent(scope) {
      var els = (scope || view).querySelectorAll('[data-h="' + cur + '"]');
      for (var i = 0; i < els.length; i++) els[i].classList.add("td-cur");
    }

    function updateNav() {
      var total = cache ? cache.hunks : 0;
      pos.textContent = total ? (cur >= 0 ? cur + 1 : "–") + " / " + total : "0 / 0";
      prevBtn.disabled = !total || cur <= 0;
      nextBtn.disabled = !total || cur >= total - 1;
      copyBtn.disabled = !cache;
    }

    function go(delta) {
      if (!cache || !cache.hunks) return;
      var h = cur < 0 ? (delta > 0 ? 0 : cache.hunks - 1) : Math.max(0, Math.min(cache.hunks - 1, cur + delta));
      var olds = view.querySelectorAll(".td-cur");
      for (var i = 0; i < olds.length; i++) olds[i].classList.remove("td-cur");
      cur = h;
      var ri = hunkRows[h], c = Math.floor(ri / CHUNK);
      fillChunk(c);
      if (c + 1 < chunkEls.length) fillChunk(c + 1);
      markCurrent();
      var el = chunkEls[c].querySelector('[data-h="' + h + '"]');
      if (el) {
        view.scrollTop = Math.max(0, el.offsetTop - view.clientHeight / 4);
        var rect = view.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > global.innerHeight) view.scrollIntoView({ block: "nearest" });
      }
      updateNav();
    }

    // unified 形式（git apply・patch で当たる形）。行は元の文字のまま出し、CRLF の行は CR も付ける。
    // 「改行コードを無視」でも、最後の行に改行がないことは "\ No newline at end of file" で示す（ないと当たらない）
    function unifiedPatch() {
      var A = cache.A, B = cache.B, ops = [], out = [], i, k;
      var lastA = A.lines.length - 1, lastB = B.lines.length - 1;
      var noNlA = lastA >= 0 && A.eols[lastA] === "", noNlB = lastB >= 0 && B.eols[lastB] === "";
      cache.segs.forEach(function (s) {
        if (s.t === "eq") { for (k = 0; k < s.n; k++) ops.push([" ", s.a + k, s.b + k]); return; }
        for (k = 0; k < s.an; k++) ops.push(["-", s.a + k, -1]);
        for (k = 0; k < s.bn; k++) ops.push(["+", -1, s.b + k]);
      });
      // 改行のない A の最後の行が同じ行として扱われていて、そのあとに B の行が続くときは、消して足す形にする
      for (i = 0; i < ops.length; i++) {
        if (ops[i][0] === " " && noNlA && ops[i][1] === lastA && i < ops.length - 1) {
          ops.splice(i, 1, ["-", ops[i][1], -1], ["+", -1, ops[i][2]]);
          break;
        }
      }
      // 各操作の前に、A・B が何行目まで進んでいるか
      var preA = new Int32Array(ops.length + 1), preB = new Int32Array(ops.length + 1);
      for (i = 0; i < ops.length; i++) { preA[i + 1] = preA[i] + (ops[i][0] !== "+" ? 1 : 0); preB[i + 1] = preB[i] + (ops[i][0] !== "-" ? 1 : 0); }
      var nameA = raw.a && raw.a.name, nameB = raw.b && raw.b.name;
      out.push("--- " + (nameA || "A"), "+++ " + (nameB || "B"));
      i = 0;
      while (i < ops.length) {
        if (ops[i][0] === " ") { i++; continue; }
        var start = Math.max(0, i - CTX), end = i, gap = 0;
        while (end < ops.length) {
          if (ops[end][0] === " ") { gap++; if (gap > 2 * CTX) break; } else gap = 0;
          end++;
        }
        end = Math.min(ops.length, end - gap + Math.min(gap, CTX));
        var ac = preA[end] - preA[start], bc = preB[end] - preB[start];
        out.push("@@ -" + (ac ? preA[start] + 1 : preA[start]) + (ac === 1 ? "" : "," + ac) + " +" + (bc ? preB[start] + 1 : preB[start]) + (bc === 1 ? "" : "," + bc) + " @@");
        for (k = start; k < end; k++) {
          var op = ops[k], fromB = op[0] === "+", li = fromB ? op[2] : op[1];
          var L = fromB ? B : A, eol = L.eols[li];
          out.push(op[0] + L.lines[li] + (eol === "\r\n" ? "\r" : ""));
          if (fromB ? noNlB && li === lastB : noNlA && li === lastA) out.push("\\ No newline at end of file");
        }
        i = end;
      }
      return out.join("\n") + "\n";
    }

    // ---------- できごと ----------

    var timer = null;
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(run, inA.value.length + inB.value.length > 200000 ? 450 : 150);
    }
    inA.addEventListener("input", schedule);
    inB.addEventListener("input", schedule);
    [wsSel, widthCb, caseCb, blankCb, eolCb].forEach(function (el) { el.addEventListener("change", run); });
    [viewSel, intraSel, foldCb, wrapCb].forEach(function (el) {
      el.addEventListener("change", function () { if (cache) render(false); });
    });

    view.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest(".td-fold");
      if (!btn || !cache) return;
      expanded.add(Number(btn.getAttribute("data-seg")));
      render(true);
    });

    root.addEventListener("keydown", function (e) {
      var tag = e.target.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "n" || e.key === "j") { e.preventDefault(); go(1); }
      else if (e.key === "p" || e.key === "k" || e.key === "N") { e.preventDefault(); go(-1); }
    });
    // 結果の欄で Ctrl / ⌘ + A を押したら、その欄だけを選ぶ
    view.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        var sel = global.getSelection(), range = document.createRange();
        range.selectNodeContents(view);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });

    function loadFile(file, side) {
      var input = side === "a" ? inA : inB;
      if (file.size > 30 * 1024 * 1024) { note.hidden = false; note.textContent = "「" + file.name + "」は大きすぎるため読み込めません（30 MB まで）。"; return; }
      var reader = new FileReader();
      reader.onload = function () {
        var r = decode(reader.result);
        if (r.binary) { note.hidden = false; note.textContent = "「" + file.name + "」はテキストのファイルではないようです。"; return; }
        input.value = r.text;
        raw[side] = { text: r.text, lf: input.value, name: file.name };
        names[side] = file.name + "（" + r.enc + "）";
        run();
      };
      reader.readAsArrayBuffer(file);
    }

    fileInput.addEventListener("change", function () {
      if (fileInput.files && fileInput.files[0]) loadFile(fileInput.files[0], fileSide);
      fileInput.value = "";
    });
    [["a", inA], ["b", inB]].forEach(function (p) {
      var panel = p[1].closest(".dt-panel");
      panel.addEventListener("dragover", function (e) { e.preventDefault(); panel.classList.add("td-drop"); });
      panel.addEventListener("dragleave", function () { panel.classList.remove("td-drop"); });
      panel.addEventListener("drop", function (e) {
        e.preventDefault();
        panel.classList.remove("td-drop");
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) loadFile(f, p[0]);
      });
      p[1].addEventListener("input", function () { names[p[0]] = ""; raw[p[0]] = null; });
    });

    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action");
      if (action === "clear") {
        inA.value = ""; inB.value = ""; names = { a: "", b: "" }; raw = { a: null, b: null }; run(); inA.focus();
      } else if (action === "swap") {
        var t = inA.value; inA.value = inB.value; inB.value = t;
        names = { a: names.b, b: names.a }; raw = { a: raw.b, b: raw.a }; run();
      } else if (action === "sample") {
        inA.value = SAMPLE[0]; inB.value = SAMPLE[1]; names = { a: "", b: "" }; raw = { a: null, b: null }; run();
      } else if (action === "open") {
        fileSide = btn.getAttribute("data-target"); fileInput.click();
      } else if (action === "next") go(1);
      else if (action === "prev") go(-1);
      else if (action === "copy") {
        if (!cache) return;
        copyText(unifiedPatch()).then(function () {
          var orig = btn.getAttribute("data-label") || btn.textContent;
          btn.setAttribute("data-label", orig);
          btn.textContent = "✓ コピーしました";
          setTimeout(function () { btn.textContent = orig; }, 1200);
        });
      }
    });

    run();
    return { run: run, go: go, patch: function () { return cache && unifiedPatch(); } };
  }

  var SAMPLE = [
    "お知らせ\n" +
    "来週の定例会議は、3月10日（月）の午後2時から第1会議室で行います。\n" +
    "資料は前日までに共有フォルダへ入れてください。\n" +
    "参加できない人は、チームのチャットで連絡してください。\n" +
    "議題：\n" +
    "・新しいアプリのリリース日程\n" +
    "・ＡＰＩの仕様の見直し\n" +
    "・その他\n",
    "お知らせ\n" +
    "来週の定例会議は、3月11日（火）の午後3時から第2会議室で行います。\n" +
    "資料は前日の17時までに共有フォルダへ入れてください。\n" +
    "議題：\n" +
    "・新しいアプリのリリース日程\n" +
    "・APIの仕様の見直し\n" +
    "・テストの進め方\n" +
    "・その他　\n" +
    "オンラインで参加する場合は、会議の URL を確認してください。\n"
  ];

  var rootEl = document.getElementById("td-root");
  var api = rootEl ? init(rootEl) : null;
  global.FriegenTextDiff = { computeMatches: computeMatches, tokenDiff: tokenDiff, splitLines: splitLines, api: api };
})(typeof self !== "undefined" ? self : this);
