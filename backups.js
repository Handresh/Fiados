import { normalizeBackup, parsePrice } from './records.js';

// Older JSON backups can contain characters that XML 1.0 cannot represent.
const nonXmlText = /[^\u0009\u000a\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;
const escapedXml = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeXml = (value) => value.replace(/[&<>"]/g, (character) => escapedXml[character]);

function nameElement(tag, value) {
  if (value.search(nonXmlText) === -1) return `<${tag}>${escapeXml(value)}</${tag}>`;
  const encoded = JSON.stringify(value).replace(nonXmlText, (character) =>
    '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  return `<${tag} codificacion="json">${escapeXml(encoded)}</${tag}>`;
}

export function serializeBackup({ records, payments }) {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<fiados version="1" moneda="CLP">', '  <compras>'];
  for (const { id, date, neighbor, items } of records) {
    lines.push(
      `    <fiado id="${escapeXml(id)}" fecha="${escapeXml(date)}">`,
      `      ${nameElement('vecino', neighbor)}`,
      '      <productos>'
    );
    for (const { name, price } of items) {
      lines.push('        <producto>', `          ${nameElement('nombre', name)}`,
        `          <precio>${price}</precio>`, '        </producto>');
    }
    lines.push('      </productos>', '    </fiado>');
  }
  lines.push('  </compras>', '  <pagos>');
  for (const { id, date, neighbor, kind, amount } of payments) {
    const type = kind === 'full' ? 'total' : 'abono';
    lines.push(
      `    <pago id="${escapeXml(id)}" fecha="${escapeXml(date)}" tipo="${type}">`,
      `      ${nameElement('vecino', neighbor)}`,
      `      <monto>${amount}</monto>`,
      '    </pago>'
    );
  }
  lines.push('  </pagos>', '</fiados>', '');
  return lines.join('\n');
}

function invalidBackup() {
  return new Error('La copia no tiene un formato válido.');
}

function isElement(element, name) {
  return element.localName === name && element.namespaceURI === null;
}

function child(parent, name) {
  const matches = [...parent.children].filter((element) => isElement(element, name));
  if (matches.length !== 1) throw invalidBackup();
  return matches[0];
}

function list(parent, name, read) {
  return [...parent.children].map((element) => {
    if (!isElement(element, name)) throw invalidBackup();
    return read(element);
  });
}

function textOf(element) {
  if (element.children.length) throw invalidBackup();
  return element.textContent;
}

function readName(element) {
  const encoding = element.getAttribute('codificacion');
  if (encoding === null) return textOf(element);
  if (encoding === 'json') return JSON.parse(textOf(element));
  throw invalidBackup();
}

function readEntry(element) {
  return {
    id: element.getAttribute('id'),
    date: element.getAttribute('fecha'),
    neighbor: readName(child(element, 'vecino'))
  };
}

export function parseBackup(text) {
  const source = text.trimStart();
  if (!source.startsWith('<')) return normalizeBackup(JSON.parse(source));
  if (source.includes('<!DOCTYPE')) throw invalidBackup();

  const { documentElement: root } = new DOMParser().parseFromString(source, 'application/xml');
  if (!isElement(root, 'fiados') || root.getAttribute('version') !== '1' || root.getAttribute('moneda') !== 'CLP') {
    throw invalidBackup();
  }

  const records = list(child(root, 'compras'), 'fiado', (element) => ({
    ...readEntry(element),
    items: list(child(element, 'productos'), 'producto', (product) => ({
      name: readName(child(product, 'nombre')),
      price: parsePrice(textOf(child(product, 'precio')).trim())
    }))
  }));
  const paymentKinds = new Map([['abono', 'partial'], ['total', 'full']]);
  const payments = list(child(root, 'pagos'), 'pago', (element) => ({
    ...readEntry(element),
    kind: paymentKinds.get(element.getAttribute('tipo')),
    amount: textOf(child(element, 'monto')).trim()
  }));
  return normalizeBackup({ version: 2, records, payments });
}
