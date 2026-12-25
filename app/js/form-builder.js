// Form builder: renders the model as form controls and returns a binding tree.
// Every binding has: node, hasContent(), validate() -> [messages], write(writer),
// and consume(cursor, ctx) to fill itself from XML (see "Filling from XML" below).
(function (App) {
  'use strict';

  const el = App.el;
  const MAX_DEPTH = 30;
  let idCounter = 0;
  let model = null;
  // v11: optional parts that can be hidden by "Hide empty optional fields": { node, isEmpty() }
  let optionals = [];

  function nextId() { return 'f' + (++idCounter); }
  function isSimpleDecl(decl) { return decl.type.kind === 'simple' || !!decl.type.simpleContent; }
  function concat(list, fn) { return list.reduce(function (acc, x) { return acc.concat(fn(x)); }, []); }

  // Open any collapsed group that hides the given node (used when validation fails),
  // and show it again if "Hide empty optional fields" hid it (v11).
  function reveal(node) {
    for (let g = node.closest('.group.collapsed'); g; g = g.parentElement.closest('.group.collapsed')) {
      g.classList.remove('collapsed');
      g.querySelector('.toggle').textContent = '▾';
    }
    for (let u = node.closest('.unused'); u; u = u.parentElement && u.parentElement.closest('.unused')) {
      u.classList.remove('unused');
    }
  }

  function smallButton(text, title, cls) {
    return el('button', { type: 'button', className: cls || 'mini', text: text, title: title || '' });
  }

  // ---------------------------------------------------------------------------
  // Simple element (also simpleContent = value + attributes). One form row.
  // opts: { required, label, onRemove }
  function SimpleField(decl, container, opts) {
    const id = nextId();
    const t = decl.type.kind === 'simple' ? decl.type : decl.type.simpleContent;
    const attrs = decl.type.kind === 'complex' ? decl.type.attributes : [];
    const value = App.simpleControl(t, { required: opts.required, default: decl.default, fixed: decl.fixed, id: id });
    value.input.classList.add('value');
    const hint = el('div', { className: 'hint' });
    const ctl = el('div', { className: 'ctl' }, [value.input]);
    App.placeGen(value);

    // Attributes inline, each with a small label.
    const attrControls = attrs.map(function (a) {
      const c = App.simpleControl(a.type, { required: a.required, default: a.default, fixed: a.fixed });
      c.input.classList.add('attr-in');
      ctl.appendChild(el('label', { className: 'attr-lbl' + (a.required ? ' required' : '') }, [
        '@' + a.name, a.required ? el('span', { className: 'req', text: '*' }) : null, c.input
      ]));
      App.placeGen(c);
      return { attr: a, ctl: c };
    });

    // nillable: "nil" checkbox writes xsi:nil="true" and disables the value.
    let nil = null;
    if (decl.nillable) {
      nil = el('input', { type: 'checkbox', title: 'Write xsi:nil="true" (no value)' });
      ctl.appendChild(el('label', { className: 'nil-lbl' }, [nil, 'nil']));
      nil.addEventListener('change', function () { value.input.disabled = nil.checked || decl.fixed != null; validate(); });
    }

    let removeBtn = null;
    if (opts.onRemove) {
      removeBtn = smallButton('×', 'Remove', 'remove');
      removeBtn.addEventListener('click', opts.onRemove);
      ctl.appendChild(removeBtn);
    }
    ctl.appendChild(hint);

    const labelText = el('span', { text: opts.label || decl.name });
    const label = el('label', { htmlFor: id, title: decl.name }, [labelText, opts.required ? el('span', { className: 'req', text: '*' }) : null]);
    const required = opts.required;
    const row = el('div', { className: 'field ' + (required ? 'required' : 'optional') + (value.kind === 'checkbox' ? ' is-check' : '') + (attrs.length || nil ? ' has-extras' : '') }, [label, ctl]);
    container.appendChild(row);

    function hasContent() {
      return value.isUserSet() || (nil && nil.checked) || attrControls.some(function (a) { return a.ctl.isUserSet(); }) ||
        (required && value.kind === 'checkbox');
    }

    function validate() {
      // An empty optional element is simply left out: nothing to check.
      if (!required && !hasContent()) { row.classList.remove('invalid'); hint.textContent = ''; return []; }
      const msgs = [];
      if (!(nil && nil.checked)) {
        const m = value.check();
        if (m) msgs.push(m);
      }
      attrControls.forEach(function (a) {
        const m = a.ctl.check();
        if (m) msgs.push('@' + a.attr.name + ': ' + m);
      });
      row.classList.toggle('invalid', msgs.length > 0);
      hint.textContent = msgs.join(' · ');
      if (msgs.length) reveal(row);
      return msgs.map(function (m) { return (opts.label || decl.name) + ': ' + m; });
    }
    value.input.addEventListener('change', validate);
    value.input.addEventListener('blur', validate);
    attrControls.forEach(function (a) { a.ctl.input.addEventListener('change', validate); });

    // Fill from an XML element: text value, attributes, xsi:nil.
    function fill(elem, ctx) {
      const where = ctx.path + '/' + elem.localName + (ctx.index ? '[' + ctx.index + ']' : '');
      fillAttrs(elem, attrControls, where, ctx);
      if (elem.firstElementChild) ctx.issues.push(where + ': child elements not allowed here (simple value expected), skipped');
      if (isNilled(elem)) {
        if (nil) { nil.checked = true; value.input.disabled = true; }
        else ctx.issues.push(where + ': xsi:nil is not allowed (element is not nillable)');
        return;
      }
      setFromXml(value, elem.textContent, decl.fixed, where, ctx);
    }

    return {
      node: row,
      hasContent: hasContent,
      validate: validate,
      consume: function (cursor, ctx) { fill(cursor.nodes[cursor.i++], ctx); },
      setLabel: function (text, canRemove) {
        labelText.textContent = text; opts.label = text;
        if (removeBtn) removeBtn.classList.toggle('hidden', !canRemove);
      },
      write: function (w) {
        const isNil = nil && nil.checked;
        w.leaf(decl, attrValues(attrControls), isNil ? '' : value.read(), { nil: isNil });
      }
    };
  }

  // Attribute values to write: user values, plus fixed values (always written).
  function attrValues(controls) {
    const out = [];
    controls.forEach(function (a) {
      const v = a.ctl.read();
      if (a.attr.fixed != null) out.push({ name: a.attr.name, ns: a.attr.ns, value: a.attr.fixed });
      else if (v !== '' && (a.ctl.kind !== 'checkbox' || a.attr.required)) out.push({ name: a.attr.name, ns: a.attr.ns, value: v });
    });
    return out;
  }

  // Attribute row inside a complex element's group.
  function AttrField(attr, container) {
    const id = nextId();
    const c = App.simpleControl(attr.type, { required: attr.required, default: attr.default, fixed: attr.fixed, id: id });
    const hint = el('div', { className: 'hint' });
    const row = el('div', { className: 'field attr ' + (attr.required ? 'required' : 'optional') + (c.kind === 'checkbox' ? ' is-check' : '') }, [
      el('label', { htmlFor: id, title: 'Attribute ' + attr.name }, ['@' + attr.name, attr.required ? el('span', { className: 'req', text: '*' }) : null]),
      el('div', { className: 'ctl' }, [c.input, hint])
    ]);
    App.placeGen(c);
    container.appendChild(row);
    function validate() {
      const m = c.check();
      row.classList.toggle('invalid', !!m);
      hint.textContent = m;
      if (m) reveal(row);
      return m ? ['@' + attr.name + ': ' + m] : [];
    }
    c.input.addEventListener('change', validate);
    c.input.addEventListener('blur', validate);
    if (!attr.required) optionals.push({ node: row, isEmpty: function () { return !c.isUserSet(); } });
    return { attr: attr, ctl: c, validate: validate, hasContent: function () { return c.isUserSet(); } };
  }

  // ---------------------------------------------------------------------------
  // Complex element: a collapsible group with attributes and content.
  // opts: { label, required, onRemove, depth }
  function ComplexInstance(decl, container, opts) {
    const depth = opts.depth;
    const declared = decl.type;
    let type = declared;
    let choices = null; // concrete types for an abstract type (written as xsi:type)
    let typeSel = null;

    const body = el('div', { className: 'grid' });
    const toggle = el('button', { type: 'button', className: 'toggle', title: 'Collapse / expand', text: '▾' });
    const nameSpan = el('span', { className: 'group-name', text: opts.label || decl.name });
    const count = el('span', { className: 'count' });
    const head = el('div', { className: 'group-head' }, [
      toggle, nameSpan,
      opts.required ? el('span', { className: 'req', text: '*' }) : el('span', { className: 'tag', text: 'optional' })
    ]);
    const group = el('section', { className: 'group level-' + Math.min(depth, 4) + (opts.required ? ' required' : ' optional') }, [head, body]);
    container.appendChild(group);

    if (declared.abstract) {
      choices = model.derivedTypes(declared);
      const sel = typeSel = el('select', { className: 'type-pick', title: 'Abstract type: choose a concrete type (xsi:type)' });
      choices.forEach(function (c, i) { sel.appendChild(el('option', { value: String(i), text: c.name })); });
      head.appendChild(el('span', { className: 'muted', text: 'type' }));
      head.appendChild(sel);
      type = choices[0] || declared;
      sel.addEventListener('change', function () { type = choices[Number(sel.value)]; render(); });
    }
    head.appendChild(count);
    let removeBtn = null;
    if (opts.onRemove) {
      removeBtn = smallButton('× Remove', 'Remove this ' + decl.name, 'remove-group');
      removeBtn.addEventListener('click', opts.onRemove);
      head.appendChild(removeBtn);
    }
    toggle.addEventListener('click', function () {
      const closed = group.classList.toggle('collapsed');
      toggle.textContent = closed ? '▸' : '▾';
    });

    let attrFields = [];
    let content = null;
    function render() {
      App.clear(body);
      attrFields = type.attributes.map(function (a) { return AttrField(a, body); });
      content = null;
      if (depth > MAX_DEPTH) body.appendChild(el('p', { className: 'muted', text: 'Too deeply nested to show.' }));
      else if (type.content) content = buildParticle(type.content, body, depth + 1);
      if (!type.content && !type.attributes.length) body.appendChild(el('p', { className: 'muted', text: 'Empty element (no content).' }));
      if (choices && !choices.length) body.appendChild(el('p', { className: 'muted', text: 'Abstract type with no concrete types found.' }));
      const n = type.attributes.length + countItems(type.content);
      count.textContent = n + (n === 1 ? ' item' : ' items');
    }
    render();

    // Fill from an XML element: xsi:type (abstract types), attributes, then child elements in order.
    function fill(elem, ctx) {
      const where = ctx.path + '/' + elem.localName + (ctx.index ? '[' + ctx.index + ']' : '');
      if (choices) {
        const xt = elem.getAttributeNS(XSI_NS, 'type');
        if (xt) {
          const q = resolveQName(elem, xt);
          const i = choices.findIndex(function (c) { return c.name === q.local && (c.ns || null) === q.ns; });
          if (i >= 0) { typeSel.value = String(i); type = choices[i]; render(); }
          else ctx.issues.push(where + ': xsi:type "' + xt + '" is not a known type derived from ' + declared.name);
        } else ctx.issues.push(where + ': xsi:type is required (abstract type ' + declared.name + ')');
      }
      fillAttrs(elem, attrFields, where, ctx);
      const cursor = { nodes: Array.prototype.slice.call(elem.children), i: 0 };
      if (content) content.consume(cursor, Object.assign({}, ctx, { path: where, index: 0 }));
      cursor.nodes.slice(cursor.i).forEach(function (n) {
        ctx.issues.push(where + ': unexpected element <' + n.nodeName + '> (not allowed here by the schema), skipped');
      });
    }

    return {
      node: group,
      consume: function (cursor, ctx) { fill(cursor.nodes[cursor.i++], ctx); },
      fill: fill,
      hasContent: function () {
        return attrFields.some(function (a) { return a.hasContent(); }) || (content ? content.hasContent() : false);
      },
      validate: function () {
        return concat(attrFields, function (a) { return a.validate(); }).concat(content ? content.validate() : [])
          .map(function (m) { return (opts.label || decl.name) + ' › ' + m; });
      },
      setLabel: function (text, canRemove) {
        nameSpan.textContent = text; opts.label = text;
        if (removeBtn) removeBtn.classList.toggle('hidden', !canRemove);
      },
      write: function (w) {
        const xsiType = choices && type !== declared ? { name: type.name, ns: type.ns } : null;
        w.start(decl, attrValues(attrFields), { xsiType: xsiType });
        if (content) content.write(w);
        w.end();
      }
    };
  }

  // Number of direct form items in a particle (for the "n items" label).
  function countItems(p) {
    if (!p) return 0;
    if (p.kind === 'element' || p.kind === 'any' || p.kind === 'choice') return 1;
    return p.items.reduce(function (n, i) { return n + countItems(i); }, 0);
  }

  // ---------------------------------------------------------------------------
  // Repeater: shows instances between minOccurs and maxOccurs with add/remove.
  // cfg: { min, max, start, name, simple, create(container, index, removeFn) -> binding, required(i) }
  function Repeater(container, cfg) {
    const slot = el('div', { className: 'slot' });
    container.appendChild(slot);
    const addBtn = smallButton('+ Add ' + cfg.name, '', cfg.simple ? 'add-btn' : 'add-group');
    slot.appendChild(addBtn);
    const items = [];
    const repeating = cfg.max > 1;
    const keep = cfg.start; // instances that can't be removed

    function relabel() {
      items.forEach(function (it, i) {
        it.setLabel(repeating && items.length > 1 ? cfg.name + ' #' + (i + 1) : cfg.name, items.length > keep);
      });
      addBtn.classList.toggle('hidden', items.length >= cfg.max);
      addBtn.textContent = '+ ' + (items.length ? 'Add another ' : 'Add ') + cfg.name;
    }

    function add() {
      const holder = el('div', { className: 'slot' });
      slot.insertBefore(holder, addBtn);
      const index = items.length;
      let binding = null;
      const remove = function () {
        const i = items.indexOf(binding);
        if (i >= 0) items.splice(i, 1);
        slot.removeChild(holder);
        relabel();
      };
      binding = cfg.create(holder, index, remove);
      items.push(binding);
      relabel();
      return binding;
    }
    addBtn.addEventListener('click', function () {
      const b = add();
      const first = b.node.querySelector('input:not([disabled]), select, textarea');
      if (first) first.focus();
    });
    for (let i = 0; i < cfg.start; i++) add();
    // Optional element/group with nothing filled in (also an unused "+ Add …" button)
    if (cfg.min === 0) {
      optionals.push({ node: slot, isEmpty: function () { return !items.some(function (b) { return b.hasContent(); }); } });
    }

    return {
      node: slot,
      // Fill instances while the next XML element fits (cfg.canStart), up to maxOccurs.
      consume: function (cursor, ctx) {
        let k = 0;
        while (k < cfg.max && cursor.i < cursor.nodes.length && cfg.canStart(cursor.nodes[cursor.i])) {
          const before = cursor.i;
          (items[k] || add()).consume(cursor, repeating ? Object.assign({}, ctx, { index: k + 1 }) : ctx);
          k++;
          if (cursor.i === before) break; // nothing taken: stop
        }
      },
      hasContent: function () { return items.some(function (b) { return b.hasContent(); }); },
      validate: function () {
        const errs = concat(items, function (b) { return b.validate(); });
        if (items.length < cfg.min) errs.push(cfg.name + ': at least ' + cfg.min + ' required');
        return errs;
      },
      write: function (w) {
        items.forEach(function (b, i) {
          // Empty optional simple instances are left out.
          if (cfg.simple && i >= cfg.min && !b.hasContent()) return;
          b.write(w);
        });
      }
    };
  }

  // Element slot: one element declaration inside a content model.
  function ElementSlot(decl, container, depth) {
    const simple = isSimpleDecl(decl);
    const min = decl.minOccurs;
    const max = decl.maxOccurs;
    // Simple optional fields show one empty field; complex optional ones start with an "Add" button.
    const start = simple ? Math.max(min, 1) : min;
    return Repeater(container, {
      min: min, max: max, start: start, name: decl.name, simple: simple,
      canStart: function (n) { return canStart(decl, n); },
      create: function (holder, index, remove) {
        const o = { required: simple ? index < min : true, label: decl.name, depth: depth, onRemove: remove };
        return simple ? SimpleField(decl, holder, o) : ComplexInstance(decl, holder, o);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Sequence / all: children inline. An optional sequence with no content is skipped.
  function SequenceBlock(p, container, depth, optional) {
    const children = p.items.map(function (i) { return buildParticle(i, container, depth); });
    const hasContent = function () { return children.some(function (c) { return c.hasContent(); }); };
    return {
      node: container,
      hasContent: hasContent,
      // sequence: children in order; all: any order, each at most once.
      consume: function (cursor, ctx) {
        if (p.kind !== 'all') { children.forEach(function (c) { c.consume(cursor, ctx); }); return; }
        const done = [];
        for (let progress = true; progress && cursor.i < cursor.nodes.length;) {
          progress = false;
          p.items.forEach(function (item, i) {
            if (!done[i] && cursor.i < cursor.nodes.length && canStart(item, cursor.nodes[cursor.i])) {
              children[i].consume(cursor, ctx); done[i] = true; progress = true;
            }
          });
        }
      },
      validate: function () { return optional && !hasContent() ? [] : concat(children, function (c) { return c.validate(); }); },
      write: function (w) { if (optional && !hasContent()) return; children.forEach(function (c) { c.write(w); }); },
      setLabel: function () {}
    };
  }

  function optionLabel(item) {
    if (item.kind === 'element') return item.name;
    if (item.kind === 'any') return 'any element';
    return item.items.map(optionLabel).join(' + ') || '(empty)';
  }

  // Choice: a dropdown picks one option; its fields appear below.
  function ChoiceBlock(p, container, depth, optional) {
    const sel = el('select', { className: 'choice-pick' });
    if (optional) sel.appendChild(el('option', { value: '', text: '(none)' }));
    p.items.forEach(function (item, i) { sel.appendChild(el('option', { value: String(i), text: optionLabel(item) })); });
    const body = el('div', { className: 'grid' });
    const hint = el('span', { className: 'hint' });
    const box = el('div', { className: 'choice' + (optional ? ' optional' : ' required') }, [
      el('div', { className: 'choice-head' }, [
        el('span', { className: 'choice-label', text: 'Choose one' }),
        optional ? null : el('span', { className: 'req', text: '*' }),
        sel, hint
      ]),
      body
    ]);
    container.appendChild(box);

    let current = null;
    function render() {
      App.clear(body);
      current = sel.value === '' ? null : buildParticle(p.items[Number(sel.value)], body, depth);
      body.classList.toggle('hidden', !current);
    }
    sel.addEventListener('change', render);
    render();
    if (optional) optionals.push({ node: box, isEmpty: function () { return !current || !current.hasContent(); } });

    return {
      node: box,
      // Pick the option that the next XML element belongs to.
      consume: function (cursor, ctx) {
        if (cursor.i >= cursor.nodes.length) return;
        const i = p.items.findIndex(function (item) { return canStart(item, cursor.nodes[cursor.i]); });
        if (i < 0) return;
        sel.value = String(i);
        render();
        current.consume(cursor, ctx);
      },
      hasContent: function () { return !!current && current.hasContent(); },
      validate: function () {
        if (!current) {
          const m = optional ? '' : 'Choose one option';
          hint.textContent = m;
          return m ? ['Choice (' + p.items.map(optionLabel).join(' / ') + '): ' + m] : [];
        }
        hint.textContent = '';
        return current.validate();
      },
      write: function (w) { if (current) current.write(w); },
      setLabel: function () {}
    };
  }

  // xs:any: free-text XML, checked for well-formedness.
  function AnyBlock(p, container) {
    const id = nextId();
    const ta = el('textarea', { id: id, rows: 3, spellcheck: false, placeholder: 'Free XML (xs:any, namespace ' + p.namespace + '), e.g. <ext:Foo xmlns:ext="urn:x">…</ext:Foo>' });
    const hint = el('div', { className: 'hint' });
    const required = p.minOccurs > 0;
    const row = el('div', { className: 'field any ' + (required ? 'required' : 'optional') }, [
      el('label', { htmlFor: id, text: 'any XML' }), el('div', { className: 'ctl' }, [ta, hint])
    ]);
    container.appendChild(row);
    function validate() {
      const text = ta.value.trim();
      let m = '';
      if (!text) m = required ? 'Required' : '';
      else {
        // Known prefixes are declared on the wrapper so snippets may use them.
        const decls = Object.keys(model.prefixes).map(function (ns) {
          return ' xmlns:' + model.prefixes[ns] + '="' + ns.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"';
        }).join('');
        const d = new DOMParser().parseFromString('<wrap' + decls + '>' + text + '</wrap>', 'application/xml');
        if (d.getElementsByTagName('parsererror')[0]) m = 'Not well-formed XML';
        else if (!d.documentElement.firstElementChild) m = 'Enter at least one element';
      }
      row.classList.toggle('invalid', !!m);
      hint.textContent = m;
      return m ? ['any XML: ' + m] : [];
    }
    ta.addEventListener('blur', validate);
    return {
      node: row,
      // Take the following elements the wildcard allows, as XML text.
      consume: function (cursor) {
        const parts = [];
        while (parts.length < p.maxOccurs && cursor.i < cursor.nodes.length && anyAllows(p, cursor.nodes[cursor.i])) {
          parts.push(new XMLSerializer().serializeToString(cursor.nodes[cursor.i++]));
        }
        if (parts.length) ta.value = parts.join('\n');
      },
      hasContent: function () { return ta.value.trim() !== ''; },
      validate: validate,
      write: function (w) { if (ta.value.trim()) w.raw(ta.value.trim()); },
      setLabel: function () {}
    };
  }

  // Build any particle. Repeating sequences/choices get a Repeater around them.
  function buildParticle(p, container, depth) {
    if (p.kind === 'element') return ElementSlot(p, container, depth);
    if (p.kind === 'any') return AnyBlock(p, container); // one box can hold several elements
    const make = function (holder, optional) {
      return p.kind === 'choice' ? ChoiceBlock(p, holder, depth, optional) : SequenceBlock(p, holder, depth, optional);
    };
    if (p.maxOccurs > 1) {
      return Repeater(container, {
        min: p.minOccurs, max: p.maxOccurs, start: Math.max(p.minOccurs, 1), simple: false,
        name: p.kind === 'choice' ? 'choice' : 'group (' + optionLabel(p) + ')',
        canStart: function (n) { return canStart(p, n); },
        create: function (holder, i) { return make(holder, i >= p.minOccurs); }
      });
    }
    return make(container, p.minOccurs === 0);
  }

  // ---------------------------------------------------------------------------
  // Filling from XML. A cursor { nodes: [child elements], i } is shared by the bindings of
  // one parent; each binding takes the elements that belong to it. ctx = { path, issues: [] }.
  const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

  function isNilled(elem) {
    const v = elem.getAttributeNS(XSI_NS, 'nil');
    return v === 'true' || v === '1';
  }

  function resolveQName(elem, q) {
    const i = q.indexOf(':');
    const prefix = i < 0 ? null : q.slice(0, i);
    return { local: i < 0 ? q : q.slice(i + 1), ns: elem.lookupNamespaceURI(prefix) || null };
  }

  // Can this particle start with the given XML element?
  function canStart(p, n) {
    if (p.kind === 'element') return n.localName === p.name && (n.namespaceURI || null) === (p.ns || null);
    if (p.kind === 'any') return anyAllows(p, n);
    if (p.kind === 'choice' || p.kind === 'all') return p.items.some(function (i) { return canStart(i, n); });
    for (let k = 0; k < p.items.length; k++) { // sequence: first item, or a later one if all before are optional
      if (canStart(p.items[k], n)) return true;
      if (!emptiable(p.items[k])) return false;
    }
    return false;
  }

  function emptiable(p) {
    if (p.minOccurs === 0) return true;
    if (p.kind === 'element' || p.kind === 'any') return false;
    if (p.kind === 'choice') return p.items.some(emptiable);
    return p.items.every(emptiable);
  }

  // xs:any namespace rule (##other/##any accept any element; a list must contain the namespace).
  function anyAllows(p, n) {
    const ns = n.namespaceURI || null;
    const rule = (p.namespace || '##any').trim();
    if (rule === '##any' || rule === '##other') return true;
    return rule.split(/\s+/).some(function (r) {
      return r === '##local' ? ns === null : (r === '##targetNamespace' ? true : r === ns);
    });
  }

  // Set a simple control from XML text; report values the control can't show.
  function setFromXml(c, raw, fixed, where, ctx) {
    const text = c.kind === 'text' ? raw : raw.trim();
    if (fixed != null) {
      if (text.trim() !== fixed) ctx.issues.push(where + ': fixed value is "' + fixed + '", XML has "' + text.trim() + '"');
      return;
    }
    if (text.trim() === '') return;
    c.set(text);
    if (c.kind !== 'checkbox' && c.read() === '') {
      ctx.issues.push(where + ': value "' + text.trim() + '" is not valid for this field' +
        (c.kind === 'enum' ? ' (not in the list)' : '') + ', left empty');
    } else if (c.kind === 'checkbox' && !/^(true|false|1|0)$/.test(text)) {
      ctx.issues.push(where + ': "' + text + '" is not a boolean');
    }
  }

  // Attributes: match by local name + namespace. xmlns, xsi:* and unknown ones are reported/skipped.
  function fillAttrs(elem, controls, where, ctx) {
    Array.prototype.forEach.call(elem.attributes, function (a) {
      if (a.name === 'xmlns' || a.prefix === 'xmlns' || a.namespaceURI === XSI_NS) return;
      const f = controls.find(function (x) { return x.attr.name === a.localName && (x.attr.ns || null) === (a.namespaceURI || null); });
      if (!f) { ctx.issues.push(where + ': unknown attribute @' + a.name + ', skipped'); return; }
      setFromXml(f.ctl, a.value, f.attr.fixed, where + '/@' + a.name, ctx);
    });
  }

  // Fill a form built by App.buildForm from an XML root element. Returns a list of problems.
  App.fillForm = function (binding, rootElem) {
    const ctx = { path: '', issues: [] };
    binding.consume({ nodes: [rootElem], i: 0 }, ctx);
    return ctx.issues;
  };

  // Render the form for a root element. Returns the root binding.
  App.buildForm = function (rootDecl, container, m) {
    App.clear(container);
    idCounter = 0;
    optionals = [];
    model = m;
    const root = isSimpleDecl(rootDecl)
      ? SimpleField(rootDecl, container, { required: true, label: rootDecl.name })
      : ComplexInstance(rootDecl, container, { required: true, label: rootDecl.name, depth: 0 });
    root.decl = rootDecl;
    return root;
  };

  App.validateForm = function (binding) { return binding.validate(); };

  // v11: hide (on = true) or show all optional parts that have nothing filled in.
  // A snapshot: fields don't disappear while typing; call again to refresh.
  // Returns the number of hidden parts (not counting parts inside another hidden part).
  App.markUnused = function (on) {
    const hidden = [];
    optionals.forEach(function (o) {
      const hide = on && o.node.isConnected && o.isEmpty();
      o.node.classList.toggle('unused', hide);
      if (hide) hidden.push(o.node);
    });
    return hidden.filter(function (n) { return !(n.parentElement && n.parentElement.closest('.unused')); }).length;
  };
})(window.App);
