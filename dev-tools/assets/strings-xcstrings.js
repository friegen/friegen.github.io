/*
  strings.xml ⇄ Localizable.xcstrings 変換（/dev-tools/strings-xcstrings/）。手書き。
  - 読めるもの: Android の strings.xml（言語ごと）・iOS の Localizable.xcstrings（String Catalog）・Localizable.strings・.stringsdict
  - 書き出すもの: Localizable.xcstrings ／ Localizable.strings ＋ .stringsdict（言語ごと）／ Android の strings.xml（言語ごと）
  - 読み込んだものは、いったん「キー → 言語 → 値（文字列 or 複数形）」にまとめてから書き出す
  - 書式（%s ⇄ %@・%d ⇄ %lld）とエスケープは、読むときに外し、書くときに付け直す
  入力はすべてブラウザの中だけで処理し、どこにも送らない（ファイルも FileReader で読むだけ）。
*/
(function (global) {
  "use strict";

  var QUANTITIES = ["zero", "one", "two", "few", "many", "other"];

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ---------------------------------------------------------------
  // 言語のコード
  //   内部では BCP 47 の形（ja・pt-BR・zh-Hant）で持つ。"" は既定（Android の values/・iOS の Base）
  // ---------------------------------------------------------------
  var LEGACY_TO_NEW = { "in": "id", "iw": "he", "ji": "yi" };   // Android の古いコード → 今のコード
  var NEW_TO_LEGACY = { "id": "in", "he": "iw", "yi": "ji" };

  function makeCode(lang, script, region) {
    lang = lang.toLowerCase();
    var note = null;
    if (LEGACY_TO_NEW[lang]) { note = lang + " → " + LEGACY_TO_NEW[lang]; lang = LEGACY_TO_NEW[lang]; }
    if (script) script = script.charAt(0).toUpperCase() + script.slice(1).toLowerCase();
    if (region) region = region.toUpperCase();
    // 中国語は、iOS では地域より文字（簡体・繁体）で分けるのがふつう
    if (lang === "zh" && !script && (region === "TW" || region === "CN")) {
      var to = region === "TW" ? "zh-Hant" : "zh-Hans";
      return { code: to, note: "zh-" + region + " → " + to };
    }
    return { code: [lang, script, region].filter(Boolean).join("-"), note: note };
  }

  // Android の values フォルダの名前 → { code, extra（言語以外の修飾子） }
  function parseValuesFolder(name) {
    var tokens = name.split("-");
    if (tokens[0] !== "values") return null;
    var lang = null, script = null, region = null, extra = [], i = 1;
    while (i < tokens.length && /^(mcc|mnc)\d+$/.test(tokens[i])) { extra.push(tokens[i]); i++; }
    if (i < tokens.length) {
      var t = tokens[i];
      if (/^b\+/.test(t)) {
        var parts = t.slice(2).split("+");
        lang = parts[0];
        for (var k = 1; k < parts.length; k++) {
          if (!script && !region && /^[A-Za-z]{4}$/.test(parts[k])) script = parts[k];
          else if (!region && /^([A-Za-z]{2}|\d{3})$/.test(parts[k])) region = parts[k];
          else return null;
        }
        i++;
      } else if (/^[a-z]{2,3}$/.test(t)) {
        lang = t; i++;
        if (i < tokens.length && /^r[A-Z]{2}$/.test(tokens[i])) { region = tokens[i].slice(1); i++; }
      }
    }
    for (; i < tokens.length; i++) extra.push(tokens[i]);
    if (lang && !/^[A-Za-z]{2,3}$/.test(lang)) return null;
    var r = lang ? makeCode(lang, script, region) : { code: "", note: null };
    r.extra = extra;
    return r;
  }

  // 「言語」の欄に入ったもの（values-ja・ja.lproj・ja・pt_BR・パス）→ { code, note, folder } または { error }
  function parseLangField(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return { code: "" };
    var m = /(?:^|[\/\\])(values(?:-[^\/\\]*)?)(?:[\/\\]|$)/.exec(s);
    if (m) {
      var f = parseValuesFolder(m[1]);
      if (!f) return { error: "Android のフォルダの名前として読めません" };
      if (f.extra.length) return { error: "言語ではない修飾子（" + f.extra.join("-") + "）が付いています" };
      f.folder = m[1];
      return f;
    }
    m = /(?:^|[\/\\])([^\/\\]+)\.lproj(?:[\/\\]|$)/i.exec(s);
    if (m) s = m[1];
    if (/^base$/i.test(s)) return { code: "" };
    var p = s.replace(/_/g, "-").split("-");
    if (!/^[A-Za-z]{2,3}$/.test(p[0])) return { error: "言語のコードとして読めません（例: values-ja・ja・pt-BR）" };
    var script = null, region = null;
    for (var i = 1; i < p.length; i++) {
      if (!script && !region && /^[A-Za-z]{4}$/.test(p[i])) script = p[i];
      else if (!region && /^([A-Za-z]{2}|\d{3})$/.test(p[i])) region = p[i];
      else return { error: "言語のコードとして読めません（例: values-ja・ja・pt-BR）" };
    }
    return makeCode(p[0], script, region);
  }

  // BCP 47 → Android の values フォルダ
  function androidFolder(code) {
    var p = code.split("-"), lang = p[0], script = null, region = null;
    for (var i = 1; i < p.length; i++) {
      if (/^[A-Za-z]{4}$/.test(p[i])) script = p[i]; else region = p[i];
    }
    if (!script && (!region || /^[A-Z]{2}$/.test(region))) {
      return "values-" + (NEW_TO_LEGACY[lang] || lang) + (region ? "-r" + region : "");
    }
    // 文字（Hant など）や数字の地域（419）は BCP 47 の書き方（values-b+zh+Hant）にする
    return "values-b+" + p.join("+");
  }

  // ---------------------------------------------------------------
  // 書式（%s・%d・%@ など）
  //   空白のフラグは入れない（「50% done」の「% d」を書式と見なさないため）
  // ---------------------------------------------------------------
  var SPEC_RE = /%(?:(\d+)\$)?([-#+0,'(]*)(\d+)?(?:\.(\d+))?(hh|h|ll|l|q|z|t|j|L)?([diouxXeEfFgGaAcCsSp@n%])/g;

  function specParts(text) {
    var out = [], m;
    SPEC_RE.lastIndex = 0;
    while ((m = SPEC_RE.exec(text))) if (m[6] !== "%") out.push({ pos: m[1], conv: m[6], len: m[5] || "" });
    return out;
  }

  function buildSpec(pos, flags, width, prec, len, conv) {
    return "%" + (pos ? pos + "$" : "") + flags + (width || "") + (prec ? "." + prec : "") + len + conv;
  }

  // Android（Java の書式）→ iOS（printf と %@）
  function toIosSpecs(text, stats) {
    return text.replace(SPEC_RE, function (all, pos, flags, width, prec, len, conv) {
      if (conv === "%") return all;
      if (conv === "n") { stats.add("%n → 改行"); return "\n"; }
      var c = conv, f = flags || "";
      if (f.indexOf(",") >= 0) { f = f.replace(/,/g, "'"); stats.add("%,d（3桁区切り）→ %'lld"); }
      if (conv === "s" || conv === "S") { c = "@"; stats.add("%s → %@"); }
      else if (conv === "d" || conv === "i") { c = "lld"; len = ""; stats.add("%d → %lld"); }
      else if (conv === "c") { c = "C"; stats.add("%c → %C"); }
      else if (/^[oxX]$/.test(conv)) { len = "ll"; stats.add("%" + conv + " → %ll" + conv); }
      if ((conv === "s" || conv === "S") && width) stats.add("%10s などの幅（iOS の %@ では効きません）");
      return buildSpec(pos, f, width, prec, len || "", c);
    });
  }

  // iOS → Android。値が2つ以上で位置（%1$）がないときは、位置を付ける（Android のビルドでエラーになるため）
  function toAndroidSpecs(text, stats) {
    var converted = text.replace(SPEC_RE, function (all, pos, flags, width, prec, len, conv) {
      if (conv === "%") return all;
      var c = conv, f = flags || "", l = len || "";
      if (f.indexOf("'") >= 0) { f = f.replace(/'/g, ","); stats.add("%'d → %,d（3桁区切り）"); }
      if (conv === "@" || conv === "S") { c = "s"; l = ""; stats.add("%@ → %s"); }
      else if (/^[diuD]$/.test(conv)) { c = "d"; if (l || conv !== "d") stats.add("%" + l + conv + " → %d"); l = ""; }
      else if (/^[oxX]$/.test(conv)) { if (l) stats.add("%" + l + conv + " → %" + conv); l = ""; }
      else if (/^[eEfFgGaA]$/.test(conv)) { if (l) stats.add("%" + l + conv + " → %" + conv); l = ""; }
      else if (conv === "C") { c = "c"; stats.add("%C → %c"); }
      else if (conv === "p") { c = "s"; stats.add("%p → %s"); }
      return buildSpec(pos, f, width, prec, l, c);
    });
    var parts = specParts(converted);
    if (parts.length > 1 && parts.every(function (p) { return !p.pos; })) {
      var n = 0;
      converted = converted.replace(SPEC_RE, function (all, pos, flags, width, prec, len, conv) {
        if (conv === "%") return all;
        n++;
        return buildSpec(String(n), flags || "", width, prec, len || "", conv);
      });
      stats.add("値が2つ以上の書式に位置を付けた（%s %s → %1$s %2$s）");
    }
    return converted;
  }

  // ---------------------------------------------------------------
  // 報告（変換できなかったもの・確かめてほしいもの・書き換えたもの）
  // ---------------------------------------------------------------
  function Report() {
    this.items = [];
    this.counts = {};   // 書き換えの回数（"%s → %@" など）
    var self = this;
    this.stats = { add: function (label) { self.counts[label] = (self.counts[label] || 0) + 1; } };
  }
  Report.prototype.add = function (level, msg, key, where) {
    this.items.push({ level: level, msg: msg, key: key || null, where: where || null });
  };

  // ---------------------------------------------------------------
  // XML を読む（DOMParser）
  // ---------------------------------------------------------------
  var ERROR_NS = (function () {
    try {
      var d = new DOMParser().parseFromString("<", "application/xml");
      return d.getElementsByTagName("parsererror")[0].namespaceURI;
    } catch (e) { return null; }
  })();

  function parseXml(text) {
    var doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ""), "application/xml");
    var err = ERROR_NS ? doc.getElementsByTagNameNS(ERROR_NS, "parsererror")[0] : doc.getElementsByTagName("parsererror")[0];
    if (!err) return { doc: doc };
    var raw = (err.textContent || "").replace(/\r/g, "").replace(/Below is a rendering of the page.*$/i, "");
    var m = /error on line (\d+) at column (\d+):\s*([^\n]*)/i.exec(raw);
    if (m) return { error: "XML の書き方に誤りがあります（" + m[1] + " 行目・" + m[2] + " 文字目: " + m[3].trim() + "）" };
    var pos = /Line Number (\d+), Column (\d+)/i.exec(raw);
    var first = raw.split("\n").map(function (s) { return s.trim(); }).filter(Boolean)[0] || "";
    return { error: "XML の書き方に誤りがあります（" + (pos ? pos[1] + " 行目・" + pos[2] + " 文字目: " : "") + first + "）" };
  }

  // ---------------------------------------------------------------
  // Android の strings.xml を読む
  //   文字列の中身は、Android のビルド（aapt2）と同じように読む:
  //   \n \t \' \" \\ \@ \? \uXXXX を外す・"…" の外の空白と改行は1つの空白にまとめ、前後は削る・"…" の中はそのまま
  // ---------------------------------------------------------------
  function AndroidText() { this.out = ""; this.quoted = false; this.space = false; this.badApos = false; }
  AndroidText.prototype.put = function (s) {
    if (this.space && this.out) this.out += " ";
    this.space = false;
    this.out += s;
  };
  AndroidText.prototype.feed = function (text) {
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (c === "\\" && i + 1 < text.length) {
        var n = text.charAt(++i);
        if (n === "n") this.put("\n");
        else if (n === "t") this.put("\t");
        else if (n === "u" && /^[0-9a-fA-F]{4}$/.test(text.substr(i + 1, 4))) {
          this.put(String.fromCharCode(parseInt(text.substr(i + 1, 4), 16))); i += 4;
        } else this.put(n);
      } else if (c === '"') {
        this.quoted = !this.quoted;
      } else if (!this.quoted && (c === " " || c === "\t" || c === "\n" || c === "\r")) {
        this.space = true;
      } else {
        if (c === "'" && !this.quoted) this.badApos = true;
        this.put(c);
      }
    }
  };

  function readAndroidText(el, flags) {
    var t = new AndroidText();
    (function walk(node) {
      for (var ch = node.firstChild; ch; ch = ch.nextSibling) {
        if (ch.nodeType === 3) t.feed(ch.data);
        else if (ch.nodeType === 4) { if (/<[a-zA-Z\/]/.test(ch.data)) flags.html = true; t.feed(ch.data); }
        else if (ch.nodeType === 1) {
          var name = ch.localName;
          if (name === "g" || name === "annotation") { flags.dropped = flags.dropped || {}; flags.dropped[ch.nodeName] = true; walk(ch); continue; }
          flags.html = true;
          var attrs = "";
          for (var i = 0; i < ch.attributes.length; i++) {
            attrs += " " + ch.attributes[i].name + '="' + ch.attributes[i].value.replace(/"/g, "&quot;") + '"';
          }
          t.put("<" + ch.nodeName + attrs + ">");
          walk(ch);
          t.put("</" + ch.nodeName + ">");
        }
      }
    })(el);
    if (t.badApos) flags.badApos = true;
    return t.out;
  }

  function parseAndroid(text, where, report) {
    var r = parseXml(text);
    if (r.error) return { error: r.error };
    var root = r.doc.documentElement;
    if (!root || root.localName !== "resources") return { error: "<resources> で始まる strings.xml ではありません" };
    var records = [], ignored = {}, seen = {};
    for (var el = root.firstElementChild; el; el = el.nextElementSibling) {
      var tag = el.localName, name = el.getAttribute("name");
      if (tag !== "string" && tag !== "plurals" && tag !== "string-array" && tag !== "array") {
        ignored[tag] = (ignored[tag] || 0) + 1;
        continue;
      }
      if (!name) { report.add("error", "<" + tag + "> に name がないので読み飛ばしました", null, where); continue; }
      if (tag === "string-array" || tag === "array") {
        report.add("error", "<" + tag + "> は String Catalog・.strings に同じ仕組みがないので変換できません（1つずつの <string> に分けてください）", name, where);
        continue;
      }
      if (seen[name]) report.add("warn", "同じファイルに同じ name が2つあります（あとのものを使いました）", name, where);
      seen[name] = true;
      var flags = {}, rec;
      var translatable = el.getAttribute("translatable") !== "false";
      var formatted = el.getAttribute("formatted") !== "false";
      if (tag === "string") {
        var value = readAndroidText(el, flags);
        rec = { key: name, kind: "string", value: value, translatable: translatable, formatted: formatted };
        var alias = /^@\+?string\/([A-Za-z0-9_.]+)$/.exec(value.trim());
        if (alias) rec.alias = alias[1];
      } else {
        var forms = {}, count = 0;
        for (var it = el.firstElementChild; it; it = it.nextElementSibling) {
          if (it.localName !== "item") continue;
          var q = it.getAttribute("quantity");
          if (QUANTITIES.indexOf(q) < 0) { report.add("warn", "quantity=\"" + q + "\" は複数形の種類にないので読み飛ばしました", name, where); continue; }
          forms[q] = readAndroidText(it, flags);
          count++;
        }
        if (!count) { report.add("error", "<plurals> に <item> がないので読み飛ばしました", name, where); continue; }
        if (!forms.other) report.add("warn", "<plurals> に quantity=\"other\" がありません（iOS でも Android でも other は必ず要ります）", name, where);
        rec = { key: name, kind: "plural", forms: forms, translatable: translatable, formatted: formatted };
      }
      if (flags.html) report.add("warn", "HTML のタグ（<b> など）や CDATA の中のタグは、文字としてそのまま残しました。iOS では文字のまま表示されます", name, where);
      if (flags.dropped) report.add("info", Object.keys(flags.dropped).join("・") + " のタグを外して、中の文字だけにしました", name, where);
      if (flags.badApos) report.add("warn", "\\ の付いていない ' があります（Android のビルドではエラーになります）", name, where);
      records.push(rec);
    }
    var ign = Object.keys(ignored);
    if (ign.length) {
      report.add("info", "文字列ではないもの（" + ign.map(function (t) { return "<" + t + "> " + ignored[t] + " 個"; }).join("・") + "）は対象外なので読み飛ばしました", null, where);
    }
    return { records: records };
  }

  // ---------------------------------------------------------------
  // Localizable.strings を読む（"key" = "value"; とコメント）
  // ---------------------------------------------------------------
  function parseDotStrings(text) {
    text = text.replace(/^\uFEFF/, "");
    var i = 0, n = text.length, records = [], comment = null;
    function lineAt(p) { var l = 1; for (var k = 0; k < p && k < n; k++) if (text.charCodeAt(k) === 10) l++; return l; }
    function fail(msg) { throw new Error(".strings の書き方に誤りがあります（" + lineAt(i) + " 行目: " + msg + "）"); }
    function skip() {
      for (;;) {
        while (i < n && /\s/.test(text.charAt(i))) i++;
        if (text.startsWith("/*", i)) {
          var e = text.indexOf("*/", i + 2);
          if (e < 0) fail("コメント /* が閉じられていません");
          comment = text.substring(i + 2, e).trim(); i = e + 2;
        } else if (text.startsWith("//", i)) {
          var nl = text.indexOf("\n", i); if (nl < 0) nl = n;
          comment = text.substring(i + 2, nl).trim(); i = nl;
        } else return;
      }
    }
    function quoted() {
      var s = "";
      i++;
      while (i < n) {
        var c = text.charAt(i);
        if (c === '"') { i++; return s; }
        if (c === "\\") {
          var e = text.charAt(i + 1);
          if ((e === "U" || e === "u") && /^[0-9a-fA-F]{4}$/.test(text.substr(i + 2, 4))) {
            s += String.fromCharCode(parseInt(text.substr(i + 2, 4), 16)); i += 6; continue;
          }
          s += { n: "\n", t: "\t", r: "\r", "0": "\0" }[e] || e; i += 2; continue;
        }
        s += c; i++;
      }
      fail("\" が閉じられていません");
    }
    function token() {
      if (text.charAt(i) === '"') return quoted();
      var m = /^[^\s=;"\/]+/.exec(text.substring(i, i + 400));
      if (!m) fail("キーか値があるはずの所に「" + text.charAt(i) + "」があります");
      i += m[0].length;
      return m[0];
    }
    for (;;) {
      comment = null;
      skip();
      if (i >= n) break;
      var c0 = comment;
      var key = token(), value;
      skip();
      if (text.charAt(i) === ";") { value = key; }
      else {
        if (text.charAt(i) !== "=") fail("= がありません");
        i++; skip();
        value = token(); skip();
        if (text.charAt(i) !== ";") fail("; がありません");
      }
      i++;
      records.push({ key: key, kind: "string", value: value, comment: c0 && !/^No comment provided by engineer\.?$/i.test(c0) ? c0 : null });
    }
    return { records: records };
  }

  // ---------------------------------------------------------------
  // .stringsdict（plist）を読む。変数が1つの複数形だけ扱える
  // ---------------------------------------------------------------
  function plistValue(el) {
    if (!el) return null;
    switch (el.localName) {
      case "dict":
        var obj = {}, key = null;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
          if (c.localName === "key") key = c.textContent;
          else if (key != null) { obj[key] = plistValue(c); key = null; }
        }
        return obj;
      case "array":
        var arr = [];
        for (var a = el.firstElementChild; a; a = a.nextElementSibling) arr.push(plistValue(a));
        return arr;
      case "true": return true;
      case "false": return false;
      default: return el.textContent;
    }
  }

  function parseStringsdict(text, where, report) {
    var r = parseXml(text);
    if (r.error) return { error: r.error };
    var root = r.doc.documentElement;
    if (!root || root.localName !== "plist") return { error: "<plist> で始まる .stringsdict ではありません" };
    var top = plistValue(root.firstElementChild);
    if (!top || typeof top !== "object") return { error: ".stringsdict の中身（<dict>）がありません" };
    var records = [];
    Object.keys(top).forEach(function (key) {
      var d = top[key];
      var fmt = d && d.NSStringLocalizedFormatKey;
      if (typeof fmt !== "string") { report.add("error", "NSStringLocalizedFormatKey がないので読み飛ばしました", key, where); return; }
      var vars = fmt.match(/%(?:\d+\$)?#@[^@]+@/g) || [];
      if (vars.length !== 1) {
        report.add("error", vars.length ? "変数が2つ以上ある複数形（" + vars.join("・") + "）は変換できません" : "複数形の変数（%#@…@）がありません", key, where);
        return;
      }
      var vname = /#@([^@]+)@/.exec(vars[0])[1], sub = d[vname];
      if (!sub || sub.NSStringFormatSpecTypeKey !== "NSStringPluralRuleType") {
        report.add("error", "複数形（NSStringPluralRuleType）ではないので変換できません", key, where);
        return;
      }
      var at = fmt.indexOf(vars[0]), pre = fmt.substring(0, at), post = fmt.substring(at + vars[0].length);
      var forms = {}, any = false;
      QUANTITIES.forEach(function (q) { if (typeof sub[q] === "string") { forms[q] = pre + sub[q] + post; any = true; } });
      if (!any) { report.add("error", "複数形の形（one・other など）がありません", key, where); return; }
      if (pre || post) report.add("info", "変数の前後の文（" + (pre + "…" + post).trim() + "）を、複数形のそれぞれの形に入れました", key, where);
      records.push({ key: key, kind: "plural", forms: forms });
    });
    return { records: records };
  }

  // ---------------------------------------------------------------
  // Localizable.xcstrings（String Catalog）を読む
  // ---------------------------------------------------------------
  function resolveNode(node, ctx) {
    if (!node || typeof node !== "object") return undefined;
    if (node.stringUnit) {
      var v = node.stringUnit.value;
      return typeof v === "string" ? v : undefined;
    }
    var vars = node.variations;
    if (vars && typeof vars === "object") {
      if (vars.plural) {
        var forms = {}, ok = false;
        Object.keys(vars.plural).forEach(function (q) {
          var r = resolveNode(vars.plural[q], ctx);
          if (typeof r === "string" && QUANTITIES.indexOf(q) >= 0) { forms[q] = r; ok = true; }
        });
        return ok ? { forms: forms } : undefined;
      }
      if (vars.device) {
        var keys = Object.keys(vars.device);
        var pick = vars.device.other ? "other" : (vars.device.iphone ? "iphone" : keys[0]);
        ctx.device = pick;
        return resolveNode(vars.device[pick], ctx);
      }
      ctx.unknown = Object.keys(vars).join("・");
    }
    return undefined;
  }

  function parseXcstrings(text, where, report) {
    var json;
    try { json = JSON.parse(text.replace(/^\uFEFF/, "")); }
    catch (e) { return { error: "JSON として読み取れません（" + e.message + "）" }; }
    if (!json || typeof json !== "object" || !json.strings || typeof json.strings !== "object") {
      return { error: "xcstrings ではありません（\"strings\" がありません）" };
    }
    var src = typeof json.sourceLanguage === "string" && json.sourceLanguage ? json.sourceLanguage : "en";
    var records = [];
    Object.keys(json.strings).forEach(function (key) {
      if (key === "") return;
      var e = json.strings[key] || {};
      var locs = e.localizations && typeof e.localizations === "object" ? e.localizations : {};
      var translatable = e.shouldTranslate !== false;
      var comment = typeof e.comment === "string" ? e.comment : null;
      var kindSeen = null;
      Object.keys(locs).forEach(function (lang) {
        var loc = locs[lang], ctx = {};
        var r = resolveNode(loc, ctx);
        if (loc && loc.substitutions && typeof loc.substitutions === "object") {
          var subs = Object.keys(loc.substitutions);
          if (typeof r !== "string" || subs.length !== 1) {
            report.add("error", "置き換え（substitutions）が2つ以上あるので変換できません", key, lang);
            return;
          }
          var sub = loc.substitutions[subs[0]], sr = resolveNode(sub, ctx);
          if (!sr || !sr.forms) { report.add("error", "置き換え（substitutions）の複数形が読めないので変換できません", key, lang); return; }
          var spec = "%" + (sub.argNum ? sub.argNum + "$" : "") + (sub.formatSpecifier || "lld");
          var subRe = new RegExp("%(?:\\d+\\$)?#@" + subs[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "@", "g");
          var forms = {};
          Object.keys(sr.forms).forEach(function (q) {
            forms[q] = r.replace(subRe, function () { return sr.forms[q].replace(/%arg/g, spec); });
          });
          report.add("info", "置き換え（substitutions）を、1つの複数形にまとめました", key, lang);
          r = { forms: forms };
        }
        if (ctx.device) report.add("warn", "端末ごとの値（device）は「" + ctx.device + "」の値だけを使いました", key, lang);
        if (r === undefined) {
          if (ctx.unknown) report.add("error", "対応していない種類の値（" + ctx.unknown + "）なので変換できません", key, lang);
          return;
        }
        var rec = typeof r === "string"
          ? { key: key, lang: lang, kind: "string", value: r }
          : { key: key, lang: lang, kind: "plural", forms: r.forms };
        rec.translatable = translatable; rec.comment = comment;
        kindSeen = kindSeen || rec.kind;
        records.push(rec);
      });
      // 元の言語の値がないときは、キーそのものが元の文（Xcode がコードから拾った文字列）
      if (!locs[src]) {
        records.push(kindSeen === "plural"
          ? { key: key, lang: src, kind: "plural", forms: { other: key }, translatable: translatable, comment: comment, implicit: true }
          : { key: key, lang: src, kind: "string", value: key, translatable: translatable, comment: comment, implicit: true });
      }
    });
    return { records: records, json: json, sourceLanguage: src };
  }

  // ---------------------------------------------------------------
  // 種類を見分ける
  // ---------------------------------------------------------------
  function detectType(text, name) {
    if (name) {
      if (/\.xcstrings$/i.test(name)) return "xcstrings";
      if (/\.stringsdict$/i.test(name)) return "stringsdict";
      if (/\.strings$/i.test(name)) return "strings";
      if (/\.xml$/i.test(name)) return "android";
    }
    var t = String(text || "").replace(/^\uFEFF/, "").trim();
    if (!t) return "empty";
    if (t.charAt(0) === "{") return "xcstrings";
    if (/<plist[\s>]/.test(t.substring(0, 2000))) return "stringsdict";
    if (t.charAt(0) === "<") return "android";
    return "strings";
  }

  var TYPE_LABEL = { android: "strings.xml", xcstrings: "xcstrings", strings: ".strings", stringsdict: ".stringsdict", empty: "空" };

  // ---------------------------------------------------------------
  // 入力をまとめる
  //   entries: [{ label, type, lang（欄の文字）, text }]
  // ---------------------------------------------------------------
  function convert(entries, opts) {
    var report = new Report();
    var source = opts.sourceLanguage || "en";
    var base = null;        // いちばん初めの xcstrings（書き出すときに、ほかの項目を残す土台）
    var parsed = [];
    var folderHints = {};   // 言語 → 読み込んだ Android のフォルダの名前（書き出すときに同じ名前にする）
    var langNotes = [];     // 「values-ja → ja」の対応

    entries.forEach(function (en) {
      if (en.type === "empty") return;
      var where = en.label;
      var res;
      try {
        if (en.type === "android") res = parseAndroid(en.text, where, report);
        else if (en.type === "strings") res = parseDotStrings(en.text);
        else if (en.type === "stringsdict") res = parseStringsdict(en.text, where, report);
        else res = parseXcstrings(en.text, where, report);
      } catch (e) { res = { error: e.message }; }
      if (res.error) { en.error = res.error; report.add("error", res.error, null, where); return; }
      en.error = null;
      if (en.type === "xcstrings") {
        if (!base) { base = { json: res.json, label: where }; source = res.sourceLanguage; }
        res.records.forEach(function (r) { r.platform = "ios"; r.fromBase = base.label === where; });
        parsed.push({ label: where, records: res.records, isBase: base.label === where });
        return;
      }
      var lf = parseLangField(en.lang);
      if (lf.error) { en.error = "言語: " + lf.error; report.add("error", "言語の欄が読めないので使いませんでした（" + lf.error + "）", null, where); return; }
      if (lf.folder && lf.code) folderHints[lf.code] = lf.folder;
      langNotes.push({ from: en.lang && String(en.lang).trim() ? String(en.lang).trim() : (en.type === "android" ? "values" : "Base"), code: lf.code, note: lf.note });
      res.records.forEach(function (r) {
        r.lang = lf.code;
        r.platform = en.type === "android" ? "android" : "ios";
      });
      parsed.push({ label: where, records: res.records, isBase: false });
    });

    // キー → 言語 → 値
    var keys = {}, order = [], langs = {};
    parsed.forEach(function (pe) {
      pe.records.forEach(function (r) {
        var lang = r.lang || source;
        langs[lang] = true;
        var k = keys[r.key];
        if (!k) { k = keys[r.key] = { key: r.key, kind: r.kind, translatable: true, comment: null, values: {} }; order.push(r.key); }
        if (k.kind !== r.kind) {
          report.add("error", "同じ名前で文字列と複数形の両方があるので、" + pe.label + " のもの（" + (r.kind === "plural" ? "複数形" : "文字列") + "）は使いませんでした", r.key, lang);
          return;
        }
        if (r.translatable === false) k.translatable = false;
        if (r.comment && !k.comment) k.comment = r.comment;
        var prev = k.values[lang];
        if (prev && !r.implicit) {
          if (!prev.implicit && JSON.stringify([prev.value, prev.forms]) !== JSON.stringify([r.value, r.forms])) {
            if (prev.fromBase) report.add("info", prev.where + " の値を、" + pe.label + " の値で上書きしました", r.key, lang);
            else report.add("warn", "2つの入力に同じ名前があり、値が違います（あとの " + pe.label + " の値を使いました）", r.key, lang);
          }
        } else if (prev && r.implicit) return;
        k.values[lang] = {
          value: r.value, forms: r.forms, platform: r.platform, formatted: r.formatted !== false,
          fromBase: !!(pe.isBase), alias: r.alias, implicit: !!r.implicit, where: pe.label
        };
      });
    });

    // @string/name の参照を、参照先の文字列にする
    order.forEach(function (key) {
      var k = keys[key];
      Object.keys(k.values).forEach(function (lang) {
        var v = k.values[lang];
        if (!v.alias) return;
        var t = keys[v.alias], tv = t && t.kind === "string" && (t.values[lang] || t.values[source]);
        if (tv && typeof tv.value === "string" && !tv.alias) {
          v.value = tv.value;
          report.add("info", "@string/" + v.alias + " を、参照先の文字列にしました", key, lang);
        } else {
          report.add("warn", "参照先の @string/" + v.alias + " が見つからないので、そのまま残しました", key, lang);
        }
      });
    });

    var langList = Object.keys(langs).sort(function (a, b) {
      if (a === source) return -1;
      if (b === source) return 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    if (base && base.json.strings) {
      // 土台の xcstrings にしかない言語も数える
      Object.keys(base.json.strings).forEach(function (key) {
        var l = (base.json.strings[key] || {}).localizations;
        if (l) Object.keys(l).forEach(function (code) { if (langList.indexOf(code) < 0) langList.push(code); });
      });
    }

    var model = { keys: keys, order: order, langs: langList, source: source, folderHints: folderHints, base: base };
    var target = opts.output;
    if (target === "auto") {
      var hasAndroid = entries.some(function (e) { return e.type === "android" && !e.error; });
      target = hasAndroid ? "xcstrings" : "android";
    }
    var files = [];
    if (order.length || base) {
      if (target === "xcstrings") files = emitXcstrings(model, opts, report);
      else if (target === "strings") files = emitDotStrings(model, opts, report);
      else files = emitAndroid(model, opts, report);
      checkMissing(model, target, report);
    }

    var plurals = 0;
    order.forEach(function (key) { if (keys[key].kind === "plural") plurals++; });
    return {
      files: files, report: report, target: target, source: source,
      keyCount: order.length, pluralCount: plurals, langs: langList,
      langNotes: langNotes, hasBase: !!base
    };
  }

  // Java にしかない書式（%b・%h・%tY などの日時・( のフラグ）。iOS に同じものがない
  var JAVA_ONLY_RE = /%(?:\d+\$)?[-#+0,]*\d*(?:\.\d+)?[bBhHtT]|%(?:\d+\$)?[-#+0,]*\([-#+0,]*\d*(?:\.\d+)?[dfeEgG]/;

  function convertSpecs(s, target, report, key, lang) {
    if (target === "ios" && JAVA_ONLY_RE.test(s.replace(/%%/g, ""))) {
      report.add("warn", "iOS にない Java の書式（%b・%h・%tY などの日時・%(d）があるので、そのまま残しました。Swift 側で文字にしてから %@ で渡してください", key, lang);
    }
    return target === "ios" ? toIosSpecs(s, report.stats) : toAndroidSpecs(s, report.stats);
  }

  // 値を、書き出す先に合わせた書式にする
  function textFor(v, target, opts, report, key, lang) {
    var s = v.value;
    if (opts.convertFormat && v.formatted && v.platform !== target) s = convertSpecs(s, target, report, key, lang);
    return s;
  }

  function formsFor(v, target, opts, report, key, lang) {
    var out = {};
    var conv = opts.convertFormat && v.formatted && v.platform !== target;
    QUANTITIES.forEach(function (q) {
      if (v.forms[q] == null) return;
      var s = v.forms[q];
      if (conv) s = convertSpecs(s, target, report, key, lang);
      out[q] = s;
    });
    if (conv && target === "ios") {
      // iOS の複数形は数（数値）で形を選ぶ。値が1つだけで %@（Android の %s）なら、数値の %lld にする
      var all = [], multi = false;
      Object.keys(out).forEach(function (q) { var p = specParts(out[q]); if (p.length > 1) multi = true; all = all.concat(p); });
      if (!multi && all.length && all.every(function (p) { return p.conv === "@"; })) {
        Object.keys(out).forEach(function (q) {
          out[q] = out[q].replace(SPEC_RE, function (m, pos, flags, width, prec, len, c) {
            return c === "@" ? buildSpec(pos, flags || "", width, prec, "ll", "d") : m;
          });
        });
        report.add("warn", "複数形の中の %s を、数値の %lld にしました（iOS は渡した数で one・other などを選ぶため）。Swift 側では文字ではなく Int を渡してください。この xcstrings から Android に戻すと %d になります", key, lang);
      } else if (multi) {
        report.add("warn", "値が2つ以上ある複数形です。iOS では、どの値で形を選ぶかを Xcode で確かめてください", key, lang);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------
  // 書き出し: Localizable.xcstrings
  //   Xcode と同じ形（キーは名前の順・字下げ 2・「"key" : value」）
  // ---------------------------------------------------------------
  function xcodeJson(v, indent) {
    indent = indent || "";
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    var inner = indent + "  ";
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      return "[\n" + v.map(function (x) { return inner + xcodeJson(x, inner); }).join(",\n") + "\n" + indent + "]";
    }
    var keys = Object.keys(v).sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    if (!keys.length) return "{\n\n" + indent + "}";
    return "{\n" + keys.map(function (k) { return inner + JSON.stringify(k) + " : " + xcodeJson(v[k], inner); }).join(",\n") + "\n" + indent + "}";
  }

  function unit(value) { return { stringUnit: { state: "translated", value: value } }; }

  function emitXcstrings(model, opts, report) {
    var cat = model.base ? JSON.parse(JSON.stringify(model.base.json)) : { sourceLanguage: model.source, strings: {}, version: "1.0" };
    if (!cat.version) cat.version = "1.0";
    var added = 0, updated = 0;
    model.order.forEach(function (key) {
      var k = model.keys[key];
      var langs = Object.keys(k.values).filter(function (l) { return !k.values[l].fromBase && !k.values[l].implicit; });
      if (!langs.length) return;
      var entry = cat.strings[key];
      if (!entry) { entry = cat.strings[key] = { extractionState: "manual" }; added++; }
      else updated++;
      if (!k.translatable) entry.shouldTranslate = false;
      if (k.comment && !entry.comment) entry.comment = k.comment;
      if (!entry.localizations) entry.localizations = {};
      langs.forEach(function (lang) {
        if (!k.translatable && lang !== model.source) return;
        var v = k.values[lang];
        if (k.kind === "plural") {
          var forms = formsFor(v, "ios", opts, report, key, lang), p = {};
          Object.keys(forms).forEach(function (q) { p[q] = unit(forms[q]); });
          entry.localizations[lang] = { variations: { plural: p } };
        } else {
          entry.localizations[lang] = unit(textFor(v, "ios", opts, report, key, lang));
        }
      });
    });
    if (model.base && (added || updated)) {
      report.add("info", model.base.label + " を土台にして、キーを " + added + " 個足し、" + updated + " 個に訳を入れました（もとからある訳は、同じ言語の値があるものだけ上書き）");
    }
    var name = model.base && /\.xcstrings$/i.test(model.base.label) ? model.base.label.split("/").pop() : "Localizable.xcstrings";
    return [{ path: name, text: xcodeJson(cat) + "\n", lang: null }];
  }

  // ---------------------------------------------------------------
  // 書き出し: Localizable.strings ＋ Localizable.stringsdict（言語ごと）
  // ---------------------------------------------------------------
  function escDotStrings(s) {
    return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  }
  function escXml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  function emitDotStrings(model, opts, report) {
    var files = [];
    model.langs.forEach(function (lang) {
      var lines = [], dict = [];
      model.order.forEach(function (key) {
        var k = model.keys[key], v = k.values[lang];
        if (!v || (!k.translatable && lang !== model.source)) return;
        if (k.kind === "plural") {
          var forms = formsFor(v, "ios", opts, report, key, lang);
          var spec = "lld";
          Object.keys(forms).some(function (q) {
            var p = specParts(forms[q]).filter(function (x) { return x.conv !== "@"; })[0];
            if (p) { spec = p.len + p.conv; return true; }
            return false;
          });
          var d = "\t<key>" + escXml(key) + "</key>\n\t<dict>\n" +
            "\t\t<key>NSStringLocalizedFormatKey</key>\n\t\t<string>%#@value@</string>\n" +
            "\t\t<key>value</key>\n\t\t<dict>\n" +
            "\t\t\t<key>NSStringFormatSpecTypeKey</key>\n\t\t\t<string>NSStringPluralRuleType</string>\n" +
            "\t\t\t<key>NSStringFormatValueTypeKey</key>\n\t\t\t<string>" + escXml(spec) + "</string>\n";
          Object.keys(forms).forEach(function (q) {
            d += "\t\t\t<key>" + q + "</key>\n\t\t\t<string>" + escXml(forms[q]) + "</string>\n";
          });
          dict.push(d + "\t\t</dict>\n\t</dict>");
        } else {
          var c = k.comment && lang === model.source ? "/* " + k.comment.replace(/\*\//g, "* /") + " */\n" : "";
          lines.push(c + '"' + escDotStrings(key) + '" = "' + escDotStrings(textFor(v, "ios", opts, report, key, lang)) + '";');
        }
      });
      var dir = (lang || model.source) + ".lproj/";
      if (lines.length) files.push({ path: dir + "Localizable.strings", text: lines.join("\n\n") + "\n", lang: lang });
      if (dict.length) {
        files.push({
          path: dir + "Localizable.stringsdict", lang: lang,
          text: '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
            '<plist version="1.0">\n<dict>\n' + dict.join("\n") + "\n</dict>\n</plist>\n"
        });
      }
    });
    return files;
  }

  // ---------------------------------------------------------------
  // 書き出し: Android の strings.xml（言語ごと）
  // ---------------------------------------------------------------
  var JAVA_KEYWORDS = ("abstract assert boolean break byte case catch char class const continue default do double else enum extends " +
    "false final finally float for goto if implements import instanceof int interface long native new null package private " +
    "protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while").split(" ");

  function androidName(key, used) {
    var s = key;
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(s) || JAVA_KEYWORDS.indexOf(s) >= 0) {
      s = (s.normalize ? s.normalize("NFKD") : s).replace(/[\u0300-\u036f]/g, "");
      s = s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
      if (s.length > 60) s = s.slice(0, 60).replace(/_+$/, "");
      if (!s) s = "string";
      if (/^\d/.test(s)) s = "s_" + s;
      if (JAVA_KEYWORDS.indexOf(s) >= 0) s += "_";
    }
    var name = s, n = 2;
    while (used[name.toLowerCase()]) name = s + "_" + n++;
    used[name.toLowerCase()] = true;
    return name;
  }

  function escAndroid(s) {
    var t = s.replace(/\r/g, "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\t/g, "\\t")
      .replace(/"/g, '\\"').replace(/'/g, "\\'")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      // XML に書けない制御文字（と、aapt2 が空白として詰める \v \f）は \uXXXX にする
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F￾￿]/g, function (c) { return "\\u" + ("000" + c.charCodeAt(0).toString(16).toUpperCase()).slice(-4); });
    if (/^[@?#]/.test(t)) t = "\\" + t;
    if (/^ | $| {2}/.test(t)) t = '"' + t + '"';   // 前後の空白・続く空白は、"…" で囲まないと消える
    return t;
  }

  // aapt2 の書式の確かめ（VerifyJavaStringFormat と同じ）。% のあとが %・n 以外なら値と数え、
  // 値が2つ以上で位置（%1$）のないものがあればビルドのエラー（formatted="false" がないとき）
  function javaFormatOk(s) {
    var i = 0, n = s.length, count = 0, nonpos = false;
    while (i < n) {
      if (s.charAt(i) === "%" && i + 1 < n) {
        i++;
        var c = s.charAt(i);
        if (c === "%" || c === "n") { i++; continue; }
        count++;
        var d = /^\d+/.exec(s.substring(i, i + 12));
        if (d) { i += d[0].length; if (i < n && s.charAt(i) !== "$") nonpos = true; }
        else if (c === "<") { nonpos = true; i++; if (i < n && s.charAt(i) === "$") i++; }
        else nonpos = true;
        while (i < n && /[-#+ ,(0-9]/.test(s.charAt(i))) i++;
        if (i < n && /[DFKMWZkmwyz]/.test(s.charAt(i))) return true;   // Time.format の書式と見なされる
      }
      if (i < n) i++;
    }
    return !(count > 1 && nonpos);
  }

  function emitAndroid(model, opts, report) {
    var used = {}, names = {}, renamed = [];
    // Android の名前として使えるものを先に取っておく（使えない名前を直したものとぶつからないように）
    model.order.forEach(function (key) {
      if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(key) && JAVA_KEYWORDS.indexOf(key) < 0 && !used[key.toLowerCase()]) { used[key.toLowerCase()] = true; names[key] = key; }
    });
    model.order.forEach(function (key) {
      if (names[key]) return;
      names[key] = androidName(key, used);
      renamed.push(key);
    });
    renamed.forEach(function (key) {
      report.add("info", "Android の名前に使えない文字があるので「" + names[key] + "」にしました", key);
    });
    var files = [];
    model.langs.forEach(function (lang) {
      var out = [];
      model.order.forEach(function (key) {
        var k = model.keys[key], v = k.values[lang];
        if (!v || (!k.translatable && lang !== model.source)) return;
        if (k.comment && lang === model.source) out.push("    <!-- " + k.comment.replace(/--/g, "- -") + " -->");
        var attr = !k.translatable ? ' translatable="false"' : "";
        if (k.kind === "plural") {
          var forms = formsFor(v, "android", opts, report, key, lang);
          if (!forms.other) report.add("warn", "複数形に other がありません（Android では必ず要ります）", key, lang);
          out.push('    <plurals name="' + names[key] + '"' + attr + ">");
          Object.keys(forms).forEach(function (q) {
            if (!javaFormatOk(forms[q])) report.add("warn", "quantity=\"" + q + "\" に、位置（%1$s）のない書式や書式ではない % が2つ以上あります（Android の getQuantityString で書式の誤りになります）", key, lang);
            out.push('        <item quantity="' + q + '">' + escAndroid(forms[q]) + "</item>");
          });
          out.push("    </plurals>");
        } else {
          var text = textFor(v, "android", opts, report, key, lang);
          if (v.platform === "android" && !v.formatted) attr += ' formatted="false"';
          else if (k.translatable && !javaFormatOk(text)) {
            if (!specParts(text).length) {
              attr += ' formatted="false"';
              report.add("info", "書式ではない % があるので formatted=\"false\" を付けました（付けないと Android のビルド（aapt2）でエラーになります）", key, lang);
            } else {
              report.add("warn", "位置（%1$s）のない書式や、書式ではない % があり、Android のビルド（aapt2）でエラーになります。% は %% にしてください", key, lang);
            }
          }
          out.push('    <string name="' + names[key] + '"' + attr + ">" + escAndroid(text) + "</string>");
        }
      });
      if (!out.length) return;
      var folder = lang === model.source ? "values" : (model.folderHints[lang] || androidFolder(lang));
      files.push({
        path: folder + "/strings.xml", lang: lang,
        text: '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' + out.join("\n") + "\n</resources>\n"
      });
    });
    return files;
  }

  // 訳がないもの・元の言語の値がないもの
  function checkMissing(model, target, report) {
    var missing = {}, noSource = [];
    model.order.forEach(function (key) {
      var k = model.keys[key];
      if (!k.values[model.source]) noSource.push(key);
      if (!k.translatable) return;
      model.langs.forEach(function (lang) {
        if (lang === model.source || k.values[lang]) return;
        (missing[lang] = missing[lang] || []).push(key);
      });
    });
    if (noSource.length) {
      report.add("warn", "元の言語（" + model.source + "）の値がないキーが " + noSource.length + " 個あります: " + listKeys(noSource) +
        (target === "android" ? "。Android では values/ にない文字列は、その言語以外でアプリが落ちる原因になります" : ""));
    }
    Object.keys(missing).forEach(function (lang) {
      if (missing[lang].length === model.order.length) return;
      report.add("warn", lang + " の訳がないキーが " + missing[lang].length + " 個あります（" +
        (target === "android" ? "values/ の文字列" : "元の言語の文字列") + "が出ます）: " + listKeys(missing[lang]));
    });
  }
  function listKeys(list) { return list.slice(0, 8).join("、") + (list.length > 8 ? " ほか " + (list.length - 8) + " 個" : ""); }

  // ---------------------------------------------------------------
  // ZIP（圧縮なし）
  // ---------------------------------------------------------------
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function makeZip(files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0, now = new Date();
    var time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.path), data = enc.encode(f.text), crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(h.buffer, name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(c.buffer, name);
      offset += 30 + name.length + data.length;
    });
    var size = 0;
    central.forEach(function (p) { size += p.byteLength; });
    var e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, size, true); e.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [e.buffer]), { type: "application/zip" });
  }

  // ファイルの文字コード（UTF-8・UTF-16。古い .strings は UTF-16 のことがある）
  function decodeBytes(buf) {
    var b = new Uint8Array(buf);
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder("utf-16le").decode(b.subarray(2));
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder("utf-16be").decode(b.subarray(2));
    if (b.length >= 4 && b[0] !== 0 && b[1] === 0 && b[2] !== 0 && b[3] === 0) return new TextDecoder("utf-16le").decode(b);
    if (b.length >= 4 && b[0] === 0 && b[1] !== 0 && b[2] === 0 && b[3] !== 0) return new TextDecoder("utf-16be").decode(b);
    return new TextDecoder("utf-8").decode(b).replace(/^\uFEFF/, "");
  }

  // ---------------------------------------------------------------
  // サンプル
  // ---------------------------------------------------------------
  var SAMPLE_ANDROID = [
    { lang: "values", text: [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<resources xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2">',
      '    <string name="app_name" translatable="false">Irodori Notes</string>',
      '    <string name="welcome">Welcome, %1$s!</string>',
      '    <string name="memo_count_message">You have %1$d notes in \\"%2$s\\".</string>',
      '    <string name="empty_message">No notes yet.\\nTap + to create one.</string>',
      '    <string name="dont_save">Don\\\'t save</string>',
      '    <string name="terms">Terms &amp; Privacy</string>',
      '    <string name="greeting">Hello, <xliff:g id="name" example="Alice">%1$s</xliff:g></string>',
      '    <string name="bold_title"><![CDATA[<b>New</b> note]]></string>',
      '    <plurals name="note_count">',
      '        <item quantity="one">%d note</item>',
      '        <item quantity="other">%d notes</item>',
      '    </plurals>',
      '    <string-array name="sort_orders">',
      '        <item>Newest</item>',
      '        <item>Oldest</item>',
      '    </string-array>',
      '</resources>'].join("\n") },
    { lang: "values-ja", text: [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<resources>',
      '    <string name="welcome">ようこそ、%1$s さん</string>',
      '    <string name="memo_count_message">「%2$s」にメモが %1$d 件あります。</string>',
      '    <string name="empty_message">メモはまだありません。\\n＋ を押して作りましょう。</string>',
      '    <string name="dont_save">保存しない</string>',
      '    <string name="terms">利用規約とプライバシー</string>',
      '    <string name="greeting">こんにちは、%1$s さん</string>',
      '    <plurals name="note_count">',
      '        <item quantity="other">%d 件のメモ</item>',
      '    </plurals>',
      '</resources>'].join("\n") },
    { lang: "values-b+zh+Hant", text: [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<resources>',
      '    <string name="welcome">歡迎，%1$s！</string>',
      '    <string name="empty_message">還沒有筆記。\\n點一下 + 來建立。</string>',
      '    <plurals name="note_count">',
      '        <item quantity="other">%d 則筆記</item>',
      '    </plurals>',
      '</resources>'].join("\n") }
  ];

  var SAMPLE_IOS = xcodeJson({
    sourceLanguage: "en",
    strings: {
      "Hello, %@!": { localizations: {
        ja: unit("こんにちは、%@ さん"), "zh-Hant": unit("你好，%@！") } },
      "settings_title": { extractionState: "manual", comment: "Title of the settings screen", localizations: {
        en: unit("Settings"), ja: unit("設定"), "zh-Hant": unit("設定") } },
      "saved_message": { extractionState: "manual", localizations: {
        en: unit("Saved \"%1$@\" (%2$lld KB)"), ja: unit("「%1$@」を保存しました（%2$lld KB）") } },
      "copyright": { extractionState: "manual", shouldTranslate: false, localizations: { en: unit("© 2026 friegen") } },
      "note_count": { extractionState: "manual", localizations: {
        en: { variations: { plural: { one: unit("%lld note"), other: unit("%lld notes") } } },
        ja: { variations: { plural: { other: unit("%lld 件のメモ") } } } } },
      "tap_to_edit": { extractionState: "manual", localizations: {
        en: { variations: { device: { iphone: unit("Tap to edit"), mac: unit("Click to edit"), other: unit("Tap to edit") } } },
        ja: unit("タップして編集") } }
    },
    version: "1.0"
  });

  // ---------------------------------------------------------------
  // 画面
  // ---------------------------------------------------------------
  function init(root) {
    function $(role) { return root.querySelector('[data-role="' + role + '"]'); }
    var tabsEl = $("tabs"), textEl = $("entry-text"), langEl = $("entry-lang"), langRow = $("entry-lang-row");
    var mapEl = $("entry-map"), entryMsg = $("entry-msg"), loadMsg = $("load-msg");
    var outSel = $("output-format"), srcEl = $("source-lang"), convEl = $("convert-format");
    var outName = $("out-name"), outFileSel = $("out-file"), outEl = $("output");
    var zipBtn = root.querySelector('[data-action="zip"]');
    var reportEl = $("report"), summaryEl = $("summary");
    var fileInput = $("file-input"), folderInput = $("folder-input");

    var entries = [], current = null, seq = 0, lastResult = null, currentFile = 0;

    function newEntry(props) {
      var e = { id: ++seq, label: props.label || null, path: props.path || null, text: props.text || "", lang: props.lang == null ? "" : props.lang, type: "empty", error: null };
      e.type = detectType(e.text, e.path);
      return e;
    }
    function entryLabel(e) {
      if (e.path) return e.path;
      return "貼り付け（" + tabTitle(e) + "）";
    }
    function tabTitle(e) {
      if (e.type === "xcstrings") return e.path ? e.path.split("/").pop() : "xcstrings";
      var l = String(e.lang || "").trim();
      if (l) return l;
      return e.type === "strings" || e.type === "stringsdict" ? "Base" : "values";
    }

    function renderTabs() {
      var html = "";
      entries.forEach(function (e) {
        var sel = e === current;
        html += '<button type="button" role="tab" class="sx-tab' + (e.error ? " sx-tab-error" : "") + '" id="sx-tab-' + e.id + '" data-id="' + e.id + '"' +
          ' aria-selected="' + sel + '" aria-controls="sx-editor" tabindex="' + (sel ? "0" : "-1") + '">' +
          '<span class="sx-tab-lang">' + escapeHtml(tabTitle(e)) + "</span>" +
          '<span class="sx-tab-type">' + escapeHtml(e.type === "android" && e.path ? e.path.split("/").pop() : (TYPE_LABEL[e.type] || "")) + "</span></button>";
      });
      tabsEl.innerHTML = html;
      $("editor").setAttribute("aria-labelledby", current ? "sx-tab-" + current.id : "");
      $("entry-count").textContent = entries.length > 1 ? entries.length + " 個" : "";
    }

    function renderEditor() {
      if (!current) return;
      if (textEl.value !== current.text) textEl.value = current.text;
      if (document.activeElement !== langEl) langEl.value = current.lang;
      renderEntryInfo();
    }

    function renderEntryInfo() {
      var e = current;
      var isCat = e.type === "xcstrings";
      langRow.hidden = isCat;
      textEl.classList.toggle("dt-error", !!e.error);
      textEl.setAttribute("aria-invalid", e.error ? "true" : "false");
      if (isCat) {
        mapEl.textContent = "";
      } else {
        var lf = parseLangField(e.lang);
        langEl.setAttribute("aria-invalid", lf.error ? "true" : "false");
        if (lf.error) mapEl.textContent = "";
        else {
          var code = lf.code || (srcEl.value.trim() || "en");
          var parts = ["→ " + code + (lf.code ? "" : "（元の言語）")];
          parts.push("Android: " + (lf.code ? (lf.folder || androidFolder(code)) : "values"));
          parts.push("iOS: " + code + ".lproj");
          mapEl.textContent = parts.join("　");
        }
      }
      entryMsg.textContent = e.error || "";
      entryMsg.hidden = !e.error;
    }

    function select(e, focusTab) {
      current = e;
      renderTabs();
      renderEditor();
      if (focusTab) { var t = document.getElementById("sx-tab-" + e.id); if (t) t.focus(); }
    }

    function sortEntries() {
      function rank(e) {
        if (e.type === "xcstrings") return "0";
        var lf = parseLangField(e.lang);
        return (lf.code ? "2" + lf.code : "1") + (e.path || "");
      }
      entries.sort(function (a, b) { var x = rank(a), y = rank(b); return x < y ? -1 : x > y ? 1 : a.id - b.id; });
    }

    function update() {
      entries.forEach(function (e) { e.type = detectType(e.text, e.path); e.label = entryLabel(e); });
      var hasCat = entries.some(function (e) { return e.type === "xcstrings"; });
      var result = convert(entries, {
        sourceLanguage: srcEl.value.trim() || "en",
        output: outSel.value,
        convertFormat: convEl.checked
      });
      lastResult = result;
      // xcstrings を読んだときは、元の言語はそのファイルのもの
      if (hasCat && result.hasBase) { srcEl.value = result.source; srcEl.disabled = true; srcEl.title = "読み込んだ xcstrings の sourceLanguage を使います"; }
      else { srcEl.disabled = false; srcEl.title = ""; }
      renderTabs();
      renderEntryInfo();
      renderOutput();
      renderReport(result);
    }

    var timer = null;
    function schedule() { clearTimeout(timer); timer = setTimeout(update, 250); }

    function renderOutput() {
      var r = lastResult, files = r.files;
      if (currentFile >= files.length) currentFile = 0;
      outFileSel.hidden = files.length < 2;
      outName.hidden = files.length >= 2;
      zipBtn.hidden = files.length < 2;
      if (!files.length) {
        outName.textContent = "出力";
        var empty = entries.every(function (e) { return e.type === "empty"; });
        shown = null;
        outEl.innerHTML = '<span class="dt-msg">' + escapeHtml(empty
          ? "左に strings.xml・xcstrings・.strings を入れると、ここに変換した結果が出ます"
          : "変換できるものがありません（下の「変換の結果」を見てください）") + "</span>";
        return;
      }
      if (files.length >= 2) {
        outFileSel.innerHTML = files.map(function (f, i) {
          return '<option value="' + i + '"' + (i === currentFile ? " selected" : "") + ">" + escapeHtml(f.path) + "</option>";
        }).join("");
      } else outName.textContent = files[0].path;
      showFile(files[currentFile]);
    }

    // 長い結果は先頭だけを出す（数 MB を全部描くと固まるため）。コピー・保存は全体
    var PREVIEW_LIMIT = 300000, shown = null;
    function showFile(f) {
      if (shown === f.text) return;
      shown = f.text;
      if (f.text.length <= PREVIEW_LIMIT) { outEl.textContent = f.text; return; }
      outEl.textContent = f.text.slice(0, PREVIEW_LIMIT) + "\n…";
      var note = document.createElement("span");
      note.className = "dt-msg";
      note.textContent = "長いので、先頭の " + PREVIEW_LIMIT.toLocaleString() + " 文字だけを表示しています（全体は " + f.text.length.toLocaleString() + " 文字。コピー・保存は全体です）";
      outEl.insertBefore(note, outEl.firstChild);
    }

    var LEVELS = [
      { level: "error", title: "変換できなかったもの" },
      { level: "warn", title: "確かめてほしいもの" },
      { level: "info", title: "書き換えたもの" }
    ];

    function renderReport(r) {
      var target = { xcstrings: "Localizable.xcstrings", strings: "Localizable.strings ＋ .stringsdict", android: "Android の strings.xml" }[r.target];
      if (!r.keyCount && !r.hasBase) { summaryEl.textContent = ""; reportEl.innerHTML = r.report.items.length ? "" : '<p class="sx-none">まだ何も変換していません。</p>'; }
      else summaryEl.textContent = "キー " + r.keyCount + " 個（複数形 " + r.pluralCount + "）・言語 " + r.langs.length + " 個 → " + target + "（" + r.files.length + " ファイル）";
      var html = "";
      if (r.langNotes.length) {
        var seen = {};
        html += '<p class="sx-langs"><span class="sx-langs-title">言語の対応</span>';
        r.langNotes.forEach(function (n) {
          var code = n.code || r.source, k = n.from + ">" + code;
          if (seen[k]) return;
          seen[k] = true;
          html += '<span class="sx-chip">' + escapeHtml(n.from) + " → " + escapeHtml(code) + "</span>";
        });
        html += "</p>";
      }
      // 同じキー・同じ文言のものは、言語（入力）をまとめて1行にする
      var items = [], byMsg = {};
      r.report.items.forEach(function (it) {
        var k = it.level + "\n" + (it.key || "") + "\n" + it.msg;
        if (it.key && byMsg[k]) { if (it.where) byMsg[k].where = (byMsg[k].where ? byMsg[k].where + "・" : "") + it.where; return; }
        var c = { level: it.level, msg: it.msg, key: it.key, where: it.where };
        byMsg[k] = c;
        items.push(c);
      });
      Object.keys(r.report.counts).forEach(function (label) {
        items.push({ level: "info", msg: "書式 " + label + "（" + r.report.counts[label] + " か所）" });
      });
      LEVELS.forEach(function (g) {
        var list = items.filter(function (it) { return it.level === g.level; });
        if (!list.length) return;
        html += '<details class="sx-group sx-' + g.level + '" open><summary>' + g.title + "（" + list.length + "）</summary><ul>";
        list.slice(0, 200).forEach(function (it) {
          html += "<li>" + (it.key ? "<code>" + escapeHtml(it.key) + "</code> " : "") +
            (it.where ? '<span class="sx-where">' + escapeHtml(it.where) + "</span> " : "") + escapeHtml(it.msg) + "</li>";
        });
        if (list.length > 200) html += "<li>ほか " + (list.length - 200) + " 件</li>";
        html += "</ul></details>";
      });
      if (!html && r.keyCount) html = '<p class="sx-none sx-ok">✓ すべて変換できました</p>';
      reportEl.innerHTML = html;
    }

    // ---- ファイルを読む ----
    var SKIP_DIRS = /(^|\/)(build|intermediates|generated|\.git|\.gradle|\.idea|node_modules|Pods|DerivedData)(\/|$)/i;

    function readFiles(list, fromFolder) {
      var picked = [], skipped = 0, notes = [];
      list.forEach(function (item) {
        var path = (item.path || item.file.name).replace(/\\/g, "/").replace(/^\/+/, "");
        var name = path.split("/").pop();
        var type = detectType("", name);
        if (type === "empty" || SKIP_DIRS.test(path)) { skipped++; return; }
        var dir = path.split("/").slice(-2, -1)[0] || "";
        var lang = "";
        if (type === "android") {
          if (/^values/.test(dir)) {
            var lf = parseLangField(dir);
            if (lf.error) { skipped++; return; }   // values-night など
            lang = dir;
          } else if (fromFolder) { skipped++; return; }
          else {
            var base = name.replace(/\.xml$/i, "").replace(/^strings[-_.]?/i, "");
            if (base && !parseLangField(base).error) lang = base;
          }
        } else if (type !== "xcstrings") {
          var m = /^(.+)\.lproj$/i.exec(dir);
          if (fromFolder && !/^Localizable\./.test(name)) { skipped++; notes.push(path); return; }
          lang = m ? (m[1] === "Base" ? "" : m[1]) : "";
        }
        if (item.file.size > 20 * 1024 * 1024) { skipped++; return; }
        picked.push({ file: item.file, path: path, lang: lang, type: type, short: fromFolder ? shortPath(path) : name });
      });
      if (!picked.length) {
        loadMsg.textContent = "読み込めるファイルがありませんでした（strings.xml・.xcstrings・.strings・.stringsdict を選んでください）";
        return;
      }
      Promise.all(picked.map(function (p) {
        return p.file.arrayBuffer().then(function (buf) { p.text = decodeBytes(buf); return p; });
      })).then(function (done) {
        var added = 0;
        // 中身のない貼り付けの欄は、ファイルで置き換える
        entries = entries.filter(function (e) { return e.text.trim() || e.path; });
        done.forEach(function (p) {
          if (p.type === "android" && !/<(string|plurals|string-array)[\s>]/.test(p.text)) { skipped++; return; }
          entries.push(newEntry({ path: p.short, text: p.text, lang: p.lang }));
          added++;
        });
        if (!entries.length) entries.push(newEntry({}));
        sortEntries();
        select(entries.filter(function (e) { return e.path; })[0] || entries[0]);
        update();
        loadMsg.textContent = added + " 個のファイルを読み込みました" + (skipped ? "（ほかの " + skipped + " 個は読み飛ばしました" + (notes.length ? "。InfoPlist.strings など Localizable 以外の表は、ファイルを選んで足してください" : "") + "）" : "");
      });
    }

    function shortPath(path) {
      var segs = path.split("/");
      return segs.slice(-2).join("/");
    }

    fileInput.addEventListener("change", function () {
      readFiles(Array.prototype.map.call(fileInput.files, function (f) { return { file: f, path: f.name }; }), false);
      fileInput.value = "";
    });
    folderInput.addEventListener("change", function () {
      readFiles(Array.prototype.map.call(folderInput.files, function (f) { return { file: f, path: f.webkitRelativePath || f.name }; }), true);
      folderInput.value = "";
    });

    // ドラッグ＆ドロップ（フォルダもたどる）
    function walkEntry(entry, out) {
      return new Promise(function (resolve) {
        if (entry.isFile) {
          entry.file(function (f) { out.push({ file: f, path: entry.fullPath }); resolve(); }, function () { resolve(); });
        } else if (entry.isDirectory) {
          if (SKIP_DIRS.test(entry.fullPath)) { resolve(); return; }
          var reader = entry.createReader(), all = [];
          (function more() {
            reader.readEntries(function (list) {
              if (!list.length) { Promise.all(all.map(function (x) { return walkEntry(x, out); })).then(resolve); return; }
              all = all.concat(Array.prototype.slice.call(list));
              more();
            }, function () { resolve(); });
          })();
        } else resolve();
      });
    }
    var dropDepth = 0;
    root.addEventListener("dragenter", function (e) { if (hasFiles(e)) { e.preventDefault(); dropDepth++; root.classList.add("sx-dragging"); } });
    root.addEventListener("dragover", function (e) { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
    root.addEventListener("dragleave", function () { if (--dropDepth <= 0) { dropDepth = 0; root.classList.remove("sx-dragging"); } });
    root.addEventListener("drop", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dropDepth = 0;
      root.classList.remove("sx-dragging");
      var items = e.dataTransfer.items, out = [], jobs = [], folder = false;
      if (items && items.length && items[0].webkitGetAsEntry) {
        Array.prototype.forEach.call(items, function (it) {
          var en = it.webkitGetAsEntry && it.webkitGetAsEntry();
          if (en) { if (en.isDirectory) folder = true; jobs.push(walkEntry(en, out)); }
        });
        Promise.all(jobs).then(function () { readFiles(out, folder); });
      } else {
        readFiles(Array.prototype.map.call(e.dataTransfer.files, function (f) { return { file: f, path: f.name }; }), false);
      }
    });
    function hasFiles(e) {
      var t = e.dataTransfer && e.dataTransfer.types;
      return t && Array.prototype.indexOf.call(t, "Files") >= 0;
    }

    // ---- 入力の欄 ----
    textEl.addEventListener("input", function () {
      current.text = textEl.value;
      var t = detectType(current.text, current.path);
      if (t !== current.type) { current.type = t; renderTabs(); renderEntryInfo(); }
      schedule();
    });
    langEl.addEventListener("input", function () { current.lang = langEl.value; renderTabs(); renderEntryInfo(); schedule(); });
    langEl.addEventListener("change", function () { sortEntries(); renderTabs(); });
    srcEl.addEventListener("input", function () { renderEntryInfo(); schedule(); });
    outSel.addEventListener("change", function () { currentFile = 0; update(); });
    convEl.addEventListener("change", update);
    outFileSel.addEventListener("change", function () { currentFile = parseInt(outFileSel.value, 10) || 0; showFile(lastResult.files[currentFile]); });

    tabsEl.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest(".sx-tab");
      if (!b) return;
      var id = parseInt(b.getAttribute("data-id"), 10);
      entries.forEach(function (en) { if (en.id === id) select(en); });
    });
    tabsEl.addEventListener("keydown", function (e) {
      var i = entries.indexOf(current), n = entries.length;
      var to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      select(entries[to], true);
    });

    outEl.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        var sel = global.getSelection(), range = document.createRange();
        range.selectNodeContents(outEl);
        sel.removeAllRanges(); sel.addRange(range);
      }
    });

    function download(name, blob) {
      var url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }
    function flash(btn, text) {
      var orig = btn.getAttribute("data-label") || btn.textContent;
      btn.setAttribute("data-label", orig);
      btn.textContent = text;
      setTimeout(function () { btn.textContent = orig; }, 1200);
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
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch (e) { /* 何もしない */ }
      document.body.removeChild(ta);
    }

    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action"), files = lastResult ? lastResult.files : [];
      if (action === "pick-files") fileInput.click();
      else if (action === "pick-folder") folderInput.click();
      else if (action === "add") {
        var hasDefault = entries.some(function (en) { return en.type !== "xcstrings" && !String(en.lang).trim(); });
        var en = newEntry({ lang: "" });
        entries.push(en);
        select(en);
        update();
        if (hasDefault) { langEl.focus(); loadMsg.textContent = "言語（例: values-ja・ja）を入れてから、下の欄に貼り付けてください"; }
        else textEl.focus();
      } else if (action === "remove") {
        var i = entries.indexOf(current);
        entries.splice(i, 1);
        if (!entries.length) entries.push(newEntry({}));
        select(entries[Math.min(i, entries.length - 1)]);
        update();
        var t = document.getElementById("sx-tab-" + current.id); if (t) t.focus();
      } else if (action === "sample-android" || action === "sample-ios") {
        entries = action === "sample-android"
          ? SAMPLE_ANDROID.map(function (s) { return newEntry({ text: s.text, lang: s.lang }); })
          : [newEntry({ text: SAMPLE_IOS, path: "Localizable.xcstrings" })];
        outSel.value = "auto"; currentFile = 0;
        select(entries[0]);
        update();
        loadMsg.textContent = "";
      } else if (action === "clear") {
        entries = [newEntry({})];
        srcEl.value = "en"; currentFile = 0;
        select(entries[0]);
        update();
        loadMsg.textContent = "";
        textEl.focus();
      } else if (action === "copy") {
        if (!files.length) return;
        copyText(files[currentFile].text).then(function () { flash(btn, "✓ コピーしました"); });
      } else if (action === "download") {
        if (!files.length) return;
        var f = files[currentFile];
        download(f.path.split("/").pop(), new Blob([f.text], { type: /\.xcstrings$/.test(f.path) ? "application/json" : "text/plain" }));
      } else if (action === "zip") {
        if (files.length < 2) return;
        var prefix = lastResult.target === "android" ? "res/" : "";
        download(lastResult.target === "android" ? "android-strings.zip" : "ios-strings.zip",
          makeZip(files.map(function (f) { return { path: prefix + f.path, text: f.text }; })));
      }
    });

    entries.push(newEntry({}));
    select(entries[0]);
    update();
  }

  global.FriegenStrings = {
    convert: convert, parseLangField: parseLangField, androidFolder: androidFolder,
    toIosSpecs: toIosSpecs, toAndroidSpecs: toAndroidSpecs, makeZip: makeZip, decodeBytes: decodeBytes,
    detectType: detectType, Report: Report
  };

  if (typeof document !== "undefined") {
    var start = function () { var r = document.getElementById("sx-root"); if (r) init(r); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  }
})(window);
