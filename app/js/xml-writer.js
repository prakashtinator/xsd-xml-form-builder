// XML writer: collects elements from the binding tree and produces indented XML.
// Namespaces get the prefixes used in the schema files (e.g. inv, pty, cmn);
// all used namespaces are declared on the root element.
(function (App) {
  'use strict';

  const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

  function escText(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
      .replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
  }

  function Writer(prefixes) {
    const lines = [];       // { depth, open, close, text, selfClose }
    const stack = [];
    const used = {};        // namespace -> prefix
    const taken = { xml: true, xsi: true };
    Object.keys(prefixes).forEach(function (ns) { taken[prefixes[ns]] = true; });
    let counter = 0;

    function prefixFor(ns) {
      if (ns === App.XML_NS) return 'xml';
      if (ns === XSI_NS) { used[ns] = 'xsi'; return 'xsi'; }
      if (!used[ns]) {
        let p = prefixes[ns];
        if (!p) { do { p = 'ns' + (++counter); } while (taken[p]); taken[p] = true; prefixes[ns] = p; }
        used[ns] = p;
      }
      return used[ns];
    }
    function qn(ns, local) { return ns ? prefixFor(ns) + ':' + local : local; }

    function attrString(attrs, extra) {
      let s = '';
      attrs.forEach(function (a) { s += ' ' + qn(a.ns, a.name) + '="' + escAttr(a.value) + '"'; });
      if (extra && extra.xsiType) s += ' ' + qn(XSI_NS, 'type') + '="' + escAttr(qn(extra.xsiType.ns, extra.xsiType.name)) + '"';
      if (extra && extra.nil) s += ' ' + qn(XSI_NS, 'nil') + '="true"';
      return s;
    }

    return {
      // Start a complex element.
      start: function (decl, attrs, extra) {
        const name = qn(decl.ns, decl.name);
        lines.push({ depth: stack.length, name: name, attrs: attrString(attrs, extra), kind: 'open' });
        stack.push(lines.length - 1);
      },
      end: function () {
        const i = stack.pop();
        if (i === lines.length - 1) lines[i].kind = 'empty'; // nothing inside -> <x/>
        else lines.push({ depth: stack.length, name: lines[i].name, kind: 'close' });
      },
      // A simple element with text content.
      leaf: function (decl, attrs, text, extra) {
        lines.push({ depth: stack.length, name: qn(decl.ns, decl.name), attrs: attrString(attrs, extra), kind: text === '' ? 'empty' : 'leaf', text: text });
      },
      // Raw XML (xs:any), already checked for well-formedness.
      raw: function (text) {
        text.split(/\r?\n/).forEach(function (l, i, all) {
          // Keep relative indentation of the snippet.
          lines.push({ depth: stack.length, kind: 'raw', text: l.replace(/\s+$/, ''), first: i === 0, count: all.length });
        });
      },
      toString: function () {
        const nsDecls = Object.keys(used).map(function (ns) { return ' xmlns:' + used[ns] + '="' + escAttr(ns) + '"'; }).join('');
        const out = ['<?xml version="1.0" encoding="UTF-8"?>'];
        lines.forEach(function (l, i) {
          const pad = new Array(l.depth + 1).join('  ');
          const attrs = (i === 0 ? nsDecls : '') + (l.attrs || '');
          if (l.kind === 'open') out.push(pad + '<' + l.name + attrs + '>');
          else if (l.kind === 'close') out.push(pad + '</' + l.name + '>');
          else if (l.kind === 'empty') out.push(pad + '<' + l.name + attrs + '/>');
          else if (l.kind === 'leaf') out.push(pad + '<' + l.name + attrs + '>' + escText(l.text) + '</' + l.name + '>');
          else if (l.kind === 'raw') out.push(pad + l.text);
        });
        return out.join('\n') + '\n';
      }
    };
  }

  App.toXml = function (rootBinding, model) {
    const w = Writer(Object.assign({}, model.prefixes));
    rootBinding.write(w);
    return w.toString();
  };

  // Offer the XML as a download (Blob + temporary link). Only .xml files.
  App.downloadXml = function (xml, fileName) {
    let name = (fileName || 'output.xml').trim().replace(/[\\/:*?"<>|]/g, '_');
    if (!/\.xml$/i.test(name)) name += '.xml';
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = App.el('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  };
})(window.App);
