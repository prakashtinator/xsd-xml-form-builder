// Simple types: picks the input for a type, builds the placeholder hint, and checks values
// against the built-in type and its facets (enumeration, pattern, length, range, digits).
(function (App) {
  'use strict';

  const el = App.el;

  const INTEGER_TYPES = ['integer', 'int', 'long', 'short', 'byte',
    'nonNegativeInteger', 'positiveInteger', 'nonPositiveInteger', 'negativeInteger',
    'unsignedLong', 'unsignedInt', 'unsignedShort', 'unsignedByte'];
  const DECIMAL_TYPES = ['decimal', 'float', 'double'];
  const INTEGER_MIN = { nonNegativeInteger: 0, positiveInteger: 1, unsignedLong: 0, unsignedInt: 0, unsignedShort: 0, unsignedByte: 0 };
  const INTEGER_MAX = { nonPositiveInteger: 0, negativeInteger: -1 };

  // Lexical checks for built-in types (simplified but practical).
  const LEXICAL = {
    date: [/^-?\d{4,}-\d\d-\d\d(Z|[+-]\d\d:\d\d)?$/, 'a date (YYYY-MM-DD)'],
    dateTime: [/^-?\d{4,}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/, 'a date-time (YYYY-MM-DDThh:mm:ss)'],
    time: [/^\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/, 'a time (hh:mm:ss)'],
    gYear: [/^-?\d{4,}(Z|[+-]\d\d:\d\d)?$/, 'a year (YYYY)'],
    gYearMonth: [/^-?\d{4,}-\d\d(Z|[+-]\d\d:\d\d)?$/, 'a year-month (YYYY-MM)'],
    boolean: [/^(true|false|1|0)$/, 'true or false']
  };

  // Which input to use for a simple type.
  function inputKind(t, required) {
    if (t.list) return 'text';
    if (t.enums) return 'enum';
    if (t.base === 'boolean') return required ? 'checkbox' : 'boolSelect';
    if (INTEGER_TYPES.indexOf(t.base) >= 0) return 'integer';
    if (DECIMAL_TYPES.indexOf(t.base) >= 0) return 'decimal';
    if (t.base === 'date') return 'date';
    if (t.base === 'dateTime') return 'dateTime';
    if (t.base === 'time') return 'time';
    return 'text';
  }

  // Short description of a type, used as placeholder and tooltip.
  App.typeHint = function (t) {
    const parts = [];
    if (t.list) parts.push('list of xs:' + t.list.base + ' (space-separated)');
    else parts.push('xs:' + t.base);
    if (t.length != null) parts.push('exactly ' + t.length + ' chars');
    else if (t.minLength != null || t.maxLength != null) {
      parts.push((t.minLength != null ? t.minLength : 0) + '–' + (t.maxLength != null ? t.maxLength : '∞') + ' chars');
    }
    const lo = t.minInclusive != null ? '≥ ' + t.minInclusive : (t.minExclusive != null ? '> ' + t.minExclusive : null);
    const hi = t.maxInclusive != null ? '≤ ' + t.maxInclusive : (t.maxExclusive != null ? '< ' + t.maxExclusive : null);
    if (lo && hi) parts.push(lo + ' and ' + hi); else if (lo || hi) parts.push(lo || hi);
    if (t.fractionDigits != null) parts.push('max ' + t.fractionDigits + ' decimals');
    if (t.totalDigits != null) parts.push('max ' + t.totalDigits + ' digits');
    t.patterns.forEach(function (g) { parts.push('pattern ' + g.join(' | ')); });
    return parts.join(' · ');
  };

  // XSD regex -> JS RegExp (anchored). Returns null if the browser can't handle it.
  const reCache = {};
  function toRegExp(p) {
    if (p in reCache) return reCache[p];
    let re = null;
    try {
      // \i, \c (XML name chars) have no JS equivalent: approximate.
      const js = p.replace(/\\i/g, '[A-Za-z_:]').replace(/\\c/g, '[-.0-9A-Za-z_:]')
        .replace(/\\I/g, '[^A-Za-z_:]').replace(/\\C/g, '[^-.0-9A-Za-z_:]');
      re = new RegExp('^(?:' + js + ')$', 'u');
    } catch (e) { re = null; }
    reCache[p] = re;
    return re;
  }

  function cmp(a, b, numeric) {
    if (numeric) return Number(a) - Number(b);
    return a < b ? -1 : (a > b ? 1 : 0); // dates/times compare as strings
  }

  // Check one atomic value against a simple type. Returns an error message or ''.
  function checkAtomic(t, v) {
    const base = t.base;
    const isInt = INTEGER_TYPES.indexOf(base) >= 0;
    const isNum = isInt || DECIMAL_TYPES.indexOf(base) >= 0;
    if (t.enums && t.enums.indexOf(v) < 0) return 'Must be one of: ' + t.enums.join(', ');
    if (isInt) {
      if (!/^[+-]?\d+$/.test(v)) return 'Must be a whole number';
      if (base in INTEGER_MIN && Number(v) < INTEGER_MIN[base]) return 'Must be ≥ ' + INTEGER_MIN[base];
      if (base in INTEGER_MAX && Number(v) > INTEGER_MAX[base]) return 'Must be ≤ ' + INTEGER_MAX[base];
    } else if (base === 'decimal') {
      if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(v)) return 'Must be a decimal number (e.g. 1234.50)';
    } else if (base === 'float' || base === 'double') {
      if (!/^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/.test(v)) return 'Must be a number';
    } else if (LEXICAL[base] && !LEXICAL[base][0].test(v)) {
      return 'Must be ' + LEXICAL[base][1];
    }
    // Length facets (characters)
    const len = Array.from(v).length;
    if (t.length != null && len !== Number(t.length)) return 'Must be exactly ' + t.length + ' characters';
    if (t.minLength != null && len < Number(t.minLength)) return 'At least ' + t.minLength + ' characters';
    if (t.maxLength != null && len > Number(t.maxLength)) return 'At most ' + t.maxLength + ' characters';
    // Range facets
    if (t.minInclusive != null && cmp(v, t.minInclusive, isNum) < 0) return 'Must be ≥ ' + t.minInclusive;
    if (t.maxInclusive != null && cmp(v, t.maxInclusive, isNum) > 0) return 'Must be ≤ ' + t.maxInclusive;
    if (t.minExclusive != null && cmp(v, t.minExclusive, isNum) <= 0) return 'Must be > ' + t.minExclusive;
    if (t.maxExclusive != null && cmp(v, t.maxExclusive, isNum) >= 0) return 'Must be < ' + t.maxExclusive;
    // Digit facets
    if (isNum && (t.fractionDigits != null || t.totalDigits != null)) {
      const m = v.replace(/^[+-]/, '').split('.');
      const intPart = m[0].replace(/^0+/, '');
      const frac = (m[1] || '').replace(/0+$/, '');
      if (t.fractionDigits != null && frac.length > Number(t.fractionDigits)) return 'Max ' + t.fractionDigits + ' decimals';
      if (t.totalDigits != null && intPart.length + frac.length > Number(t.totalDigits)) return 'Max ' + t.totalDigits + ' digits';
    }
    // Patterns: every derivation step must match one of its patterns
    for (let i = 0; i < t.patterns.length; i++) {
      const group = t.patterns[i];
      const res = group.map(toRegExp).filter(Boolean);
      if (res.length && !res.some(function (re) { return re.test(v); })) return 'Must match pattern ' + group.join(' | ');
    }
    return '';
  }

  // Check a value (handles xs:list). Returns '' when valid.
  App.checkSimple = function (t, v) {
    if (t.list) {
      const items = v.split(/\s+/).filter(Boolean);
      if (t.length != null && items.length !== Number(t.length)) return 'Must have exactly ' + t.length + ' items';
      if (t.minLength != null && items.length < Number(t.minLength)) return 'At least ' + t.minLength + ' items';
      if (t.maxLength != null && items.length > Number(t.maxLength)) return 'At most ' + t.maxLength + ' items';
      for (let i = 0; i < items.length; i++) {
        const m = checkAtomic(t.list, items[i]);
        if (m) return 'Item "' + items[i] + '": ' + m;
      }
      return '';
    }
    return checkAtomic(t, v);
  };

  // --- Generated test values for string fields: <prefix><timestamp> ---
  const STRING_BASES = ['string', 'normalizedString', 'token'];
  let lastStamp = 0;

  // Timestamp yyyyMMddHHmmssSSS. Never the same twice in a session (bumped by 1 ms if needed).
  function stamp() {
    const now = Math.max(Date.now(), lastStamp + 1);
    lastStamp = now;
    const d = new Date(now);
    const two = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) +
      two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + String(d.getMilliseconds()).padStart(3, '0');
  }

  // Prefix + timestamp, fitted to the length facets. When too long, the prefix is cut first,
  // then the timestamp keeps its last (most changing) digits. When too short, random A–Z/0–9 are added.
  App.generateString = function (t, prefix) {
    const ts = stamp();
    const max = t.length != null ? Number(t.length) : (t.maxLength != null ? Number(t.maxLength) : Infinity);
    const min = t.length != null ? Number(t.length) : (t.minLength != null ? Number(t.minLength) : 0);
    let pre = Array.from(prefix || '');
    let v;
    if (pre.length + ts.length <= max) v = pre.join('') + ts;
    else {
      const keepTs = Math.min(ts.length, Math.max(max - pre.length, Math.min(max, 6)));
      v = pre.slice(0, max - keepTs).join('') + ts.slice(ts.length - keepTs);
    }
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    while (Array.from(v).length < min) v += chars[Math.floor(Math.random() * chars.length)];
    return v;
  };

  // Can this type get a generate button? Plain strings only: no enum, list or pattern
  // (a pattern can't be guaranteed), and room for at least one character.
  function canGenerate(t, kind) {
    return kind === 'text' && !t.list && !t.enums && !t.patterns.length &&
      STRING_BASES.indexOf(t.base) >= 0 && !(t.maxLength != null && Number(t.maxLength) < 1) &&
      !(t.length != null && Number(t.length) < 1);
  }

  // Put the generate button right after its input (call once the input has a parent).
  App.placeGen = function (c) {
    if (c.gen && c.input.parentNode) c.input.parentNode.insertBefore(c.gen, c.input.nextSibling);
  };

  // Create an input control for a simple type.
  // opts: { required, default, fixed, id, name (for messages) }
  // Returns { input, read(), check() -> msg, isUserSet() }
  App.simpleControl = function (t, opts) {
    const required = !!opts.required;
    const kind = inputKind(t, required);
    const hint = App.typeHint(t) + (required ? '' : ' (optional)');
    let input;

    switch (kind) {
      case 'checkbox': input = el('input', { type: 'checkbox' }); break;
      case 'boolSelect':
      case 'enum': {
        input = el('select');
        const values = kind === 'enum' ? t.enums : ['true', 'false'];
        // Empty first option: "(not set)" for optional, "— select —" for required.
        let empty = required ? '— select —' : '(not set)';
        if (opts.default != null && !required) empty = '(default: ' + opts.default + ')';
        input.appendChild(el('option', { value: '', text: empty }));
        values.forEach(function (v) { input.appendChild(el('option', { value: v, text: v })); });
        break;
      }
      case 'integer': input = el('input', { type: 'number', step: '1' }); break;
      case 'decimal': input = el('input', { type: 'number', step: 'any' }); break;
      case 'date': input = el('input', { type: 'date' }); break;
      case 'dateTime': input = el('input', { type: 'datetime-local', step: '1' }); break;
      case 'time': input = el('input', { type: 'time', step: '1' }); break;
      default: input = el('input', { type: 'text' });
    }
    if (opts.id) input.id = opts.id;
    input.title = hint;
    if (input.tagName === 'INPUT' && (input.type === 'text' || input.type === 'number')) {
      input.placeholder = opts.default != null && !required ? hint + ' · default ' + opts.default : hint;
    }
    if (kind === 'text' && t.maxLength != null && !t.list) input.maxLength = Number(t.maxLength);
    if (kind === 'text' && t.length != null && !t.list) input.maxLength = Number(t.length);

    // Fixed value: prefilled and read-only. Default: prefilled when required (optional shows it as a hint).
    const preset = opts.fixed != null ? opts.fixed : (required ? opts.default : null);
    if (preset != null) setValue(preset);
    if (opts.fixed != null) { input.disabled = true; input.title = 'Fixed value: ' + opts.fixed; }

    // Small ⚄ button inside the right edge of string inputs: fills <prefix><timestamp>.
    let gen = null;
    if (opts.fixed == null && canGenerate(t, kind)) {
      input.classList.add('has-gen');
      gen = el('button', { type: 'button', className: 'gen', text: '⚄', tabIndex: -1,
        title: 'Fill with prefix + timestamp' + (t.maxLength != null || t.length != null ? ' (fitted to the length limit)' : '') });
      gen.addEventListener('click', function () {
        if (input.disabled) return;
        const pf = document.getElementById('genPrefix');
        input.value = App.generateString(t, pf ? pf.value : '');
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    function setValue(v) {
      if (kind === 'checkbox') input.checked = v === 'true' || v === '1';
      else if (kind === 'boolSelect') input.value = v === '1' ? 'true' : (v === '0' ? 'false' : v);
      else if (kind === 'dateTime') input.value = String(v).replace(/(Z|[+-]\d\d:\d\d)$/, '');
      else input.value = v;
    }

    function read() {
      if (kind === 'checkbox') return input.checked ? 'true' : 'false';
      let v = input.value.trim();
      if (kind === 'dateTime' && /T\d\d:\d\d$/.test(v)) v += ':00'; // xs:dateTime needs seconds
      if (kind === 'time' && /^\d\d:\d\d$/.test(v)) v += ':00';
      if (t.list) v = v.split(/\s+/).filter(Boolean).join(' ');
      return v;
    }

    return {
      input: input,
      gen: gen,       // generate button or null; place it with App.placeGen()
      kind: kind,
      read: read,
      set: setValue,
      // True if the user entered something (fixed values don't count).
      isUserSet: function () { return opts.fixed == null && kind !== 'checkbox' && read() !== ''; },
      check: function () {
        if (input.validity && input.validity.badInput) return 'Not a valid ' + (kind === 'integer' || kind === 'decimal' ? 'number' : 'value');
        const v = read();
        if (v === '') return required && kind !== 'checkbox' ? 'Required' : '';
        return App.checkSimple(t, v);
      }
    };
  };
})(window.App);
