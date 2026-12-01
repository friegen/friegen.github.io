/* JSON フォーマッター・差分比較（/dev-tools/json-diff/）。共通の部品は diff-tool.js */
(function () {
  "use strict";

  function sortKeysDeep(v) {
    if (Array.isArray(v)) return v.map(sortKeysDeep);
    if (v && typeof v === "object") {
      var out = {};
      Object.keys(v).sort().forEach(function (k) { out[k] = sortKeysDeep(v[k]); });
      return out;
    }
    return v;
  }

  // エラーの位置を「行・列」でも出す（ブラウザによっては位置しか教えてくれないため）
  function describeError(e, text) {
    var msg = String(e && e.message || e);
    var m = /position (\d+)/.exec(msg);
    if (m && !/line \d+/i.test(msg)) {
      var before = text.slice(0, Number(m[1])).split("\n");
      msg += "（" + before.length + " 行目・" + (before[before.length - 1].length + 1) + " 文字目あたり）";
    }
    return msg;
  }

  function parse(text) {
    if (!text || !text.trim()) return { state: "empty" };
    var value;
    try { value = JSON.parse(text); }
    catch (e) { return { state: "error", message: describeError(e, text) }; }
    return {
      state: "ok",
      render: function (indent, sort) {
        var v = sort ? sortKeysDeep(value) : value;
        return indent < 0 ? JSON.stringify(v) : JSON.stringify(v, null, indent);
      }
    };
  }

  FriegenDiffTool.create({
    root: document.getElementById("dt-root"),
    noun: "JSON",
    sortWord: "キー",
    parse: parse,
    sample: [
      JSON.stringify({ name: "Alice", age: 30, hobbies: ["reading", "hiking"], address: { city: "Tokyo", zip: "100-0001" } }),
      JSON.stringify({ name: "Alice", age: 31, hobbies: ["reading", "cycling", "cooking"], address: { zip: "100-0001", city: "Osaka" }, email: "alice@example.com" })
    ]
  });
})();
