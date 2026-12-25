// Main: wires the UI together. Loaded last.
(function (App) {
  'use strict';

  const $ = function (id) { return document.getElementById(id); };
  let files = {};          // path -> XSD text (the current file set)
  let model = null;        // parsed schema set
  let rootBinding = null;  // current form

  // Read picked files as { path: text }. Folder picks keep their relative path.
  function readFiles(list) {
    const xsd = Array.prototype.filter.call(list, function (f) { return /\.xsd$/i.test(f.name); });
    return Promise.all(xsd.map(function (f) {
      return f.text().then(function (text) { return [App.path.norm(f.webkitRelativePath || f.name), text]; });
    })).then(function (pairs) {
      const out = {};
      pairs.forEach(function (p) { out[p[0]] = p[1]; });
      return out;
    });
  }

  function onPick(input) {
    input.addEventListener('change', function () {
      const list = input.files;
      if (!list || !list.length) return;
      readFiles(list).then(function (picked) {
        input.value = ''; // allow picking the same file again
        if (!Object.keys(picked).length) { showLoadError('No .xsd files found in the selection.'); return; }
        files = picked;
        refreshEntries(null);
      }).catch(function (err) { showLoadError('Could not read the files: ' + err.message); });
    });
  }
  onPick($('xsdFile'));
  onPick($('xsdFolder'));

  function showLoadError(text) {
    App.clear($('messages'));
    App.showMessage($('messages'), 'error', text);
    ['rootPanel', 'formPanel', 'savePanel'].forEach(function (id) { $(id).classList.add('hidden'); });
  }

  // Fill the entry XSD chooser. Best guess: a file no other file imports, that has global elements.
  function refreshEntries(keep) {
    const paths = Object.keys(files).sort();
    const refd = App.referencedFiles(files);
    const candidates = paths.filter(function (p) { return App.hasGlobalElements(files[p]); });
    const best = candidates.filter(function (p) { return !refd[p]; })[0] || candidates[0] || paths[0];

    const sel = $('entrySelect');
    App.clear(sel);
    (candidates.length ? candidates : paths).forEach(function (p) { sel.appendChild(App.el('option', { value: p, text: p })); });
    sel.value = keep && files[keep] !== undefined ? keep : best;
    $('entryPanel').classList.toggle('hidden', sel.options.length < 2);
    $('xsdFileName').textContent = paths.length === 1 ? paths[0] : paths.length + ' XSD files loaded';
    loadEntry(sel.value);
  }

  $('entrySelect').addEventListener('change', function () { loadEntry(this.value); });

  function loadEntry(entry) {
    App.clear($('messages'));
    App.clear($('xmlMessages'));
    const set = App.loadSchemaSet(files, entry);
    try {
      model = App.buildModel(set);
    } catch (err) {
      showLoadError('Could not read the schema: ' + err.message);
      return;
    }
    if (set.errors.length) App.showMessage($('messages'), 'error', 'Some files could not be read:', set.errors);
    if (set.missing.length) {
      App.showMessage($('messages'), 'error', 'Schema files not found. Load a higher folder that contains all referenced folders:', set.missing);
    }
    if (set.notes.length) {
      App.showMessage($('messages'), 'warn', 'Some schemaLocation paths did not match exactly; matched these files instead:', set.notes);
    }
    if (model.warnings.length) App.showMessage($('messages'), 'warn', 'Some parts are not fully supported:', model.warnings);
    if (!model.roots.length) {
      App.showMessage($('messages'), 'error', 'No global elements in ' + entry + '. Choose another entry XSD.');
      ['rootPanel', 'formPanel', 'savePanel'].forEach(function (id) { $(id).classList.add('hidden'); });
      return;
    }

    const sel = $('rootSelect');
    App.clear(sel);
    model.roots.forEach(function (r, i) { sel.appendChild(App.el('option', { value: String(i), text: r.name })); });
    $('rootPanel').classList.remove('hidden');
    showForm(0);
  }

  $('rootSelect').addEventListener('change', function () { App.clear($('xmlMessages')); showForm(parseInt(this.value, 10)); });

  function showForm(index) {
    const root = model.roots[index];
    $('outName').value = root.name + '.xml';
    rootBinding = App.buildForm(root, $('dataForm'), model);
    $('formPanel').classList.remove('hidden');
    $('savePanel').classList.remove('hidden');
    $('loadXmlBtn').classList.remove('hidden');
    $('pasteXmlBtn').classList.remove('hidden');
    App.clear($('saveErrors'));
    $('preview').classList.add('hidden');
    $('previewBtn').textContent = 'Preview XML';
    applyHideUnused();
  }

  // ---- v11: Hide empty optional fields ----
  // Applied after every form build/fill and when the box is ticked; untick shows everything.
  function applyHideUnused() {
    const on = $('hideUnused').checked;
    const n = App.markUnused(on);
    $('dataForm').classList.toggle('hide-empty', on);   // also hides the "+ Add another …" buttons
    $('hiddenCount').textContent = on ? '(' + n + ' hidden)' : '';
  }
  $('hideUnused').addEventListener('change', applyHideUnused);

  // Step 2: fill the form from an existing XML file (root element must be a global element of the schema).
  $('xmlFile').addEventListener('change', function () {
    const input = this;
    const f = input.files && input.files[0];
    if (!f || !model) return;
    f.text().then(function (text) {
      input.value = '';
      loadXml(f.name, text);
    }).catch(function (err) { xmlMessage('error', 'Could not read ' + f.name + ': ' + err.message); });
  });

  // Paste XML: toggle the small panel; fill from its text; close it again when the fill worked.
  function showPaste(open) {
    $('pastePanel').classList.toggle('hidden', !open);
    $('pasteXmlBtn').classList.toggle('active', open);
    if (open) { $('pasteXml').focus(); $('pasteXml').select(); }
  }
  $('pasteXmlBtn').addEventListener('click', function () { showPaste($('pastePanel').classList.contains('hidden')); });
  $('pasteCancelBtn').addEventListener('click', function () { showPaste(false); });
  function fillFromPaste() {
    const text = $('pasteXml').value.trim();
    if (!text) { xmlMessage('warn', 'Paste some XML first.'); return; }
    if (loadXml('Pasted XML', text)) showPaste(false);
  }
  $('pasteFillBtn').addEventListener('click', fillFromPaste);
  $('pasteXml').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); fillFromPaste(); }
  });

  function xmlMessage(type, text, items) {
    App.clear($('xmlMessages'));
    const MAX = 40;
    const shown = items && items.length > MAX ? items.slice(0, MAX).concat(['… and ' + (items.length - MAX) + ' more']) : items;
    App.showMessage($('xmlMessages'), type, text, shown);
  }

  function loadXml(name, text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const perr = doc.getElementsByTagName('parsererror')[0];
    if (perr) {
      const t = perr.textContent;
      const m = t.match(/(error on line \d+ at column \d+:.*?)(?=Below is|$)/) || [null, t.trim().split('\n')[0]];
      xmlMessage('error', name + ' is not well-formed XML. The form was not changed.', [m[1].trim()]);
      return false;
    }
    const r = doc.documentElement;
    const ns = r.namespaceURI || null;
    const index = model.roots.findIndex(function (d) { return d.name === r.localName && (d.ns || null) === ns; });
    if (index < 0) {
      xmlMessage('error', name + ' does not match the schema: root element <' + r.localName + '>' +
        (ns ? ' (namespace ' + ns + ')' : ' (no namespace)') + ' is not a root element of ' + $('entrySelect').value +
        '. The form was not changed. Expected one of:',
        model.roots.map(function (d) { return d.name + (d.ns ? ' (namespace ' + d.ns + ')' : ''); }));
      return false;
    }
    $('rootSelect').value = String(index);
    showForm(index);
    const issues = App.fillForm(rootBinding, r);
    applyHideUnused();                          // v11: re-check after filling
    const invalid = App.validateForm(rootBinding);
    if (!issues.length && !invalid.length) { xmlMessage('ok', name + ' loaded: the form is filled with its data.'); return true; }
    xmlMessage('error', name + ' does not fully match the schema. Matching data was filled in; please check:',
      issues.concat(invalid));
    return true;
  }

  // Validate before preview/download. Returns XML or null.
  function buildXml() {
    App.clear($('saveErrors'));
    const errors = App.validateForm(rootBinding);
    if (errors.length) {
      App.showMessage($('saveErrors'), 'error', 'Please fix ' + errors.length + ' field(s):', errors);
      return null;
    }
    return App.toXml(rootBinding, model);
  }

  // Preview toggles: click again to hide.
  $('previewBtn').addEventListener('click', function () {
    if (!$('preview').classList.contains('hidden')) { $('preview').classList.add('hidden'); this.textContent = 'Preview XML'; return; }
    const xml = buildXml();
    if (xml === null) { $('preview').classList.add('hidden'); return; }
    $('preview').textContent = xml;
    $('preview').classList.remove('hidden');
    this.textContent = 'Hide preview';
  });

  // ---- v11: Copy button in the preview ----
  // Clipboard API first; if the browser blocks it (sandboxed iframe), the older copy command;
  // if that fails too, the XML is selected so Ctrl+C works.
  function copyText(text) {
    function legacy() {
      const ta = App.el('textarea', { value: text, readOnly: true });
      ta.style.position = 'fixed'; ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacy(); });
    }
    return Promise.resolve(legacy());
  }
  $('copyBtn').addEventListener('click', function () {
    const btn = this;
    copyText($('preview').textContent).then(function (ok) {
      if (ok) {
        btn.textContent = '✓ Copied';
        btn.classList.add('done');
        setTimeout(function () { btn.textContent = '⧉ Copy'; btn.classList.remove('done'); }, 1500);
      } else {
        window.getSelection().selectAllChildren($('preview'));
        App.clear($('saveErrors'));
        App.showMessage($('saveErrors'), 'warn', 'The browser blocked copying. The XML is selected: press Ctrl+C.');
      }
    });
  });

  $('downloadBtn').addEventListener('click', function () {
    const xml = buildXml();
    if (xml === null) return;
    App.downloadXml(xml, $('outName').value);
    App.showMessage($('saveErrors'), 'ok', 'XML downloaded.');
  });
})(window.App);
