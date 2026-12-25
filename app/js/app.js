// Global namespace shared by all script files. Loaded first.
window.App = window.App || {};

(function (App) {
  'use strict';

  // XML Schema namespace: used only as an identifier to recognise xs: elements. Never fetched.
  App.XS_NS = 'http://www.w3.org/2001/XMLSchema';

  // Small DOM helper: create an element with attributes and children (text is set safely).
  App.el = function (tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) return;
        if (k === 'text') node.textContent = v;
        else if (k === 'className') node.className = v;
        else if (k in node && k !== 'list' && k !== 'type') node[k] = v;
        else node.setAttribute(k, v === true ? '' : v);
      });
    }
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  };

  // Remove all children of a node.
  App.clear = function (node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  };

  // Show a message box (type: error | warn | ok). items: optional list of strings.
  // Every box has a × to dismiss it; "ok" boxes also disappear by themselves after a few seconds.
  App.showMessage = function (container, type, text, items) {
    const close = App.el('button', { type: 'button', className: 'msg-close', text: '×', title: 'Dismiss' });
    const box = App.el('div', { className: 'msg ' + type }, [close, App.el('span', { text: text })]);
    close.addEventListener('click', function () { if (box.parentNode) box.parentNode.removeChild(box); });
    if (type === 'ok') setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 5000);
    if (items && items.length) {
      const ul = App.el('ul');
      items.forEach(function (i) { ul.appendChild(App.el('li', { text: i })); });
      box.appendChild(ul);
    }
    container.appendChild(box);
  };
})(window.App);
