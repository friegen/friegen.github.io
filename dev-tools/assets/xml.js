/* XML フォーマッター・差分比較（/dev-tools/xml-diff/）。共通の部品は diff-tool.js
   - 正しい XML かどうかは、ブラウザの DOMParser で確かめる（タグの閉じ忘れ・対応の誤りなども見つける）
   - 整形は自前で字句に分けて行う（XML 宣言・コメント・CDATA・DOCTYPE をそのまま残すため） */
(function () {
  "use strict";

  // DOMParser のエラーの要素の名前空間（ブラウザによって違うので、わざと誤った XML を読ませて調べる）
  var ERROR_NS = (function () {
    try {
      var d = new DOMParser().parseFromString("<", "application/xml");
      return d.getElementsByTagName("parsererror")[0].namespaceURI;
    } catch (e) { return null; }
  })();

  function validate(text) {
    if (typeof DOMParser === "undefined") return null;
    var doc = new DOMParser().parseFromString(text, "application/xml");
    var err = ERROR_NS ? doc.getElementsByTagNameNS(ERROR_NS, "parsererror")[0] : doc.getElementsByTagName("parsererror")[0];
    if (!err) return null;
    // Chrome は文の後ろに「Below is a rendering of the page up to the first error.」を付けるので取り除く
    var raw = (err.textContent || "").replace(/\r/g, "").replace(/Below is a rendering of the page.*$/i, "");
    // Chrome:「error on line 1 at column 20: …」、Firefox:「XML Parsing Error: … Line Number 1, Column 20:」
    var m = /error on line (\d+) at column (\d+):\s*([^\n]*)/i.exec(raw);
    if (m) return m[1] + " 行目・" + m[2] + " 文字目: " + m[3].trim();
    var lines = raw.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
    var pos = /Line Number (\d+), Column (\d+)/i.exec(raw);
    return (pos ? pos[1] + " 行目・" + pos[2] + " 文字目: " : "") + (lines[0] || "XML として読み取れません");
  }

  // ---- 字句に分ける ----
  // decl: <?xml ?> / pi: <?…?> / comment / cdata / doctype / open / close / selfclose / text
  function tokenize(src) {
    var tokens = [], i = 0, n = src.length, end;
    function need(pos, what) { if (pos < 0) throw new Error(what + "が閉じられていません"); return pos; }
    while (i < n) {
      if (src.charAt(i) !== "<") {
        end = src.indexOf("<", i);
        if (end < 0) end = n;
        tokens.push({ type: "text", raw: src.substring(i, end) });
        i = end;
      } else if (src.startsWith("<!--", i)) {
        end = need(src.indexOf("-->", i + 4), "コメント");
        tokens.push({ type: "comment", raw: src.substring(i, end + 3) }); i = end + 3;
      } else if (src.startsWith("<![CDATA[", i)) {
        end = need(src.indexOf("]]>", i + 9), "CDATA");
        tokens.push({ type: "cdata", raw: src.substring(i, end + 3) }); i = end + 3;
      } else if (src.substr(i, 9).toUpperCase() === "<!DOCTYPE") {
        // [ ] の中（内部サブセット）に > があってもよいように、[ があれば ]> まで読む
        var gt = src.indexOf(">", i), br = src.indexOf("[", i);
        end = br >= 0 && (gt < 0 || br < gt) ? need(src.indexOf("]", br), "DOCTYPE") : i;
        end = need(src.indexOf(">", end), "DOCTYPE");
        tokens.push({ type: "doctype", raw: src.substring(i, end + 1) }); i = end + 1;
      } else if (src.charAt(i + 1) === "?") {
        end = need(src.indexOf("?>", i), "処理命令（<? ?>）");
        tokens.push({ type: /^<\?xml[\s?]/.test(src.substr(i, 6)) ? "decl" : "pi", raw: src.substring(i, end + 2) }); i = end + 2;
      } else if (src.charAt(i + 1) === "/") {
        end = need(src.indexOf(">", i), "終了タグ");
        tokens.push({ type: "close", name: src.substring(i + 2, end).trim() }); i = end + 1;
      } else {
        end = need(findTagEnd(src, i), "タグ");
        var inner = src.substring(i + 1, end).trim();
        var self = inner.charAt(inner.length - 1) === "/";
        if (self) inner = inner.slice(0, -1).trim();
        var tag = parseTag(inner);
        tokens.push({ type: self ? "selfclose" : "open", name: tag.name, attrs: tag.attrs }); i = end + 1;
      }
    }
    return tokens;
  }

  // タグの終わりの > を探す（属性の値の中の > は飛ばす）
  function findTagEnd(src, start) {
    var quote = null;
    for (var i = start + 1; i < src.length; i++) {
      var ch = src.charAt(i);
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") return i;
    }
    return -1;
  }

  function parseTag(inner) {
    var m = /^[^\s]+/.exec(inner);
    if (!m) throw new Error("タグの名前がありません");
    var attrs = [], re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, a, rest = inner.slice(m[0].length);
    while ((a = re.exec(rest))) attrs.push({ name: a[1], value: a[2] !== undefined ? a[2] : a[3] });
    return { name: m[0], attrs: attrs };
  }

  function renderAttrs(attrs, sort) {
    if (!attrs.length) return "";
    var list = attrs.slice();
    if (sort) list.sort(function (x, y) { return x.name < y.name ? -1 : x.name > y.name ? 1 : 0; });
    // 値は書かれていたまま（&amp; などもそのまま）。値に " があるときは ' で囲む
    return list.map(function (x) {
      var q = x.value.indexOf('"') >= 0 ? "'" : '"';
      return " " + x.name + "=" + q + x.value + q;
    }).join("");
  }

  // ---- 整形 ----
  function format(tokens, indent, sort) {
    var pad = indent < 0 ? "" : new Array(indent + 1).join(" ");
    var nl = indent < 0 ? "" : "\n";
    var out = [], depth = 0;
    function line(s) { out.push(new Array(depth + 1).join(pad) + s + nl); }
    function openTag(t) { return "<" + t.name + renderAttrs(t.attrs, sort) + ">"; }

    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i], t2 = tokens[i + 1], t3 = tokens[i + 2];
      if (t.type === "open") {
        // <a></a>（中が空・空白だけ）と <a>1行の文字</a> は1行にまとめる
        if (t2 && t2.type === "close" && t2.name === t.name) { line(openTag(t) + "</" + t.name + ">"); i += 1; continue; }
        if (t2 && t2.type === "text" && t3 && t3.type === "close" && t3.name === t.name) {
          var s = t2.raw.trim();
          if (s.indexOf("\n") < 0) { line(openTag(t) + s + "</" + t.name + ">"); i += 2; continue; }
        }
        line(openTag(t)); depth++;
      } else if (t.type === "close") {
        depth = Math.max(0, depth - 1); line("</" + t.name + ">");
      } else if (t.type === "selfclose") {
        line("<" + t.name + renderAttrs(t.attrs, sort) + "/>");
      } else if (t.type === "text") {
        var txt = t.raw.trim();
        if (txt) line(txt);
      } else {
        line(t.raw);
      }
    }
    return out.join("").replace(/\n+$/, "");
  }

  function parse(text) {
    if (!text || !text.trim()) return { state: "empty" };
    var err = validate(text);
    if (err) return { state: "error", message: err };
    var tokens;
    try { tokens = tokenize(text); }
    catch (e) { return { state: "error", message: e.message }; }
    return { state: "ok", render: function (indent, sort) { return format(tokens, indent, sort); } };
  }

  FriegenDiffTool.create({
    root: document.getElementById("dt-root"),
    noun: "XML",
    sortWord: "属性",
    parse: parse,
    sample: [
      '<?xml version="1.0" encoding="UTF-8"?>\n<user id="1" role="admin"><name>Alice</name><email>alice@example.com</email><!-- 管理者のアカウント --><tags><tag>active</tag><tag>verified</tag></tags></user>',
      '<?xml version="1.0" encoding="UTF-8"?>\n<user role="user" id="1"><name>Alice</name><email>alice@example.jp</email><tags><tag>active</tag><tag>premium</tag><tag>verified</tag></tags><since>2026-04-20</since></user>'
    ]
  });
})();
