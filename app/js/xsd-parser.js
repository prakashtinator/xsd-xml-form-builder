// XSD parser: turns a loaded schema set into a model the form builder renders.
//
// Model
//   Element  = { kind:'element', name, ns, minOccurs, maxOccurs, nillable, default, fixed, type }
//   Particle = { kind:'sequence'|'choice'|'all', minOccurs, maxOccurs, items:[Element|Particle|Any] }
//   Any      = { kind:'any', minOccurs, maxOccurs, namespace }
//   Simple   = { kind:'simple', base, enums, patterns:[[re]], length, minLength, maxLength,
//                minInclusive, maxInclusive, minExclusive, maxExclusive, totalDigits, fractionDigits,
//                list: Simple|null, union }
//   Complex  = { kind:'complex', name, ns, abstract, baseType, attributes:[Attr], content: Particle|null,
//                simpleContent: Simple|null }
//   Attr     = { name, ns, required, default, fixed, type: Simple }
(function (App) {
  'use strict';

  const XS = App.XS_NS;
  const FACETS = ['length', 'minLength', 'maxLength', 'minInclusive', 'maxInclusive',
    'minExclusive', 'maxExclusive', 'totalDigits', 'fractionDigits'];

  function xsChildren(node, localName) {
    const out = [];
    for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
      if (c.namespaceURI === XS && (!localName || c.localName === localName)) out.push(c);
    }
    return out;
  }

  function occurs(node) {
    const min = node.getAttribute('minOccurs');
    const max = node.getAttribute('maxOccurs');
    return {
      minOccurs: min === null ? 1 : parseInt(min, 10),
      maxOccurs: max === null ? 1 : (max === 'unbounded' ? Infinity : parseInt(max, 10))
    };
  }

  function builtin(local) {
    // anyType / anySimpleType are shown as plain text.
    const base = (local === 'anyType' || local === 'anySimpleType') ? 'string' : local;
    return { kind: 'simple', base: base, enums: null, patterns: [], list: null, union: false };
  }

  function cloneSimple(t) {
    const c = Object.assign({}, t);
    c.patterns = t.patterns.slice();
    return c;
  }

  // Build the model for a loaded schema set (see schema-loader.js).
  App.buildModel = function (set) {
    const warnings = [];
    const warned = {};
    function warn(msg) { if (!warned[msg]) { warned[msg] = true; warnings.push(msg); } }

    // Per schema document info, found from any node via its ownerDocument.
    const docInfo = new Map();
    set.docs.forEach(function (d) {
      docInfo.set(d.doc, {
        tns: d.tns,
        chameleon: !d.ownTns && !!d.tns,
        elementQualified: d.schema.getAttribute('elementFormDefault') === 'qualified',
        attributeQualified: d.schema.getAttribute('attributeFormDefault') === 'qualified'
      });
    });
    function info(node) { return docInfo.get(node.ownerDocument); }

    // --- Index global components by {namespace}name ---
    const index = { element: {}, complexType: {}, simpleType: {}, attributeGroup: {}, group: {}, attribute: {} };
    function key(ns, local) { return '{' + (ns || '') + '}' + local; }
    set.docs.forEach(function (d) {
      xsChildren(d.schema).forEach(function (n) {
        // xs:redefine wraps redefined components; take them as globals (simplified).
        const nodes = n.localName === 'redefine' || n.localName === 'override' ? xsChildren(n) : [n];
        nodes.forEach(function (m) {
          const name = m.getAttribute('name');
          if (name && index[m.localName] && !index[m.localName][key(d.tns, name)]) index[m.localName][key(d.tns, name)] = m;
        });
      });
    });

    // Resolve "prefix:local" using the namespace declarations in scope (identifiers only).
    function qname(node, q) {
      const i = q.indexOf(':');
      const prefix = i >= 0 ? q.slice(0, i) : null;
      const local = i >= 0 ? q.slice(i + 1) : q;
      let ns = node.lookupNamespaceURI(prefix);
      if (!ns && !prefix && info(node).chameleon) ns = info(node).tns; // chameleon include
      return { ns: ns || null, local: local, key: key(ns, local) };
    }
    function lookup(kind, node, q) {
      const r = qname(node, q);
      return index[kind][r.key] || null;
    }

    // Preferred prefix for each namespace, taken from the schema files (entry file first).
    const prefixes = {};
    const usedPrefixes = { xml: true, xsi: true, xs: true, xsd: true };
    set.docs.forEach(function (d) {
      Array.prototype.forEach.call(d.schema.attributes, function (a) {
        if (a.name.indexOf('xmlns:') !== 0) return;
        const p = a.name.slice(6);
        if (a.value === XS || prefixes[a.value] || usedPrefixes[p]) return;
        prefixes[a.value] = p;
        usedPrefixes[p] = true;
      });
    });

    // --- Simple types ---
    const simpleMemo = new Map();

    function typeFromQName(node, q) {
      const r = qname(node, q);
      if (r.ns === XS) return builtin(r.local);
      const ct = index.complexType[r.key];
      if (ct) return complexType(ct);
      const st = index.simpleType[r.key];
      if (st) return simpleType(st);
      warn('Type not found: ' + q + ' (shown as text). A schema file may be missing.');
      return builtin('string');
    }

    function simpleFromQName(node, q) {
      const t = typeFromQName(node, q);
      if (t.kind === 'simple') return t;
      if (t.simpleContent) return t.simpleContent;
      return builtin('string');
    }

    // Apply facet children (of a restriction) on top of a base simple type.
    function applyFacets(base, restriction) {
      const t = cloneSimple(base);
      const enums = [];
      const patterns = [];
      xsChildren(restriction).forEach(function (f) {
        const v = f.getAttribute('value');
        if (f.localName === 'enumeration') enums.push(v);
        else if (f.localName === 'pattern') patterns.push(v);
        else if (FACETS.indexOf(f.localName) >= 0) t[f.localName] = v;
      });
      if (enums.length) t.enums = enums;            // own enumeration replaces the base one
      if (patterns.length) t.patterns.push(patterns); // each derivation step must match one of its patterns
      return t;
    }

    function simpleType(node) {
      if (simpleMemo.has(node)) return simpleMemo.get(node);
      simpleMemo.set(node, builtin('string')); // placeholder against cycles
      let t;
      const r = xsChildren(node, 'restriction')[0];
      const l = xsChildren(node, 'list')[0];
      const u = xsChildren(node, 'union')[0];
      if (r) {
        let base;
        if (r.getAttribute('base')) base = simpleFromQName(r, r.getAttribute('base'));
        else if (xsChildren(r, 'simpleType')[0]) base = simpleType(xsChildren(r, 'simpleType')[0]);
        else base = builtin('string');
        t = applyFacets(base, r);
      } else if (l) {
        const item = l.getAttribute('itemType') ? simpleFromQName(l, l.getAttribute('itemType'))
          : (xsChildren(l, 'simpleType')[0] ? simpleType(xsChildren(l, 'simpleType')[0]) : builtin('string'));
        t = builtin('string');
        t.list = item;
      } else {
        if (u) warn('xs:union is shown as a text field without type checks.');
        t = builtin('string');
        t.union = !!u;
      }
      simpleMemo.set(node, t);
      return t;
    }

    // --- Attributes ---
    function attribute(node) {
      const ref = node.getAttribute('ref');
      let decl = node;
      let ns = null;
      if (ref) {
        const r = qname(node, ref);
        if (r.ns === App.XML_NS) {
          return { name: r.local, ns: App.XML_NS, required: node.getAttribute('use') === 'required', default: node.getAttribute('default'), fixed: node.getAttribute('fixed'), type: builtin('string') };
        }
        decl = index.attribute[r.key];
        if (!decl) { warn('Attribute not found: ' + ref); return null; }
        ns = info(decl).tns;
      } else {
        const form = node.getAttribute('form');
        const qualified = form ? form === 'qualified' : info(node).attributeQualified;
        ns = qualified ? info(node).tns : null;
      }
      let type;
      if (decl.getAttribute('type')) type = simpleFromQName(decl, decl.getAttribute('type'));
      else if (xsChildren(decl, 'simpleType')[0]) type = simpleType(xsChildren(decl, 'simpleType')[0]);
      else type = builtin('string');
      return {
        name: decl.getAttribute('name'),
        ns: ns,
        required: node.getAttribute('use') === 'required',
        prohibited: node.getAttribute('use') === 'prohibited',
        default: node.getAttribute('default') !== null ? node.getAttribute('default') : decl.getAttribute('default'),
        fixed: node.getAttribute('fixed') !== null ? node.getAttribute('fixed') : decl.getAttribute('fixed'),
        type: type
      };
    }

    // Collect attributes from xs:attribute / xs:attributeGroup children of a node.
    function attributesOf(node, out, stack) {
      xsChildren(node).forEach(function (c) {
        if (c.localName === 'attribute') {
          const a = attribute(c);
          if (a) out.push(a);
        } else if (c.localName === 'attributeGroup') {
          const g = c.getAttribute('ref') ? lookup('attributeGroup', c, c.getAttribute('ref')) : c;
          if (!g) { warn('Attribute group not found: ' + c.getAttribute('ref')); return; }
          if (stack.indexOf(g) >= 0) return;
          attributesOf(g, out, stack.concat([g]));
        } else if (c.localName === 'anyAttribute') {
          warn('xs:anyAttribute is ignored (no extra attributes can be added).');
        }
      });
      return out;
    }

    // Merge attribute lists: later ones override earlier ones with the same name; prohibited ones are removed.
    function mergeAttributes(base, own) {
      const out = base.slice();
      own.forEach(function (a) {
        const i = out.findIndex(function (b) { return b.name === a.name && b.ns === a.ns; });
        if (i >= 0) out.splice(i, 1);
        if (!a.prohibited) out.push(a);
      });
      return out;
    }

    // --- Complex types ---
    const complexMemo = new Map();

    function complexType(node) {
      if (complexMemo.has(node)) return complexMemo.get(node);
      const t = {
        kind: 'complex',
        name: node.getAttribute('name'),
        ns: node.getAttribute('name') ? info(node).tns : null,
        abstract: node.getAttribute('abstract') === 'true',
        baseType: null, attributes: [], content: null, simpleContent: null
      };
      complexMemo.set(node, t); // set before filling, so recursive types terminate
      if (node.getAttribute('mixed') === 'true') warn('Mixed content (text between elements) is not supported; only child elements are shown.');

      const sc = xsChildren(node, 'simpleContent')[0];
      const cc = xsChildren(node, 'complexContent')[0];
      if (sc) {
        const der = xsChildren(sc, 'extension')[0] || xsChildren(sc, 'restriction')[0];
        const bt = typeFromQName(der, der.getAttribute('base'));
        let baseAttrs = [];
        if (bt.kind === 'simple') t.simpleContent = bt;
        else { t.simpleContent = bt.simpleContent || builtin('string'); baseAttrs = bt.attributes; t.baseType = bt; }
        if (der.localName === 'restriction') t.simpleContent = applyFacets(t.simpleContent, der);
        t.attributes = mergeAttributes(baseAttrs, attributesOf(der, [], []));
      } else if (cc) {
        const der = xsChildren(cc, 'extension')[0] || xsChildren(cc, 'restriction')[0];
        const bt = typeFromQName(der, der.getAttribute('base'));
        const own = particleOf(der);
        const ownAttrs = attributesOf(der, [], []);
        if (bt.kind === 'complex') {
          t.baseType = bt;
          if (der.localName === 'extension') {
            // Extension = base content followed by the new content.
            if (bt.content && own) t.content = { kind: 'sequence', minOccurs: 1, maxOccurs: 1, items: [bt.content, own] };
            else t.content = bt.content || own;
          } else {
            t.content = own; // restriction repeats the allowed content
          }
          t.attributes = mergeAttributes(bt.attributes, ownAttrs);
        } else {
          t.content = own; // e.g. extension of xs:anyType
          t.attributes = ownAttrs;
        }
      } else {
        t.content = particleOf(node);
        t.attributes = attributesOf(node, [], []);
      }
      return t;
    }

    // The single model group (sequence/choice/all/group) directly under a node, if any.
    function particleOf(node) {
      const c = xsChildren(node).filter(function (n) { return ['sequence', 'choice', 'all', 'group'].indexOf(n.localName) >= 0; })[0];
      return c ? particle(c) : null;
    }

    // --- Particles ---
    function particle(node) {
      const occ = occurs(node);
      switch (node.localName) {
        case 'element': return element(node, false);
        case 'sequence':
        case 'choice':
        case 'all': {
          const items = [];
          xsChildren(node).forEach(function (c) {
            if (c.localName === 'annotation') return;
            if (['element', 'sequence', 'choice', 'group', 'any'].indexOf(c.localName) < 0) { warn('xs:' + c.localName + ' is not supported yet.'); return; }
            const p = particle(c);
            if (p) items.push(p);
          });
          return { kind: node.localName, minOccurs: occ.minOccurs, maxOccurs: occ.maxOccurs, items: items };
        }
        case 'group': {
          const g = lookup('group', node, node.getAttribute('ref') || '');
          if (!g) { warn('Group not found: ' + node.getAttribute('ref')); return null; }
          const inner = particleOf(g);
          if (!inner) return null;
          // The ref's occurs wrap the group's content.
          return { kind: 'sequence', minOccurs: occ.minOccurs, maxOccurs: occ.maxOccurs, items: [inner] };
        }
        case 'any':
          return { kind: 'any', minOccurs: occ.minOccurs, maxOccurs: occ.maxOccurs, namespace: node.getAttribute('namespace') || '##any' };
        default:
          return null;
      }
    }

    // --- Elements ---
    const globalElementMemo = new Map();

    function element(node, isGlobal) {
      const occ = occurs(node);
      const ref = node.getAttribute('ref');
      if (ref) {
        const g = lookup('element', node, ref);
        if (!g) {
          warn('Element not found: ' + ref + ' (shown as text).');
          const r = qname(node, ref);
          return { kind: 'element', name: r.local, ns: r.ns, minOccurs: occ.minOccurs, maxOccurs: occ.maxOccurs, nillable: false, default: null, fixed: null, type: builtin('string') };
        }
        // Copy of the global declaration with local occurs.
        return Object.assign({}, globalElement(g), { minOccurs: occ.minOccurs, maxOccurs: occ.maxOccurs });
      }
      if (isGlobal && globalElementMemo.has(node)) return globalElementMemo.get(node);

      const form = node.getAttribute('form');
      const qualified = isGlobal || (form ? form === 'qualified' : info(node).elementQualified);
      const decl = {
        kind: 'element',
        name: node.getAttribute('name'),
        ns: qualified ? info(node).tns : null,
        minOccurs: occ.minOccurs,
        maxOccurs: occ.maxOccurs,
        nillable: node.getAttribute('nillable') === 'true',
        default: node.getAttribute('default'),
        fixed: node.getAttribute('fixed'),
        type: null
      };
      if (isGlobal) globalElementMemo.set(node, decl);
      if (node.getAttribute('abstract') === 'true' || node.getAttribute('substitutionGroup')) {
        warn('Substitution groups / abstract elements are not supported yet (' + decl.name + ').');
      }

      const typeAttr = node.getAttribute('type');
      const ic = xsChildren(node, 'complexType')[0];
      const is = xsChildren(node, 'simpleType')[0];
      if (typeAttr) decl.type = typeFromQName(node, typeAttr);
      else if (ic) decl.type = complexType(ic);
      else if (is) decl.type = simpleType(is);
      else decl.type = builtin('string');
      return decl;
    }

    function globalElement(node) { return element(node, true); }

    // --- Derived types (for abstract types: user picks a concrete one -> xsi:type) ---
    let allComplex = null;
    function derivedTypes(type) {
      if (!allComplex) allComplex = Object.keys(index.complexType).map(function (k) { return complexType(index.complexType[k]); });
      return allComplex.filter(function (t) {
        if (t.abstract || t === type) return false;
        for (let b = t.baseType; b; b = b.baseType) if (b === type) return true;
        return false;
      });
    }

    // --- Roots: global elements of the entry file and the files it includes ---
    const referenced = {};
    set.docs.forEach(function (d) {
      Array.prototype.forEach.call(d.doc.getElementsByTagNameNS(XS, 'element'), function (n) {
        if (n.getAttribute('ref')) referenced[qname(n, n.getAttribute('ref')).key] = true;
      });
    });
    let roots = [];
    set.docs.filter(function (d) { return d.entryGroup; }).forEach(function (d) {
      xsChildren(d.schema, 'element').forEach(function (n) {
        const e = Object.assign({}, globalElement(n), { minOccurs: 1, maxOccurs: 1 });
        e.likelyRoot = e.type.kind === 'complex' && !referenced[key(e.ns, e.name)];
        roots.push(e);
      });
    });
    // Likely roots first (complex type, not used via ref elsewhere).
    roots = roots.filter(function (r) { return r.likelyRoot; }).concat(roots.filter(function (r) { return !r.likelyRoot; }));

    return { roots: roots, warnings: warnings, prefixes: prefixes, derivedTypes: derivedTypes };
  };
})(window.App);
