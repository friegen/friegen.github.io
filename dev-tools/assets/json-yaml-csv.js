/*
  JSON・YAML・CSV 変換（/dev-tools/json-yaml-csv/・/dev-tools/csv-json/）。手書き。
  - YAML の読み書きは vendor/js-yaml-4.3.3.min.js（MIT。グローバルの jsyaml）
  - CSV は自前（RFC 4180: 引用符・値の中の改行・"" のエスケープ・区切り文字・BOM）
  - 入れ子の JSON ⇄ CSV は「a.b」「tags[0]」の列名で行き来する
  入力はすべてブラウザの中だけで処理し、どこにも送らない。
  前半（Core）は変換だけ（Node でも試せる）、後半は画面の動き。
*/
(function (global) {
  "use strict";

  var jsyaml = global.jsyaml;
  var MAX_NODES = 3000000;          // エイリアスの展開の上限（Billion laughs 対策）
  var MAX_CHARS = 64 * 1024 * 1024; // 展開したあとの文字列の長さの合計の上限（長い文字列をエイリアスで何度も参照するもの）
  var BIG_OUTPUT = 1024 * 1024;     // これより大きい結果は、画面には先頭だけ出す
  var SHOWN_OUTPUT = 200 * 1024;

  // ---------- 小さな部品 ----------

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  // "__proto__" というキーも、ただのキーとして持つ
  function setProp(o, k, v) {
    if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    else o[k] = v;
  }

  function sortDeep(v) {
    if (Array.isArray(v)) return v.map(sortDeep);
    if (isObj(v)) {
      var out = {};
      Object.keys(v).sort().forEach(function (k) { setProp(out, k, sortDeep(v[k])); });
      return out;
    }
    return v;
  }

  // 位置（0 から）→ 行・文字（1 から）
  function lineCol(text, pos) {
    var line = 1, last = -1, i = text.indexOf("\n");
    while (i !== -1 && i < pos) { line++; last = i; i = text.indexOf("\n", i + 1); }
    return { line: line, col: pos - last };
  }

  // 行・文字 → 位置
  function offsetOf(text, line, col) {
    var pos = 0;
    for (var l = 1; l < line; l++) {
      var i = text.indexOf("\n", pos);
      if (i === -1) return text.length;
      pos = i + 1;
    }
    return Math.min(text.length, pos + Math.max(0, (col || 1) - 1));
  }

  // エラーの行のまわりを「 3 | ...」の形で出し、文字の位置に ^ を付ける
  function snippet(text, line, col) {
    var lines = text.split(/\r\n|\r|\n/, line + 1);
    var from = Math.max(1, line - 2), to = Math.min(lines.length, line + 1);
    var width = String(to).length, out = [];
    for (var l = from; l <= to; l++) {
      if (l > line && !lines[l - 1]) break;
      var s = (lines[l - 1] || "").replace(/\t/g, " "), shift = 0;
      if (s.length > 100) {
        shift = l === line ? Math.max(0, Math.min(col - 50, s.length - 100)) : 0;
        s = (shift > 0 ? "…" : "") + s.slice(shift, shift + 100) + (shift + 100 < s.length ? "…" : "");
        if (shift > 0) shift -= 1;
      }
      var head = (l === line ? ">" : " ") + " " + String(l).padStart(width) + " | ";
      out.push(head + s);
      if (l === line) out.push(" ".repeat(head.length + Math.max(0, col - 1 - shift)) + "^");
    }
    return out.join("\n");
  }

  function fail(noun, text, pos, message, detail) {
    var lc = lineCol(text, pos);
    return {
      title: noun + " の書き方に誤りがあります（" + lc.line + " 行目・" + lc.col + " 文字目）",
      message: message, detail: detail || "", line: lc.line, col: lc.col, snippet: snippet(text, lc.line, lc.col)
    };
  }

  function stripBom(text) { return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; }

  // ---------- JSON ----------

  // 見えない文字（全角スペース・ノーブレークスペース・BOM など）は文字の番号も添える
  function invisible(c) {
    var code = c.charCodeAt(0);
    if (!/[\s\u200b-\u200f\u2028\u2029\u2060\ufeff]/.test(c) && code >= 32 && code !== 127) return "";
    return "（見えない文字 U+" + code.toString(16).toUpperCase().padStart(4, "0") + (code === 0x3000 ? "・全角スペース" : "") + "。JSON の空白に使えるのは半角スペース・タブ・改行だけです）";
  }

  // JSON.parse の失敗の場所と理由を、自前で調べ直す（ブラウザによって位置を教えてくれないため）
  function findJsonError(s) {
    var i = 0, n = s.length;
    function err(msg, at) { throw { jycPos: at === undefined ? i : at, msg: msg }; }
    function ws() { while (i < n) { var c = s.charCodeAt(i); if (c === 32 || c === 9 || c === 10 || c === 13) i++; else break; } }
    function str() {
      var start = i; i++;
      while (i < n) {
        var c = s.charCodeAt(i);
        if (c === 34) { i++; return; }
        if (c === 92) {
          var e = s.charAt(i + 1);
          if ('"\\/bfnrt'.indexOf(e) >= 0 && e !== "") { i += 2; continue; }
          if (e === "u" && /^[0-9a-fA-F]{4}$/.test(s.substr(i + 2, 4))) { i += 6; continue; }
          err("文字列の中の \\ の使い方が正しくありません（\\ そのものは \\\\ と書きます）");
        }
        if (c === 10 || c === 13) err("文字列の途中で改行できません（改行は \\n と書きます）。ダブルクォートの閉じ忘れかもしれません");
        if (c < 32) err("文字列の中に制御文字（タブなど）がそのまま入っています（タブは \\t と書きます）");
        i++;
      }
      err("文字列のダブルクォート（\"）が閉じていません", start);
    }
    function num() {
      var re = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
      re.lastIndex = i;
      var m = re.exec(s);
      if (!m || !m[0] || m[0] === "-") err("数値の書き方が正しくありません");
      i += m[0].length;
      if (/[0-9]/.test(s.charAt(i)) && m[0].replace("-", "") === "0") err("数値の先頭に 0 は付けられません（文字列なら \"…\" で囲みます）", i - 1);
      if (s.charAt(i) === ".") err("数値の書き方が正しくありません（小数点の後ろには数字が要ります）");
      if (/[eE]/.test(s.charAt(i))) err("数値の書き方が正しくありません（e の後ろには指数の数字が要ります）");
    }
    function word(c) {
      if (s.startsWith("true", i) || s.startsWith("null", i)) { i += 4; return true; }
      if (s.startsWith("false", i)) { i += 5; return true; }
      if (/[A-Za-z_$]/.test(c)) {
        if (/^(?:NaN|Infinity|undefined)/.test(s.slice(i, i + 9))) err("JSON では NaN・Infinity・undefined は使えません（null にするか、文字列にします）");
        if (/^(?:True|False|None|TRUE|FALSE|NULL)\b/.test(s.slice(i, i + 6))) err("真偽値・null は小文字で true・false・null と書きます");
        err("文字列はダブルクォート（\"）で囲みます");
      }
      return false;
    }
    function value(depth) {
      if (depth > 5000) throw { deep: true };
      ws();
      if (i >= n) err("値がありません（途中で終わっています）");
      var c = s.charAt(i);
      if (c === "{") return obj(depth);
      if (c === "[") return arr(depth);
      if (c === '"') return str();
      if (c === "-" || (c >= "0" && c <= "9")) return num();
      if (word(c)) return;
      if (c === "'") err("文字列はダブルクォート（\"）で囲みます（シングルクォートは使えません）");
      if (c === "/" || c === "#") err("JSON にはコメントを書けません");
      if (c === "}" || c === "]") err("値がありません（直前のカンマが余分かもしれません）");
      if (c === ",") err("値がありません（カンマが続いています）");
      err("ここに「" + c + "」は書けません" + invisible(c));
    }
    function obj(depth) {
      var open = i; i++; ws();
      if (s.charAt(i) === "}") { i++; return; }
      for (;;) {
        ws();
        var c = s.charAt(i);
        if (c !== '"') {
          if (i >= n) err("{ が閉じていません（途中で終わっています）", open);
          if (c === "}") err("最後の要素の後ろにカンマは付けられません");
          if (c === "'") err("キーはダブルクォート（\"）で囲みます（シングルクォートは使えません）");
          if (c === "/" || c === "#") err("JSON にはコメントを書けません");
          if (/[A-Za-z_$0-9]/.test(c)) err("キーはダブルクォート（\"）で囲みます");
          err("キー（\"…\"）が必要です" + invisible(c));
        }
        str(); ws();
        if (s.charAt(i) !== ":") err("キーの後ろにコロン（:）が必要です");
        i++;
        value(depth + 1); ws();
        c = s.charAt(i);
        if (c === ",") { i++; continue; }
        if (c === "}") { i++; return; }
        if (i >= n) err("{ が閉じていません（途中で終わっています）", open);
        err(c === '"' ? "カンマ（,）が抜けています" : "カンマ（,）か } が必要です" + invisible(c));
      }
    }
    function arr(depth) {
      var open = i; i++; ws();
      if (s.charAt(i) === "]") { i++; return; }
      for (;;) {
        ws();
        if (s.charAt(i) === "]") err("最後の要素の後ろにカンマは付けられません");
        value(depth + 1); ws();
        var c = s.charAt(i);
        if (c === ",") { i++; continue; }
        if (c === "]") { i++; return; }
        if (i >= n) err("[ が閉じていません（途中で終わっています）", open);
        err("カンマ（,）か ] が必要です" + invisible(c));
      }
    }
    try {
      value(0); ws();
      if (i < n) err("JSON の終わりの後ろに、余分な文字があります（全体を [ ] で囲むか、カンマを確かめてください）" + invisible(s.charAt(i)));
    } catch (e) {
      if (e && e.jycPos !== undefined) return { pos: e.jycPos, msg: e.msg };
      return null;
    }
    return null;
  }

  // 1行に1つの JSON（JSON Lines・NDJSON）なら配列にする
  function tryJsonLines(text) {
    var lines = text.split(/\r?\n/), out = [];
    var filled = lines.filter(function (l) { return l.trim(); });
    if (filled.length < 2) return null;
    for (var k = 0; k < filled.length; k++) {
      var t = filled[k].trim();
      if (t.charAt(0) !== "{" && t.charAt(0) !== "[") return null;
      try { out.push(JSON.parse(t)); } catch (e) { return null; }
    }
    return out;
  }

  // 9007199254740991 を超える整数・桁の多い小数は、JavaScript の数値にすると丸められる
  function bigNumberLines(text) {
    if (!/\d{16}/.test(text)) return [];
    var found = [], i = 0, n = text.length, re = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    while (i < n && found.length < 5) {
      var c = text.charCodeAt(i);
      if (c === 34) { // 文字列は飛ばす
        i++;
        while (i < n) { var d = text.charCodeAt(i); if (d === 92) i += 2; else if (d === 34) { i++; break; } else i++; }
        continue;
      }
      if (c === 45 || (c >= 48 && c <= 57)) {
        re.lastIndex = i;
        var m = re.exec(text);
        if (m) {
          var tok = m[0], digits = tok.replace(/^-/, "").replace(/[eE].*$/, "").replace(".", "").replace(/^0+/, "");
          if (digits.length > 15 && String(Number(tok)) !== tok) found.push({ line: lineCol(text, i).line, token: tok });
          i += tok.length;
          continue;
        }
      }
      i++;
    }
    return found;
  }

  // JSONC（tsconfig.json・VS Code の設定など）のコメントと末尾のカンマを空白に置き換える（位置・行は変えない）
  function stripJsonc(s) {
    var out = s.split(""), n = s.length, i = 0, comments = 0, commas = 0, first = -1;
    function blank(a, b) { for (var k = a; k < b; k++) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " "; }
    while (i < n) {
      var c = s.charCodeAt(i);
      if (c === 34) { i++; while (i < n) { var d = s.charCodeAt(i); if (d === 92) i += 2; else if (d === 34 || d === 10) { i++; break; } else i++; } continue; }
      if (c === 47 && s.charCodeAt(i + 1) === 47) {
        var e = s.indexOf("\n", i); if (e < 0) e = n;
        blank(i, e); comments++; if (first < 0) first = i; i = e; continue;
      }
      if (c === 47 && s.charCodeAt(i + 1) === 42) {
        var e2 = s.indexOf("*/", i + 2); if (e2 < 0) return null;
        blank(i, e2 + 2); comments++; if (first < 0) first = i; i = e2 + 2; continue;
      }
      i++;
    }
    var t = out.join("");
    // 末尾のカンマ（, のあとに空白だけがあって } か ] が来る）
    t = t.replace(/"(?:[^"\\\n]|\\.)*"|,(?=\s*[}\]])/g, function (m, at) {
      if (m !== ",") return m;
      commas++; if (first < 0 || at < first) first = at;
      return " ";
    });
    return comments || commas ? { text: t, comments: comments, commas: commas, first: first } : null;
  }

  function parseJSON(text, notes, lenient) {
    var t = stripBom(text);
    function checkBig(src) {
      var big = bigNumberLines(src);
      if (big.length) {
        notes.push({ kind: "warn", line: big[0].line, text: "桁の多い数値は丸められます（" + big.map(function (b) { return b.line + " 行目 " + b.token; }).join("、") + "）。値を変えたくないときは、元の JSON で文字列（\"…\"）にしてください" });
      }
    }
    try {
      var v = JSON.parse(t);
      checkBig(t);
      return v;
    } catch (e) {
      var jl = tryJsonLines(t);
      if (jl) {
        notes.push({ kind: "info", text: "1行に1つの JSON（JSON Lines）として読み、" + jl.length + " 件を配列にまとめました" });
        return jl;
      }
      // 自動判定のときだけ、JSONC の末尾のカンマ・コメントは無視して読む（結果は JSON として読んだときと同じになる）
      var jc = lenient ? stripJsonc(t) : null;
      if (jc) {
        try {
          var v2 = JSON.parse(jc.text);
          var what = [];
          if (jc.commas) what.push("末尾のカンマ " + jc.commas + " か所");
          if (jc.comments) what.push("コメント " + jc.comments + " か所");
          var at = lineCol(t, jc.first);
          notes.push({ kind: "warn", line: at.line, col: at.col, text: "JSON では誤りになる" + what.join("・") + "を無視して読みました（" + at.line + " 行目など。JSONC の書き方）。JSON として正しいかを確かめたいときは「入力」で JSON を選びます" });
          checkBig(jc.text);
          return v2;
        } catch (e3) { /* 下で、もとの文字列の誤りを示す */ }
      }
      var found = findJsonError(t), err;
      if (found) err = fail("JSON", t, found.pos, found.msg, String(e && e.message || e));
      else {
        var m = /position (\d+)/.exec(String(e && e.message));
        err = fail("JSON", t, m ? Number(m[1]) : 0, "JSON として読めませんでした", String(e && e.message || e));
      }
      if (lenient) {
        // { } [ ] で書いた YAML（フロー形式）のこともあるので、読めるなら選び方を添える
        if (found && /^(?:キーは|文字列はダブルクォート)/.test(found.msg)) {
          try { jsyaml.load(t, { schema: yamlSchema() }); err.message += "。{ } や [ ] で書いた YAML（フロー形式）なら、「入力」で YAML を選びます"; } catch (e4) { /* YAML でもない */ }
        }
      }
      throw err;
    }
  }

  function renderJSON(data, indent, sort) {
    var v = sort ? sortDeep(data) : data;
    if (indent === "min") return JSON.stringify(v);
    return JSON.stringify(v, null, indent === "tab" ? "\t" : Number(indent));
  }

  // ---------- YAML ----------

  // CloudFormation の短縮形（!Ref・!Sub など）。JSON では {"Ref": …}・{"Fn::Sub": …} の形になる
  var CFN_TAGS = {};
  "Ref Condition Base64 Cidr FindInMap GetAtt GetAZs ImportValue Join Select Split Sub Transform And Equals If Not Or Contains Length ToJsonString ForEach".split(" ").forEach(function (t) { CFN_TAGS["!" + t] = true; });

  var tagLog = null; // 読んだ YAML に出てきたタグ（読むたびに作り直す）
  var bigLog = null; // 読んだ YAML に出てきた、丸められる桁の多い数

  function customTag(kind) {
    return new jsyaml.Type("!", {
      kind: kind, multi: true,
      construct: function (data, tag) {
        if (tagLog) tagLog[tag] = true;
        if (data === null && kind === "scalar") data = "";
        if (CFN_TAGS[tag]) {
          var name = tag.slice(1), out = {};
          if (name === "GetAtt" && typeof data === "string") {
            var dot = data.indexOf(".");
            data = dot > 0 ? [data.slice(0, dot), data.slice(dot + 1)] : [data];
          }
          setProp(out, name === "Ref" || name === "Condition" ? name : "Fn::" + name, data);
          return out;
        }
        return data;
      }
    });
  }

  var schema = null;
  function yamlSchema() {
    if (schema) return schema;
    // 桁の多い数（JavaScript の数値にすると丸められる）を見つけて注意を出すため、ふつうの int・float より先に調べる
    var bigNumber = new jsyaml.Type("tag:friegen.github.io,2026:big-number", {
      kind: "scalar",
      resolve: function (d) {
        if (typeof d !== "string" || d.length < 16 || !/^[-+]?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?$/.test(d)) return false;
        var digits = d.replace(/^[-+]/, "").replace(/[eE].*$/, "").replace(".", "").replace(/^0+/, "");
        return digits.length > 15 && String(Number(d)) !== d.replace(/^\+/, "");
      },
      construct: function (d) { if (bigLog && bigLog.length < 5) bigLog.push(d); return Number(d); }
    });
    schema = jsyaml.FAILSAFE_SCHEMA.extend({
      // << でマップを合成する（docker-compose・GitLab CI などで使う）
      implicit: [bigNumber, jsyaml.types["null"], jsyaml.types.bool, jsyaml.types.int, jsyaml.types.float, jsyaml.types.merge],
      explicit: [
        // !!timestamp・!!binary は、JSON にしやすいよう文字列のまま
        new jsyaml.Type("tag:yaml.org,2002:timestamp", { kind: "scalar", construct: function (d) { return d; } }),
        new jsyaml.Type("tag:yaml.org,2002:binary", { kind: "scalar", construct: function (d) { return String(d || "").replace(/\s+/g, ""); } }),
        jsyaml.types.omap, jsyaml.types.pairs, jsyaml.types.set,
        customTag("scalar"), customTag("sequence"), customTag("mapping")
      ]
    });
    return schema;
  }

  var YAML_REASONS = [
    [/bad indentation of a mapping entry/, "字下げ（行の先頭の空白）がずれています。同じ階層のキーは、先頭の空白の数をそろえます。値に「: 」を含むときは引用符で囲みます"],
    [/bad indentation of a sequence entry/, "字下げがずれています。「- 」で始まる行の位置をそろえます"],
    [/duplicated mapping key/, "同じキーが2回出てきます（あとの方が前を上書きしてしまうため、誤りとしています）"],
    [/tab characters? must not be used/, "字下げにタブは使えません。空白（スペース）にしてください"],
    [/within a double quoted scalar/, "ダブルクォート（\"）が閉じていません"],
    [/within a single quoted scalar/, "シングルクォート（'）が閉じていません（値の中の ' は '' と2つ重ねます）"],
    [/within a flow collection/, "[ ] や { } が閉じていません"],
    [/missed comma between flow collection entries/, "[ ] や { } の中で、カンマ（,）が抜けています"],
    [/unidentified alias/, "エイリアス（*名前）に対応するアンカー（&名前）がありません"],
    [/unknown tag/, "このツールが知らないタグ（!! で始まる型の指定）です"],
    [/a multiline key may not be an implicit key/, "キーの書き方が正しくありません。「キー: 値」のコロンの後ろには空白が要ります。字下げのずれや、引用符の閉じ忘れかもしれません"],
    [/a colon is missed/, "コロン（:）が抜けています"],
    [/end of the stream or a document separator is expected/, "ここで続きを読めません。字下げ・コロン（:）・引用符を確かめてください"],
    [/incomplete explicit mapping pair/, "キーと値の組が正しくありません"],
    [/non-printable characters/, "表示できない文字（制御文字）が入っています"],
    [/maximum nesting depth|depth/, "入れ子が深すぎます"],
    [/merge|total merge keys/, "マージ（<<）の数が多すぎます"]
  ];

  function translateYaml(reason) {
    for (var k = 0; k < YAML_REASONS.length; k++) if (YAML_REASONS[k][0].test(reason)) return YAML_REASONS[k][1];
    return "YAML として読めませんでした";
  }

  // 古い YAML 1.1 の読み方（PyYAML・Go の yaml.v2・Ruby など）だと値が変わる書き方を探す
  function yaml11Pitfalls(text) {
    if (text.length > 3000000) return [];
    var lines = text.split(/\r\n|\r|\n/), found = [], block = -1;
    for (var k = 0; k < lines.length && found.length < 30; k++) {
      var line = lines[k], indent = line.search(/\S/);
      if (indent === -1) continue;
      if (block >= 0) { if (indent > block) continue; block = -1; }
      var body = line.replace(/\s+#.*$/, "");
      if (/^\s*#/.test(body)) continue;
      if (/(?::|^\s*-|^\s*(?:-\s+)+)\s+[|>][-+0-9]*\s*$/.test(body) || /:\s*[|>][-+0-9]*\s*$/.test(body)) { block = indent; continue; }
      var m = /^\s*(?:-\s+)*(?:(?:"[^"]*"|'[^']*'|[^\s'"#\[{][^#]*?):\s+)?(.+?)\s*$/.exec(body);
      if (!m) continue;
      var v = m[1], kind = null, old = null;
      if (/^(?:y|Y|yes|Yes|YES|on|On|ON)$/.test(v)) { kind = "bool"; old = "true"; }
      else if (/^(?:n|N|no|No|NO|off|Off|OFF)$/.test(v)) { kind = "bool"; old = "false"; }
      else if (/^[-+]?0[0-7_]+$/.test(v) && /[1-7]/.test(v)) { kind = "octal"; old = String(parseInt(v.replace(/_/g, ""), 8)); }
      else if (/^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$/.test(v)) {
        kind = "sexa";
        var sign = v.charAt(0) === "-" ? -1 : 1, total = 0;
        v.replace(/^[-+]/, "").split(":").forEach(function (p) { total = total * 60 + Number(p.replace(/_/g, "")); });
        old = String(sign * total);
      }
      else if (/^[-+]?\d[\d_]*_[\d_]*$/.test(v)) { kind = "underscore"; old = v.replace(/_/g, ""); }
      if (kind) found.push({ line: k + 1, value: v, kind: kind, old: old });
    }
    return found;
  }

  // 展開したあとの大きさと循環を確かめ、JSON にできない数（.inf・.nan）を数える
  function inspect(v) {
    var count = 0, chars = 0, nonFinite = 0, ancestors = new Set();
    function walk(x) {
      if (++count > MAX_NODES) throw { tooBig: true };
      if (typeof x === "string") { if ((chars += x.length) > MAX_CHARS) throw { tooBig: true }; return; }
      if (typeof x === "number") { if (!isFinite(x)) nonFinite++; return; }
      if (x === null || typeof x !== "object") return;
      if (ancestors.has(x)) throw { cycle: true };
      ancestors.add(x);
      if (Array.isArray(x)) for (var k = 0; k < x.length; k++) walk(x[k]);
      else { var keys = Object.keys(x); for (var j = 0; j < keys.length; j++) { chars += keys[j].length; walk(x[keys[j]]); } }
      ancestors.delete(x);
    }
    walk(v);
    return { nonFinite: nonFinite };
  }

  function parseYAML(text, notes) {
    var t = stripBom(text), docs = [];
    tagLog = {};
    bigLog = [];
    try {
      jsyaml.loadAll(t, function (d) { docs.push(d === undefined ? null : d); }, { schema: yamlSchema() });
    } catch (e) {
      tagLog = null;
      bigLog = null;
      if (e && e.mark) {
        var pos = offsetOf(t, e.mark.line + 1, e.mark.column + 1);
        throw fail("YAML", t, pos, translateYaml(e.reason || ""), e.reason || "");
      }
      throw { title: "YAML を読めませんでした", message: String(e && e.message || e) };
    }
    var tags = Object.keys(tagLog), bigs = bigLog;
    tagLog = null;
    bigLog = null;
    if (bigs.length) notes.push({ kind: "warn", text: "桁の多い数値は丸められます（" + bigs.join("、") + "）。値を変えたくないときは、元の YAML で引用符で囲んで文字列にしてください" });

    var data = docs.length === 0 ? null : docs.length === 1 ? docs[0] : docs;
    try {
      var r = inspect(data);
      if (r.nonFinite) notes.push({ kind: "warn", text: "無限大・非数（.inf・.nan）が " + r.nonFinite + " か所あります。JSON ではこれらを表せないため null になります" });
    } catch (e) {
      if (e && e.cycle) throw { title: "変換できません", message: "アンカー（&）を、その中から自分自身のエイリアス（*）で参照しているため、展開すると終わりません" };
      if (e && e.tooBig) throw { title: "変換をやめました", message: "エイリアス（*）を展開すると大きくなりすぎます（値が " + MAX_NODES.toLocaleString() + " 個、または文字が " + (MAX_CHARS / 1024 / 1024) + "M 字を超えます）。エイリアスを重ねて大きくするデータ（いわゆる Billion laughs）かもしれません" };
      throw e;
    }

    if (docs.length > 1) notes.push({ kind: "info", text: "「---」で区切られた " + docs.length + " 件の文書を、配列にまとめました（YAML に書き出すときは、もとのとおり --- で区切ります）" });
    if (docs.length === 0) notes.push({ kind: "info", text: "中身のない YAML です（コメントだけ・空）。null として扱います" });
    var cfn = tags.filter(function (t2) { return CFN_TAGS[t2]; });
    var other = tags.filter(function (t2) { return !CFN_TAGS[t2]; });
    if (cfn.length) notes.push({ kind: "info", text: "CloudFormation の短縮形 " + cfn.join("・") + " を、JSON と同じ形（{\"Ref\": …}・{\"Fn::Sub\": …} など）にしました" });
    if (other.length) notes.push({ kind: "warn", text: "タグ " + other.join("・") + " は外して、値だけにしました" });

    if (/(^|[\s\[{,])\*[^\s,\[\]{}#]+/.test(t) || /(^|\s)<<\s*:/.test(t)) {
      notes.push({ kind: "info", text: "アンカー（&）・エイリアス（*）・マージ（<<）は、中身を展開して出力しました" });
    }
    if (/(^|\s)#/.test(t)) notes.push({ kind: "info", text: "コメント（#）は出力に残りません" });

    var pit = yaml11Pitfalls(t);
    if (pit.length) {
      var names = { bool: "真偽値", octal: "8進数", sexa: "60進数", underscore: "区切りの _ 入りの数" };
      var items = pit.slice(0, 6).map(function (p) {
        var now;
        try { now = JSON.stringify(jsyaml.load(p.value, { schema: yamlSchema() })); } catch (e2) { now = "?"; }
        return p.line + " 行目 " + p.value + "（このツール: " + now + "／YAML 1.1: " + p.old + "・" + names[p.kind] + "）";
      });
      notes.push({
        kind: "warn", line: pit[0].line,
        text: "古い YAML 1.1 の読み方では値が変わる書き方があります: " + items.join("、") + (pit.length > 6 ? " ほか " + (pit.length - 6) + " か所" : "") +
          "。このツールは YAML 1.2 で読みます。どちらでも同じ意味にするには、文字列なら引用符で囲みます"
      });
    }
    return { data: data, docs: docs.length > 1 ? docs : null };
  }

  // YAML 1.1（PyYAML など）が数値として読む書き方（1_000・0b101・0x_1F・1:20 など）。PyYAML の正規表現に合わせている。
  // js-yaml は yes・no・0755・22:22 などは自分で引用符を付けるが、_ 入りの数などは付けないため、書き出すときにこれも「数値に見える」として扱わせる
  var YAML11_NUMBER = /^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+|[-+]?[0-9][0-9_]*\.[0-9_]*(?:[eE][-+]?[0-9]+)?|[-+]?\.[0-9][0-9_]*(?:[eE][-+]?[0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*)$/;
  var dumpSchema = null;
  function yamlDumpSchema() {
    if (dumpSchema) return dumpSchema;
    dumpSchema = jsyaml.DEFAULT_SCHEMA.extend({
      implicit: [new jsyaml.Type("tag:friegen.github.io,2026:yaml11-number", {
        kind: "scalar",
        resolve: function (d) { return typeof d === "string" && YAML11_NUMBER.test(d); }
      })]
    });
    return dumpSchema;
  }

  function renderYAML(data, docs, indent, sort) {
    var opts = { schema: yamlDumpSchema(), indent: indent === "4" ? 4 : 2, lineWidth: -1, noRefs: true, sortKeys: !!sort, flowLevel: indent === "min" ? 0 : -1 };
    if (docs) return docs.map(function (d) { return jsyaml.dump(d, opts); }).join("---\n");
    return jsyaml.dump(data, opts);
  }

  // ---------- CSV ----------

  var DELIMS = [",", "\t", ";", "|"];

  // RFC 4180 の CSV を行の配列にする。rowLines は各行が始まる行番号（エラー・注意の表示用）。
  // 中身のない行は [] にする（"" と書いた1列の空の値 [""] と区別する）
  function parseCsvRows(text, delim, limit) {
    var rows = [], rowLines = [], row = [], i = 0, n = text.length, line = 1, rowLine = 1;
    var dc = delim.charCodeAt(0), stray = 0, strayLine = 0;
    if (text.charCodeAt(0) === 0xfeff) i = 1;
    if (i >= n) return { rows: rows, rowLines: rowLines, stray: 0 };
    for (;;) {
      var field, quoted = text.charCodeAt(i) === 34;
      if (quoted) {
        var start = i, seg = ++i;
        field = "";
        for (;;) {
          var q = text.indexOf('"', i);
          if (q < 0) {
            var e1 = new Error("csv");
            e1.jycPos = start;
            e1.msg = "引用符（\"）が閉じていません。この値の終わりに \" が必要です（値の中の \" は \"\" と2つ重ねます）";
            throw e1;
          }
          for (var p = text.indexOf("\n", i); p !== -1 && p < q; p = text.indexOf("\n", p + 1)) line++;
          if (text.charCodeAt(q + 1) === 34) { field += text.slice(seg, q + 1); i = q + 2; seg = i; continue; }
          field += text.slice(seg, q);
          i = q + 1;
          break;
        }
        var c0 = text.charCodeAt(i);
        if (i < n && c0 !== dc && c0 !== 10 && c0 !== 13) {
          // 閉じた " の後ろの空白だけは許す
          var j0 = i;
          while (j0 < n && (text.charCodeAt(j0) === 32 || text.charCodeAt(j0) === 9) && text.charCodeAt(j0) !== dc) j0++;
          var c1 = text.charCodeAt(j0);
          if (j0 < n && c1 !== dc && c1 !== 10 && c1 !== 13) {
            var e2 = new Error("csv");
            e2.jycPos = i;
            e2.msg = "引用符で囲んだ値の後ろに、区切り文字・改行ではない文字があります。値の中の \" は \"\" と2つ重ねます";
            throw e2;
          }
          i = j0;
        }
      } else {
        var j = i;
        while (j < n) { var c = text.charCodeAt(j); if (c === dc || c === 10 || c === 13) break; j++; }
        field = text.slice(i, j);
        if (field.indexOf('"') >= 0) { stray++; if (!strayLine) strayLine = line; }
        i = j;
      }
      row.push(field);
      if (row.length === 1 && field === "" && !quoted) row = [];
      if (i >= n) { rows.push(row); rowLines.push(rowLine); break; }
      var cc = text.charCodeAt(i);
      if (cc === dc) {
        if (!row.length) row = [""];
        i++;
        if (i >= n) { row.push(""); rows.push(row); rowLines.push(rowLine); break; }
        continue;
      }
      i += cc === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      line++;
      rows.push(row); rowLines.push(rowLine);
      row = []; rowLine = line;
      if (i >= n || (limit && rows.length >= limit)) break;
    }
    return { rows: rows, rowLines: rowLines, stray: stray, strayLine: strayLine };
  }

  // 先頭の 20 行ほどで、列の数がいちばんそろう区切り文字を選ぶ
  function detectDelimiter(text) {
    var sample = text.slice(0, 65536), best = { d: ",", score: 0 };
    DELIMS.forEach(function (d) {
      var r;
      try { r = parseCsvRows(sample, d, 20); } catch (e) { return; }
      var rows = r.rows.filter(function (x) { return x.length > 0; });
      if (rows.length > 1 && sample.length === 65536) rows.pop(); // 途中で切った最後の行は数えない
      if (!rows.length) return;
      var counts = {}, mode = 0, modeN = 0;
      rows.forEach(function (x) { counts[x.length] = (counts[x.length] || 0) + 1; });
      Object.keys(counts).forEach(function (k) { if (counts[k] > modeN) { modeN = counts[k]; mode = Number(k); } });
      if (mode < 2) return;
      var score = (modeN / rows.length) * 10 + Math.min(mode, 50) / 100;
      if (score > best.score) best = { d: d, score: score };
    });
    return best.d;
  }

  var NUM_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

  function cellValue(s, opts) {
    if (s === "" || s === undefined) return opts.empty === "omit" ? undefined : opts.empty === "null" ? null : "";
    if (!opts.infer) return s;
    if (NUM_RE.test(s)) {
      // 数値にして書き戻したときに同じ文字になるものだけ数値にする。
      // 1.50・1.0・1e5・-0 や、桁の多い ID（丸められる）は、値が変わらないよう文字列のまま
      var num = Number(s);
      return isFinite(num) && String(num) === s ? num : s;
    }
    if (s === "true" || s === "TRUE" || s === "True") return true;
    if (s === "false" || s === "FALSE" || s === "False") return false;
    if (s === "null") return null;
    var f = s.charAt(0), l = s.charAt(s.length - 1);
    if ((f === "[" && l === "]") || (f === "{" && l === "}")) { try { return JSON.parse(s); } catch (e) { /* 文字列のまま */ } }
    return s;
  }

  // 「a.b[0].c」→ ["a", "b", 0, "c"]。入れ子を表していない名前は null
  function parsePath(k) {
    if (!/[.\[]/.test(k)) return null;
    var parts = [], re = /(^|\.)([^.\[\]]+)|\[(\d{1,4})\]/g, m, rebuilt = "";
    while ((m = re.exec(k))) {
      if (m[3] !== undefined) { parts.push(Number(m[3])); rebuilt += "[" + m[3] + "]"; }
      else { if (m[1] === "" && parts.length) return null; parts.push(m[2]); rebuilt += m[1] + m[2]; }
    }
    if (rebuilt !== k || typeof parts[0] !== "string") return null;
    return parts;
  }

  function buildPaths(keys) {
    var paths = keys.map(function (k) { return parsePath(k) || [k]; });
    if (!keys.some(function (k) { return parsePath(k); })) return null;
    // ぶつかり（「a」と「a.b」、「a[0]」と「a.x」）を調べる
    var root = { kids: Object.create(null), leaf: false, type: null };
    for (var p = 0; p < paths.length; p++) {
      var node = root, path = paths[p];
      for (var s = 0; s < path.length; s++) {
        var seg = path[s], t = typeof seg === "number" ? "arr" : "obj";
        if (node.leaf) return { conflict: keys[p] };
        if (node.type && node.type !== t) return { conflict: keys[p] };
        node.type = t;
        var key = String(seg);
        if (!node.kids[key]) node.kids[key] = { kids: Object.create(null), leaf: false, type: null };
        node = node.kids[key];
      }
      if (node.leaf || node.type) return { conflict: keys[p] };
      node.leaf = true;
    }
    return { paths: paths };
  }

  function setPath(root, path, v) {
    var node = root;
    for (var s = 0; s < path.length - 1; s++) {
      var seg = path[s];
      var has = Array.isArray(node) ? node[seg] !== undefined : Object.prototype.hasOwnProperty.call(node, seg);
      if (!has) {
        var child = typeof path[s + 1] === "number" ? [] : {};
        if (Array.isArray(node)) node[seg] = child; else setProp(node, seg, child);
      }
      node = node[seg];
    }
    var last = path[path.length - 1];
    if (Array.isArray(node)) node[last] = v; else setProp(node, last, v);
  }

  function compact(v) {
    if (Array.isArray(v)) return v.filter(function () { return true; }).map(compact);
    if (isObj(v)) { Object.keys(v).forEach(function (k) { v[k] = compact(v[k]); }); }
    return v;
  }

  function parseCSV(text, opts, notes) {
    var t = stripBom(text);
    var delim = opts.delim === "auto" ? detectDelimiter(t) : opts.delim;
    var r;
    try { r = parseCsvRows(t, delim, 0); }
    catch (e) { if (e && e.jycPos !== undefined) throw fail("CSV", t, e.jycPos, e.msg); throw e; }
    var rows = [], rowLines = [];
    r.rows.forEach(function (x, k) { if (x.length) { rows.push(x); rowLines.push(r.rowLines[k]); } });
    var names = { ",": "カンマ", "\t": "タブ", ";": "セミコロン", "|": "縦棒（|）" };
    if (opts.delim === "auto") notes.push({ kind: "info", text: "区切り文字: " + names[delim] + "（自動判定）" });
    if (r.stray) notes.push({ kind: "warn", line: r.strayLine, text: "引用符で囲まれていない値の中に \" があります（" + r.strayLine + " 行目など " + r.stray + " か所）。そのままの文字として読みました" });

    // 列の数のばらつき
    var width = rows.length ? rows[0].length : 0, odd = [];
    for (var k = 1; k < rows.length; k++) if (rows[k].length !== width) odd.push(k);
    if (odd.length) {
      notes.push({
        kind: "warn", line: rowLines[odd[0]],
        text: "列の数がそろっていない行が " + odd.length + " 行あります（" + odd.slice(0, 5).map(function (x) { return rowLines[x] + " 行目: " + rows[x].length + " 列"; }).join("、") + "。1行目は " + width + " 列）。足りない列は空として扱います"
      });
    }
    return { rows: rows, rowLines: rowLines, delim: delim };
  }

  function csvRowsToData(rows, opts, notes) {
    if (!rows.length) return [];
    var cell = function (s) { return cellValue(s, opts); };
    var maxW = 0;
    rows.forEach(function (x) { if (x.length > maxW) maxW = x.length; });
    if (!opts.header) {
      return rows.map(function (x) {
        var out = [];
        for (var c = 0; c < maxW; c++) { var v = cell(x[c]); if (v !== undefined) out.push(v); else if (opts.empty !== "omit") out.push(""); }
        return out;
      });
    }
    // 見出し: 空・重複に名前を付ける
    var seen = Object.create(null), keys = [], renamed = [];
    for (var c = 0; c < maxW; c++) {
      var k = rows[0][c] === undefined ? "" : rows[0][c].trim() === rows[0][c] ? rows[0][c] : rows[0][c].trim();
      if (k === "") { k = "列" + (c + 1); renamed.push(k); }
      if (seen[k]) { var base = k, nn = 2; while (seen[base + "_" + nn]) nn++; k = base + "_" + nn; renamed.push(k); }
      seen[k] = true;
      keys.push(k);
    }
    if (renamed.length) notes.push({ kind: "warn", text: "見出しが空・重複している列に名前を付けました（" + renamed.slice(0, 5).join("、") + "）" });

    var paths = null;
    if (opts.unflatten) {
      var b = buildPaths(keys);
      if (b && b.conflict) notes.push({ kind: "warn", text: "列名「" + b.conflict + "」がほかの列名とぶつかるため、入れ子に戻さずに、列名をそのままキーにしました" });
      else if (b) paths = b.paths;
    }
    var arrayCol = paths ? paths.map(function (p) { return typeof p[p.length - 1] === "number"; }) : [];
    var out = new Array(rows.length - 1);
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r], o = {};
      for (var c2 = 0; c2 < keys.length; c2++) {
        var v = cell(row[c2]);
        if (v === undefined) continue;
        if (paths) {
          // 配列の列（tags[0] など）の空欄は、配列に入れない（要素の数が違う配列を CSV にしたときの空欄のため）
          if (arrayCol[c2] && (row[c2] === "" || row[c2] === undefined)) continue;
          setPath(o, paths[c2], v);
        } else setProp(o, keys[c2], v);
      }
      out[r - 1] = paths ? compact(o) : o;
    }
    if (paths) notes.push({ kind: "info", text: "「.」「[0]」の入った列名を、入れ子のオブジェクト・配列に戻しました" });
    return out;
  }

  function cellText(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return isFinite(v) ? String(v) : "";
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "string") return v;
    return JSON.stringify(v);
  }

  // JSON のデータ → CSV の行（見出しつき）。入れ子は「a.b」「tags[0]」の列にする
  function dataToRows(data, opts, notes) {
    var records = data;
    if (isObj(data)) {
      var keys = Object.keys(data);
      var arrKeys = keys.filter(function (k) { return Array.isArray(data[k]) && data[k].length && data[k].every(function (x) { return isObj(x); }); });
      if (arrKeys.length === 1) {
        records = data[arrKeys[0]];
        notes.push({ kind: "info", text: "「" + arrKeys[0] + "」の配列を表にしました" + (keys.length > 1 ? "（ほかの項目 " + (keys.length - 1) + " 個は出力していません）" : "") });
      } else {
        records = [data];
        notes.push({ kind: "info", text: "オブジェクト1つを1行にしました（表にするには、オブジェクトの配列 [ {…}, {…} ] を入れます）" });
      }
    } else if (!Array.isArray(data)) {
      records = [data];
    }
    if (!records.length) return { rows: [], header: false };

    // 配列の配列は、そのまま行にする
    if (records.every(Array.isArray)) {
      notes.push({ kind: "info", text: "配列の配列なので、見出しを付けずにそのまま行にしました" });
      return { rows: records.map(function (r) { return r.map(cellText); }), header: false };
    }

    var trie = { kids: Object.create(null), order: [], col: null }, flats = new Array(records.length);
    var clash = null, dotted = null, retyped = null, inferOpts = { infer: true, empty: "" };
    function put(out, name, text) {
      if (name in out && !clash) clash = name;   // 「a.b」というキーと、a の中の b がぶつかった
      out[name] = text;
    }
    function child(node, key) {
      var c = node.kids[key];
      if (!c) { c = node.kids[key] = { kids: Object.create(null), order: [], col: null, idx: key.charAt(0) === "[" ? Number(key.slice(1)) : -1 }; node.order.push(key); }
      return c;
    }
    function flatten(v, name, node, out) {
      if (isObj(v)) {
        var ks = Object.keys(v);
        if (!ks.length && name) { node.col = name; put(out, name, "{}"); return; }  // 空のオブジェクト（ほかの行に中身があれば、列を作らない）
        ks.forEach(function (k) {
          if (!dotted && /[.\[\]]/.test(k)) dotted = k;
          flatten(v[k], name ? name + "." + k : k, child(node, "." + k), out);
        });
      } else if (Array.isArray(v) && opts.arrays === "split" && v.length && name) {
        for (var k = 0; k < v.length; k++) flatten(v[k], name + "[" + k + "]", child(node, "[" + k), out);
      } else {
        node.col = name;
        if (Array.isArray(v) && !v.length) put(out, name, "[]");
        else {
          node.real = true;
          put(out, name, cellText(v));
          // "123"・"true" のような文字列は、CSV から読み戻すと数値・真偽値になる
          if (!retyped && typeof v === "string" && v !== "" && cellValue(v, inferOpts) !== v) retyped = v;
        }
      }
    }
    var prim = 0;
    for (var r = 0; r < records.length; r++) {
      var out = Object.create(null), rec = records[r];
      if (isObj(rec)) flatten(rec, "", trie, out);
      else { prim++; flatten(rec, "value", child(trie, ".value"), out); }
      flats[r] = out;
    }
    // 列の順番: 出てきた順。配列の番号は小さい順
    var cols = [], colSeen = Object.create(null);
    (function dfs(node) {
      // 空の [] {} だけの列は、ほかの行で中身の列（tags[0] など）があれば出さない
      if (node.col !== null && (node.real || !node.order.length) && !colSeen[node.col]) { colSeen[node.col] = true; cols.push(node.col); }
      var order = node.order.slice();
      if (order.some(function (k) { return k.charAt(0) === "["; })) {
        order.sort(function (a, b) {
          var ia = node.kids[a].idx, ib = node.kids[b].idx;
          if (ia >= 0 && ib >= 0) return ia - ib;
          return 0;
        });
      }
      order.forEach(function (k) { dfs(node.kids[k]); });
    })(trie);
    if (prim && prim < records.length) notes.push({ kind: "info", text: "オブジェクトでない要素 " + prim + " 個は「value」の列に入れました" });
    if (clash) notes.push({ kind: "warn", text: "列名「" + clash + "」が、「.」を含むキーと入れ子のキーの両方からできて、ぶつかっています。1つの列にまとめ、あとから出てきた値を入れました" });
    else if (dotted) notes.push({ kind: "info", text: "キー「" + dotted + "」のように「.」「[ ]」を含むキーがあります。この CSV を JSON に戻すと入れ子になるため、キーのまま戻したいときは「列を入れ子に戻す」のチェックを外して読みます" });
    if (retyped) notes.push({ kind: "info", text: "CSV には型がないため、文字列の \"" + (retyped.length > 20 ? retyped.slice(0, 20) + "…" : retyped) + "\" のような値は、JSON に戻すと数値・true/false・null になります（戻すときに「数値・true/false・null に変換」をオフにすると文字列のまま）" });

    var rows = new Array(records.length + 1);
    rows[0] = cols;
    for (var i = 0; i < flats.length; i++) {
      var f = flats[i], row = new Array(cols.length);
      for (var c = 0; c < cols.length; c++) { var x = f[cols[c]]; row[c] = x === undefined ? "" : x; }
      rows[i + 1] = row;
    }
    return { rows: rows, header: true };
  }

  function renderCSV(rows, opts) {
    var d = opts.delim, eol = opts.eol === "lf" ? "\n" : "\r\n";
    var needs = new RegExp('["\\r\\n' + (d === "\t" ? "\\t" : d === "|" ? "\\|" : d) + "]|^\\s|\\s$");
    var out = new Array(rows.length);
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r], cells = new Array(row.length);
      for (var c = 0; c < row.length; c++) {
        var s = row[c] === undefined || row[c] === null ? "" : String(row[c]);
        cells[c] = opts.quoteAll || needs.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }
      // 1列だけの空の値は "" と書く（空の行にすると、読み込むときに行ごと飛ばされるため）
      if (row.length === 1 && cells[0] === "") cells[0] = '""';
      out[r] = cells.join(d);
    }
    return out.length ? out.join(eol) + eol : "";
  }

  // ---------- 形式の自動判定と変換の全体 ----------

  function looksLikeCsv(text) {
    var lines = text.slice(0, 8192).split(/\r?\n/).filter(function (l) { return l.trim() && !/^\s*#/.test(l); }).slice(0, 20);
    if (!lines.length) return false;
    var yamlish = lines.filter(function (l) { return /^\s*(?:-\s|-$|---|\.\.\.|[^,\t;"]*?:(?:\s|$))/.test(l); }).length;
    if (yamlish >= lines.length / 2) return false;
    var d = detectDelimiter(text), r;
    try { r = parseCsvRows(text.slice(0, 8192), d, 20); } catch (e) { return lines.length > 1 && /[,\t]/.test(lines[0]); }
    var rows = r.rows.filter(function (x) { return x.length > 0; });
    return rows.length > 0 && rows[0].length > 1;
  }

  function detectFormat(text) {
    var t = stripBom(text), m = /\S/.exec(t);
    if (!m) return "json";
    var c = m[0];
    // { [ で始まれば JSON として読む。書き間違いのある JSON を YAML として読むと、
    // NaN・コメント・文字列の中の改行などの値が黙って変わるため（{a: 1} などの YAML は「入力」で YAML を選ぶ）
    if (c === "{" || c === "[") return "json";
    if (c === '"' && /^\s*"[^"\n]*"\s*$/.test(t)) return "json";
    return looksLikeCsv(t) ? "csv" : "yaml";
  }

  /*
    o: {
      inFmt: auto | json | yaml | csv,  outFor(inFmt) → json | yaml | csv,
      indent: 2 | 4 | tab | min, sort,
      csvIn: { delim: auto|,|\t|;||, header, infer, unflatten, empty: ""|null|omit },
      csvOut: { delim, arrays: split|json, quoteAll, eol: crlf|lf }
    }
    返り値: { inFmt, outFmt, output, notes, table: { rows, header } | null, stat }
            失敗したとき { inFmt, outFmt, error: { title, message, detail, line, col, snippet }, notes }
  */
  function convert(text, o) {
    var notes = [], inFmt = o.inFmt === "auto" ? detectFormat(text) : o.inFmt;
    var outFmt = o.outFor(inFmt), res = { inFmt: inFmt, outFmt: outFmt, notes: notes, table: null };
    try {
      if (inFmt === "csv" && outFmt === "csv") {
        // CSV → CSV（区切り文字・引用符の付け方の変更）は、型を変えずに行をそのまま書き直す
        var pc = parseCSV(text, o.csvIn, notes);
        res.output = renderCSV(pc.rows, o.csvOut);
        res.table = { rows: pc.rows, header: o.csvIn.header };
        res.stat = { records: Math.max(0, pc.rows.length - (o.csvIn.header ? 1 : 0)), cols: pc.rows.length ? pc.rows[0].length : 0 };
        return res;
      }
      var data, docs = null, inRows = null;
      if (inFmt === "json") data = parseJSON(text, notes, o.inFmt === "auto");
      else if (inFmt === "yaml") { var py = parseYAML(text, notes); data = py.data; docs = py.docs; }
      else {
        var p = parseCSV(text, o.csvIn, notes);
        inRows = p.rows;
        data = csvRowsToData(p.rows, o.csvIn, notes);
      }
      if (outFmt === "json") {
        res.output = renderJSON(data, o.indent, o.sort) + (o.indent === "min" ? "" : "\n");
      } else if (outFmt === "yaml") {
        res.output = renderYAML(data, docs, o.indent, o.sort);
      } else {
        var t = dataToRows(o.sort ? sortDeep(data) : data, o.csvOut, notes);
        res.output = renderCSV(t.rows, o.csvOut);
        res.table = t;
        res.stat = { records: Math.max(0, t.rows.length - (t.header ? 1 : 0)), cols: t.rows.length ? t.rows[0].length : 0 };
      }
      if (inRows && !res.table) res.table = { rows: inRows, header: o.csvIn.header };
      return res;
    } catch (e) {
      if (e && e.title) { res.error = e; return res; }
      res.error = { title: "変換できませんでした", message: String(e && e.message || e) };
      return res;
    }
  }

  var Core = {
    convert: convert, detectFormat: detectFormat, parseCsvRows: parseCsvRows, detectDelimiter: detectDelimiter,
    renderCSV: renderCSV, dataToRows: dataToRows, csvRowsToData: csvRowsToData, findJsonError: findJsonError,
    yaml11Pitfalls: yaml11Pitfalls, offsetOf: offsetOf
  };
  global.FriegenConvert = Core;
  if (typeof module === "object" && module.exports) module.exports = Core;
  if (typeof document === "undefined") return;

  // ---------- 画面の動き ----------

  var SAMPLES = {
    yaml: [
      "# アプリの設定（サンプル）",
      "app:",
      "  name: サンプルアプリ",
      "  version: 1.4.0",
      "  debug: false",
      "defaults: &defaults",
      "  timeout: 30",
      "  retry: 3",
      "servers:",
      "  - host: api.example.com",
      "    <<: *defaults",
      "  - host: backup.example.com",
      "    <<: *defaults",
      "    timeout: 60",
      "message: |",
      "  こんにちは。",
      "  2行目です。",
      "country: NO",
      ""
    ].join("\n"),
    jsonConfig: JSON.stringify({
      name: "sample-app",
      version: "1.4.0",
      private: true,
      scripts: { build: "vite build", test: "vitest" },
      features: ["dark-mode", "export"],
      answer: "no",
      port: "22:22",
      owner: null
    }, null, 2) + "\n",
    jsonTable: JSON.stringify([
      { id: 1, name: "田中 太郎", email: "taro@example.com", address: { pref: "東京都", city: "千代田区" }, tags: ["新規", "メルマガ"], note: "カンマ, を含む値" },
      { id: 2, name: "鈴木 \"ハナコ\" 花子", email: "hanako@example.com", address: { pref: "大阪府", city: "大阪市" }, tags: ["既存"], note: "改行を\n含む値" },
      { id: 3, name: "佐藤 次郎", email: null, address: { pref: "北海道", city: "札幌市" }, tags: [], note: "" }
    ], null, 2) + "\n",
    csv: [
      "id,name,price,in_stock,address.pref,address.city,tags[0],tags[1],note",
      "1,りんご,120,true,青森県,弘前市,果物,赤,\"甘い, おいしい\"",
      "2,バナナ,98,false,沖縄県,石垣市,果物,,\"2行の\r\nメモ\"",
      "3,\"牛乳 \"\"特選\"\"\",230,true,北海道,中標津町,飲み物,,",
      "4,郵便番号,0012345,true,東京都,千代田区,,,先頭の 0 は文字列のまま",
      ""
    ].join("\r\n")
  };

  var EXT = { json: "json", yaml: "yaml", csv: "csv" };
  var MIME = { json: "application/json", yaml: "application/yaml", csv: "text/csv" };
  var LABEL = { json: "JSON", yaml: "YAML", csv: "CSV" };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }

  function formatBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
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

  function flash(btn, text) {
    var orig = btn.getAttribute("data-label") || btn.textContent;
    btn.setAttribute("data-label", orig);
    btn.textContent = text;
    setTimeout(function () { btn.textContent = orig; }, 1200);
  }

  // バイト列 → 文字列。BOM を見て、なければ UTF-8、UTF-8 として読めなければ Shift_JIS（Excel で保存した CSV）
  function decodeBytes(buf) {
    var b = new Uint8Array(buf);
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder("utf-8").decode(b.subarray(3)), enc: "UTF-8（BOM 付き）" };
    if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(b.subarray(2)), enc: "UTF-16" };
    if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(b.subarray(2)), enc: "UTF-16" };
    try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), enc: "UTF-8" }; }
    catch (e) {
      try { return { text: new TextDecoder("shift_jis").decode(b), enc: "Shift_JIS" }; }
      catch (e2) { return { text: new TextDecoder("utf-8").decode(b), enc: "UTF-8" }; }
    }
  }

  // select の値「tab」→ タブ文字（属性にタブをそのまま書かないため）
  function delimOf(v) { return v === "tab" ? "\t" : v; }

  function init(root) {
    function $(role) { return root.querySelector('[data-role="' + role + '"]'); }
    var page = root.getAttribute("data-page") === "csv" ? "csv" : "yaml";
    var PAIR = page === "csv" ? { json: "csv", yaml: "csv", csv: "json" } : { json: "yaml", yaml: "json", csv: "json" };
    var input = $("input"), output = $("output"), inFmt = $("in-format"), outFmt = $("out-format");
    var indent = $("indent"), sort = $("sort"), detected = $("detected"), outLabel = $("out-label"), stat = $("stat");
    var notesEl = $("notes"), previewWrap = $("preview-wrap"), preview = $("preview"), previewNote = $("preview-note");
    var fileInput = $("file"), csvInBox = $("csv-in"), csvOutBox = $("csv-out"), shapeBox = $("shape");
    var ci = { delim: $("in-delim"), header: $("in-header"), infer: $("in-infer"), unflatten: $("in-unflatten"), empty: $("in-empty") };
    var co = { delim: $("out-delim"), arrays: $("out-arrays"), quoteAll: $("out-quote"), eol: $("out-eol"), bom: $("out-bom") };
    var tabOption = indent.querySelector('option[value="tab"]');
    var userOut = false, last = null, baseName = "data", fileNote = null;

    function opts() {
      return {
        inFmt: inFmt.value,
        outFor: function (f) { return userOut ? outFmt.value : PAIR[f]; },
        indent: indent.value, sort: sort.checked,
        csvIn: { delim: delimOf(ci.delim.value), header: ci.header.checked, infer: ci.infer.checked, unflatten: ci.unflatten.checked, empty: ci.empty.value },
        csvOut: { delim: delimOf(co.delim.value), arrays: co.arrays.value, quoteAll: co.quoteAll.checked, eol: co.eol.value }
      };
    }

    function showGroups(inF, outF) {
      csvInBox.hidden = inF !== "csv";
      csvOutBox.hidden = outF !== "csv";
      shapeBox.hidden = outF === "csv";
      tabOption.disabled = outF === "yaml";
      if (outF === "yaml" && indent.value === "tab") indent.value = "2";
      Array.prototype.forEach.call(root.querySelectorAll("[data-preset]"), function (b) {
        var p = b.getAttribute("data-preset").split(">");
        b.setAttribute("aria-pressed", String(inF === p[0] && outF === p[1] && (inFmt.value !== "auto" || userOut)));
      });
    }

    function renderNotes(list) {
      notesEl.innerHTML = "";
      list.forEach(function (n) {
        var li = document.createElement("li");
        li.className = "jyc-note jyc-note-" + n.kind;
        li.appendChild(document.createTextNode(n.text));
        if (n.line) {
          var b = document.createElement("button");
          b.type = "button";
          b.className = "jyc-jump";
          b.textContent = n.line + " 行目へ";
          b.addEventListener("click", function () { jump(n.line, n.col || 1); });
          li.appendChild(b);
        }
        notesEl.appendChild(li);
      });
      notesEl.hidden = !list.length;
    }

    function jump(line, col) {
      var pos = offsetOf(input.value, line, col);
      input.focus();
      input.setSelectionRange(pos, Math.min(input.value.length, pos + 1));
      var lh = parseFloat(getComputedStyle(input).lineHeight) || 20;
      input.scrollTop = Math.max(0, (line - 3) * lh);
    }

    function renderPreview(table) {
      if (!table || !table.rows.length) { previewWrap.hidden = true; return; }
      var rows = table.rows, maxR = 100, maxC = 40, html = "", width = 0;
      rows.forEach(function (r) { if (r.length > width) width = r.length; });
      var cols = Math.min(width, maxC);
      function cells(r, tag) {
        var s = "";
        for (var c = 0; c < cols; c++) s += "<" + tag + ">" + escapeHtml(r[c] === undefined ? "" : r[c]) + "</" + tag + ">";
        return s;
      }
      var start = 0;
      if (table.header) { html += "<thead><tr>" + cells(rows[0], "th") + "</tr></thead>"; start = 1; }
      html += "<tbody>";
      for (var r = start; r < Math.min(rows.length, start + maxR); r++) html += "<tr>" + cells(rows[r], "td") + "</tr>";
      html += "</tbody>";
      preview.innerHTML = html;
      var dataRows = rows.length - start, parts = [];
      if (dataRows > maxR) parts.push("最初の " + maxR + " 行");
      if (width > maxC) parts.push("最初の " + maxC + " 列");
      previewNote.textContent = (dataRows) + " 行 × " + width + " 列" + (parts.length ? "（" + parts.join("・") + "だけ表示）" : "");
      previewWrap.hidden = false;
    }

    function setOutput(text) {
      output.classList.remove("dt-error-state");
      if (text.length > BIG_OUTPUT) {
        output.textContent = text.slice(0, SHOWN_OUTPUT) + "\n…";
        return true;
      }
      output.textContent = text;
      return false;
    }

    var actionBtns = root.querySelectorAll('[data-action="copy"], [data-action="download"], [data-action="swap"]');
    function update() {
      render();
      // 結果がないとき（空・エラー）は、コピー・保存・逆向きを押せないようにする
      Array.prototype.forEach.call(actionBtns, function (b) { b.disabled = !last; });
    }

    function render() {
      var text = input.value;
      input.classList.remove("dt-error");
      input.setAttribute("aria-invalid", "false");
      if (!text.trim()) {
        last = null;
        var outF = userOut ? outFmt.value : (inFmt.value !== "auto" ? PAIR[inFmt.value] : outFmt.value);
        detected.textContent = "";
        outLabel.textContent = "出力（" + LABEL[outF] + "）";
        stat.textContent = "";
        output.classList.remove("dt-error-state");
        output.innerHTML = '<span class="dt-msg">左に JSON・YAML・CSV を貼り付けると、ここに変換した結果が出ます</span>';
        renderNotes(fileNote ? [fileNote] : []);
        renderPreview(null);
        showGroups(inFmt.value === "auto" ? "" : inFmt.value, outF);
        return;
      }
      var r = convert(text, opts());
      if (!userOut) outFmt.value = r.outFmt;
      detected.textContent = inFmt.value === "auto" ? "自動判定: " + LABEL[r.inFmt] : LABEL[r.inFmt];
      outLabel.textContent = "出力（" + LABEL[r.outFmt] + "）";
      showGroups(r.inFmt, r.outFmt);
      var notes = fileNote ? [fileNote].concat(r.notes) : r.notes.slice();
      if (r.error) {
        last = null;
        var e = r.error;
        input.classList.add("dt-error");
        input.setAttribute("aria-invalid", "true");
        output.classList.add("dt-error-state");
        output.textContent = e.title + "\n" + e.message + (e.snippet ? "\n\n" + e.snippet : "") + (e.detail ? "\n\n（" + e.detail.split("\n")[0] + "）" : "");
        stat.textContent = "エラー";
        if (e.line) notes.unshift({ kind: "error", line: e.line, col: e.col, text: e.title });
        renderNotes(notes);
        renderPreview(null);
        return;
      }
      last = r;
      if (setOutput(r.output)) notes.push({ kind: "info", text: "結果が大きいため、画面には最初の " + formatBytes(SHOWN_OUTPUT) + " だけ出しています。コピー・ダウンロードでは全部を写せます" });
      var bytes = new Blob([r.output]).size;
      stat.textContent = r.stat ? r.stat.records + " 行 × " + r.stat.cols + " 列・" + formatBytes(bytes) : formatBytes(bytes);
      renderNotes(notes);
      renderPreview(r.table);
    }

    var timer = null;
    function schedule() {
      clearTimeout(timer);
      var big = input.value.length > 300000;
      if (big) stat.textContent = "変換中…";
      timer = setTimeout(update, big ? 500 : 150);
    }

    function loadText(text, name) {
      input.value = text;
      if (name) {
        baseName = name.replace(/\.[^.]+$/, "") || "data";
        var ext = (/\.([^.]+)$/.exec(name) || [])[1];
        ext = ext ? ext.toLowerCase() : "";
        var f = { json: "json", jsonl: "json", ndjson: "json", yaml: "yaml", yml: "yaml", csv: "csv", tsv: "csv" }[ext];
        if (f) inFmt.value = f;
        if (ext === "tsv") ci.delim.value = "tab";
      }
      update();
    }

    function readFile(file) {
      if (!file) return;
      if (file.size > 50 * 1024 * 1024) { fileNote = { kind: "error", text: "ファイルが大きすぎます（50 MB まで）" }; update(); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var d = decodeBytes(reader.result);
        fileNote = { kind: "info", text: "ファイル「" + file.name + "」を " + d.enc + " として読みました" };
        loadText(d.text, file.name);
      };
      reader.readAsArrayBuffer(file);
    }

    input.addEventListener("input", function () { fileNote = null; schedule(); });
    inFmt.addEventListener("change", update);
    outFmt.addEventListener("change", function () { userOut = true; update(); });
    [indent, sort, ci.delim, ci.header, ci.infer, ci.unflatten, ci.empty, co.delim, co.arrays, co.quoteAll, co.eol].forEach(function (el) {
      el.addEventListener("change", update);
    });
    fileInput.addEventListener("change", function () { readFile(fileInput.files[0]); fileInput.value = ""; });
    input.addEventListener("dragover", function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0) { e.preventDefault(); input.classList.add("jyc-drop"); } });
    input.addEventListener("dragleave", function () { input.classList.remove("jyc-drop"); });
    input.addEventListener("drop", function (e) {
      input.classList.remove("jyc-drop");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); readFile(e.dataTransfer.files[0]); }
    });
    output.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        var sel = window.getSelection(), range = document.createRange();
        range.selectNodeContents(output);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });

    function sampleFor() {
      var f = inFmt.value;
      if (f === "csv") return SAMPLES.csv;
      if (f === "yaml") return SAMPLES.yaml;
      var out = userOut ? outFmt.value : PAIR[f === "auto" ? (page === "csv" ? "json" : "yaml") : f];
      if (f === "json") return out === "csv" ? SAMPLES.jsonTable : SAMPLES.jsonConfig;
      if (out === "csv") return SAMPLES.jsonTable;
      if (out === "yaml") return SAMPLES.jsonConfig;
      return page === "csv" ? SAMPLES.csv : SAMPLES.yaml;
    }

    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action], button[data-preset]");
      if (!btn) return;
      var preset = btn.getAttribute("data-preset");
      if (preset) {
        var p = preset.split(">");
        inFmt.value = p[0];
        outFmt.value = p[1];
        userOut = true;
        if (!input.value.trim()) { fileNote = null; input.value = sampleFor(); }
        update();
        return;
      }
      var action = btn.getAttribute("data-action");
      if (action === "sample") { fileNote = null; baseName = "sample"; input.value = sampleFor(); update(); }
      else if (action === "clear") { fileNote = null; baseName = "data"; input.value = ""; update(); input.focus(); }
      else if (action === "open") fileInput.click();
      else if (action === "swap") {
        if (!last) return;
        var newIn = last.outFmt, newOut = last.inFmt, wasTab = co.delim.value === "tab";
        input.value = last.output;
        inFmt.value = newIn;
        outFmt.value = newOut;
        userOut = true;
        if (newIn === "csv") ci.delim.value = wasTab ? "tab" : "auto";
        fileNote = null;
        update();
      } else if (action === "copy") {
        if (!last) return;
        copyText(last.output).then(function () { flash(btn, "✓ コピーしました"); });
      } else if (action === "download") {
        if (!last) return;
        var f = last.outFmt, ext = f === "csv" && co.delim.value === "tab" ? "tsv" : EXT[f];
        var parts = [last.output];
        if (f === "csv" && co.bom.checked) parts.unshift("\ufeff");
        var blob = new Blob(parts, { type: (ext === "tsv" ? "text/tab-separated-values" : MIME[f]) + ";charset=utf-8" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = baseName + "." + ext;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        flash(btn, "✓ 保存しました");
      }
    });

    update();
  }

  function start() {
    var root = document.getElementById("jyc-root");
    if (!root) return;
    if (!global.jsyaml) {
      root.innerHTML = '<p class="dt-noscript">YAML を読み書きする部品を読み込めませんでした。ページを読み込み直してください。</p>';
      return;
    }
    jsyaml = global.jsyaml;
    init(root);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : globalThis);
