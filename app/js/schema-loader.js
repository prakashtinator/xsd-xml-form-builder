// Schema loader: works on a set of files the user picked ({ path: text }).
// Follows xs:include / xs:import / xs:redefine starting from an entry file.
// schemaLocation is resolved relative to the importing file, also into sibling/parent
// folders (../), as long as the user selected a folder that contains them. Nothing is ever fetched.
(function (App) {
  'use strict';

  const XS = App.XS_NS;
  App.XML_NS = 'http://www.w3.org/XML/1998/namespace';

  // --- Path helpers (always forward slashes) ---
  const P = App.path = {
    norm: function (p) {
      const out = [];
      p.replace(/\\/g, '/').split('/').forEach(function (seg) {
        if (seg === '' || seg === '.') return;
        if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else out.push('..'); }
        else out.push(seg);
      });
      return out.join('/');
    },
    dirname: function (p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); },
    basename: function (p) { return p.replace(/\\/g, '/').split('/').pop(); },
    join: function (dir, rel) { return P.norm(dir ? dir + '/' + rel : rel); }
  };

  function isUrl(loc) { return /^[a-z][a-z0-9+.-]*:/i.test(loc) && !/^[a-z]:[\\/]/i.test(loc); }

  // Clean a schemaLocation: decode %20 etc., strip file:// and drive letters.
  function cleanLocation(loc) {
    let l = loc.trim();
    try { l = decodeURIComponent(l); } catch (e) { /* keep as is */ }
    l = l.replace(/^file:\/*/i, '').replace(/^[a-z]:[\\/]/i, '');
    return l.replace(/\\/g, '/');
  }

  // The selected folder's name, if every path starts with the same folder; otherwise null.
  function topFolder(paths) {
    const first = paths.length ? paths[0].split('/')[0] : null;
    if (!first || paths.some(function (p) { return p.indexOf('/') < 0 || p.split('/')[0] !== first; })) return null;
    return first;
  }

  // Number of directory steps between two folders (used to prefer the nearest match).
  function distance(a, b) {
    const x = a ? a.split('/') : [], y = b ? b.split('/') : [];
    let i = 0;
    while (i < x.length && i < y.length && x[i].toLowerCase() === y[i].toLowerCase()) i++;
    return (x.length - i) + (y.length - i);
  }

  // Parse one file into { path, doc, schema, ownTns } or { path, error }. Cached per file set.
  function parseFile(files, cache, path) {
    if (cache[path]) return cache[path];
    const doc = new DOMParser().parseFromString(files[path], 'application/xml');
    let entry;
    if (doc.getElementsByTagName('parsererror')[0]) {
      entry = { path: path, error: 'Not well-formed XML' };
    } else if (doc.documentElement.namespaceURI !== XS || doc.documentElement.localName !== 'schema') {
      entry = { path: path, error: 'Not an XSD (root is not xs:schema)' };
    } else {
      const schema = doc.documentElement;
      entry = { path: path, doc: doc, schema: schema, ownTns: schema.getAttribute('targetNamespace') || null };
    }
    cache[path] = entry;
    return entry;
  }

  // The xs:include/import/redefine/override children of a schema.
  function references(schema) {
    const out = [];
    for (let c = schema.firstElementChild; c; c = c.nextElementSibling) {
      if (c.namespaceURI !== XS) continue;
      if (['include', 'import', 'redefine', 'override'].indexOf(c.localName) >= 0) {
        out.push({ kind: c.localName, location: c.getAttribute('schemaLocation'), namespace: c.getAttribute('namespace') });
      }
    }
    return out;
  }

  // Find the file a reference points to. Returns { path, how } or { path: null, escaped }.
  // Order: 1) exact relative path  2) same path ignoring case
  //        3) best match on the trailing folders + file name (e.g. "shared/types.xsd"),
  //           used when the path is not in the set or climbs above the selected folder
  //        4) target namespace (imports only)
  function resolve(files, cache, ref, importerPath, wantedNs) {
    const paths = Object.keys(files);
    const dir = P.dirname(importerPath);
    let escaped = false;
    if (ref.location) {
      const loc = cleanLocation(ref.location);
      if (!isUrl(loc)) {
        const p = P.join(dir, loc);
        if (files[p] !== undefined) return { path: p, how: 'path' };
        const lower = p.toLowerCase();
        const ci = paths.filter(function (q) { return q.toLowerCase() === lower; });
        if (ci.length) return { path: ci[0], how: 'path' };
        // Above the selected folder? (folder picks start every path with the folder's own name)
        const top = topFolder(paths);
        escaped = p.indexOf('../') === 0 || p === '..' || (top !== null && p.split('/')[0] !== top);
      }
      // Trailing segments of the location, without ../ and ./ (e.g. ["shared","types.xsd"]).
      const tail = P.norm(loc.replace(/^[a-z][a-z0-9+.-]*:\/*/i, '')).split('/')
        .filter(function (seg) { return seg !== '..'; })
        .map(function (seg) { return seg.toLowerCase(); });
      const name = tail[tail.length - 1];
      let candidates = paths.filter(function (q) {
        return q !== importerPath && P.basename(q).toLowerCase() === name;
      });
      if (candidates.length > 1 && wantedNs !== undefined) {
        // Several files with that name: keep those with the expected namespace.
        const sameNs = candidates.filter(function (q) { const e = parseFile(files, cache, q); return !e.error && e.ownTns === wantedNs; });
        if (sameNs.length) candidates = sameNs;
      }
      // Keep the files sharing the most trailing folders with the location.
      let best = [], bestScore = -1;
      candidates.forEach(function (q) {
        const segs = q.toLowerCase().split('/');
        let score = 0;
        while (score < tail.length && score < segs.length &&
               segs[segs.length - 1 - score] === tail[tail.length - 1 - score]) score++;
        if (score > bestScore) { best = [q]; bestScore = score; }
        else if (score === bestScore) best.push(q);
      });
      if (best.length) {
        // Prefer the file nearest to the importing file.
        best.sort(function (x, y) { return distance(dir, P.dirname(x)) - distance(dir, P.dirname(y)) || (x < y ? -1 : 1); });
        return { path: best[0], how: 'name', alternatives: best.length - 1 };
      }
    }
    if (wantedNs !== undefined) {
      const byNs = paths.filter(function (p) {
        const e = parseFile(files, cache, p);
        return !e.error && p !== importerPath && e.ownTns === wantedNs;
      });
      if (byNs.length) return { path: byNs[0], how: 'namespace' };
    }
    return { path: null, escaped: escaped };
  }

  // Load the schema set reachable from entryPath.
  // Returns { docs: [{path, doc, schema, ownTns, tns, entryGroup}], missing: [string], errors: [string], notes: [string] }
  App.loadSchemaSet = function (files, entryPath) {
    const cache = {};
    const docs = [];
    const seen = {};
    const missing = [];
    const errors = [];
    const notes = [];   // references found by file name / namespace instead of by exact path

    // Queue of { path, tns (effective, for chameleon includes), entryGroup }
    const queue = [{ path: entryPath, inheritedTns: null, entryGroup: true }];
    while (queue.length) {
      const item = queue.shift();
      if (seen[item.path]) continue;
      seen[item.path] = true;
      const e = parseFile(files, cache, item.path);
      if (e.error) { errors.push(item.path + ': ' + e.error); continue; }
      // Effective target namespace: a no-namespace file included by a namespaced one takes the includer's namespace.
      const d = { path: e.path, doc: e.doc, schema: e.schema, ownTns: e.ownTns, tns: e.ownTns || item.inheritedTns, entryGroup: item.entryGroup };
      docs.push(d);

      references(e.schema).forEach(function (ref) {
        const isInclude = ref.kind !== 'import';
        if (!isInclude && ref.namespace === App.XML_NS) return; // built-in xml: namespace
        const wantedNs = isInclude ? d.tns : (ref.namespace || null);
        const r = resolve(files, cache, ref, d.path, isInclude ? undefined : wantedNs);
        const verb = isInclude ? 'included' : 'imported';
        if (!r.path) {
          if (ref.location || !isInclude) {
            missing.push('Missing: ' + (ref.location || '(no schemaLocation, namespace ' + ref.namespace + ')') +
              ' (' + verb + ' by ' + d.path + ')' +
              (r.escaped ? ' – points above the selected folder; load a higher folder that contains it' : ''));
          }
          return;
        }
        const target = r.path;
        if (r.how !== 'path' && ref.location) {
          notes.push(ref.location + ' (' + verb + ' by ' + d.path + ') → ' + target +
            (r.how === 'namespace' ? ' (by namespace)' : '') +
            (r.alternatives ? ' – ' + r.alternatives + ' other file(s) with the same name, picked the nearest' : ''));
        }
        queue.push({ path: target, inheritedTns: isInclude ? d.tns : null, entryGroup: isInclude && d.entryGroup });
      });
    }
    return { docs: docs, missing: missing, errors: errors, notes: notes };
  };

  // Files that some other file in the set includes/imports (used to guess the entry file).
  App.referencedFiles = function (files) {
    const cache = {};
    const refd = {};
    Object.keys(files).forEach(function (p) {
      const e = parseFile(files, cache, p);
      if (e.error) return;
      references(e.schema).forEach(function (ref) {
        const t = resolve(files, cache, ref, p, ref.kind === 'import' ? (ref.namespace || null) : undefined).path;
        if (t && t !== p) refd[t] = true;
      });
    });
    return refd;
  };

  // Does this file declare at least one global element?
  App.hasGlobalElements = function (text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const s = doc.documentElement;
    if (!s || s.namespaceURI !== XS) return false;
    for (let c = s.firstElementChild; c; c = c.nextElementSibling) {
      if (c.namespaceURI === XS && c.localName === 'element') return true;
    }
    return false;
  };
})(window.App);
