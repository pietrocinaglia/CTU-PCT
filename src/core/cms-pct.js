'use strict';

const crypto = require('crypto');
const OID = {
  signedData: '1.2.840.113549.1.7.2', data: '1.2.840.113549.1.7.1',
  ocspBasic: '1.3.6.1.5.5.7.48.1.1', ocspResponse: '1.3.6.1.5.5.7.16.2',
  timestamp: '1.2.840.113549.1.9.16.2.14', counterSignature: '1.2.840.113549.1.9.6'
};
const REVOCATION_ATTRIBUTES = new Set([
  '1.2.840.113549.1.9.16.2.22',
  '1.2.840.113549.1.9.16.2.24',
  '1.2.840.113583.1.1.8'
]);
const ARCHIVE_ATTRIBUTES = new Set([
  '1.2.840.113549.1.9.16.2.27', '1.2.840.113549.1.9.16.2.48', '0.4.0.1733.2.4'
]);
function fail(message = 'Struttura CMS non supportata.') { throw new Error(message); }
function readNode(buffer, start = 0, limit = buffer.length, depth = 0) {
  if (depth > 64) fail('ASN.1 troppo annidato.');
  if (start + 2 > limit) fail('CMS troncato.');
  let offset = start;
  const tag = buffer[offset++];
  if ((tag & 31) === 31) fail('Tag ASN.1 non supportato.');
  let length = buffer[offset++];
  if (length & 128) {
    const count = length & 127;
    if (!count) {
      if (!(tag & 32)) fail('Lunghezza indefinita su un valore ASN.1 primitivo.');
      const contentStart = offset;
      while (offset + 2 <= limit) {
        if (buffer[offset] === 0 && buffer[offset + 1] === 0) {
          return { tag, start, contentStart, contentEnd: offset, end: offset + 2,
            raw: buffer.subarray(start, offset + 2), value: buffer.subarray(contentStart, offset), buffer };
        }
        offset = readNode(buffer, offset, limit, depth + 1).end;
      }
      fail('CMS BER troncato: manca la fine del contenitore.');
    }
    if (count > 4 || offset + count > limit) fail('Lunghezza CMS non valida.');
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + buffer[offset++];
  }
  const end = offset + length;
  if (end > limit) fail('CMS troncato.');
  if (!tag) fail('Fine contenitore ASN.1 inattesa.');
  return { tag, start, contentStart: offset, contentEnd: end, end, raw: buffer.subarray(start, end), value: buffer.subarray(offset, end), buffer };
}
function children(node) {
  if (!(node.tag & 32)) fail('Contenitore ASN.1 atteso.');
  const result = [];
  for (let offset = node.contentStart; offset < node.contentEnd;) {
    const next = readNode(node.buffer, offset, node.contentEnd);
    result.push(next); offset = next.end;
  }
  return result;
}
function oid(node) {
  if (node?.tag !== 6 || !node.value.length) fail('OID CMS non valido.');
  const arcs = [];
  let value = 0n;
  for (const byte of node.value) {
    value = value * 128n + BigInt(byte & 127);
    if (!(byte & 128)) { arcs.push(value); value = 0n; }
  }
  if (node.value.at(-1) & 128 || !arcs.length) fail('OID CMS troncato.');
  const first = arcs.shift();
  const prefix = first < 40n ? [0n, first] : first < 80n ? [1n, first - 40n] : [2n, first - 80n];
  return [...prefix, ...arcs].join('.');
}
function integer(node) {
  if (node?.tag !== 2 || node.value.length !== 1) fail('Versione CMS non supportata.');
  return node.value[0];
}
function encode(tag, values) {
  const value = Buffer.concat(values);
  let length = value.length;
  const bytes = [];
  do { bytes.unshift(length & 255); length = Math.floor(length / 256); } while (length);
  const prefix = value.length < 128 ? [tag, value.length] : [tag, 128 | bytes.length, ...bytes];
  return Buffer.concat([Buffer.from(prefix), value]);
}
function parseCms(buffer) {
  const root = readNode(buffer);
  if (root.tag !== 48 || root.end !== buffer.length) fail('Il file deve contenere un solo CMS SignedData.');
  const content = children(root);
  if (content.length !== 2 || oid(content[0]) !== OID.signedData || content[1].tag !== 160) fail('Firma CMS SignedData attesa.');
  const wrapper = children(content[1]);
  if (wrapper.length !== 1 || wrapper[0].tag !== 48) fail();
  const fields = children(wrapper[0]);
  if (fields.length < 4 || fields[1].tag !== 49 || fields[2].tag !== 48 || fields.at(-1).tag !== 49) fail();
  const optional = fields.slice(3, -1);
  if (optional.some(n => ![160, 161].includes(n.tag)) || new Set(optional.map(n => n.tag)).size !== optional.length) fail();
  const certs = optional.find(n => n.tag === 160);
  const revocations = optional.find(n => n.tag === 161);
  return { root, content, fields, certs, revocations, signerSet: fields.at(-1), version: integer(fields[0]) };
}
function signerFields(signer) {
  if (signer.tag !== 48) fail('SignerInfo non valido.');
  const fields = children(signer);
  const signed = fields[3]?.tag === 160 ? fields[3] : null;
  const signatureIndex = signed ? 5 : 4;
  if (fields[signatureIndex]?.tag !== 4 || fields.length < signatureIndex + 1 || fields.length > signatureIndex + 2) fail('SignerInfo non supportato.');
  const unsigned = fields[signatureIndex + 1];
  if (unsigned && unsigned.tag !== 161) fail();
  return { fields, signed, unsigned, signature: fields[signatureIndex] };
}
function attributes(node) {
  return node ? children(node).map(n => {
    const fields = children(n);
    if (n.tag !== 48 || fields.length !== 2 || fields[1].tag !== 49) fail('Attributo CMS non valido.');
    return { id: oid(fields[0]), values: children(fields[1]) };
  }) : [];
}
function sha(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function inspectCmsForPct(buffer, depth = 0) {
  if (depth > 8) fail('Troppi livelli CMS annidati.');
  const cms = parseCms(buffer);
  const infos = children(cms.signerSet);
  if (!infos.length) fail('Firma CMS senza firmatari.');
  const report = { cmsVersion: cms.version, crlCount: 0, ocspCount: 0, otherRevocationCount: 0,
    revocationAttributeCount: 0, nestedRevocationCount: 0, archiveTimestampCount: 0,
    unsupportedUnsignedAttributeCount: 0,
    signerCount: infos.length, signers: [], certificatesSha256: cms.certs ? sha(cms.certs.raw) : '',
    encapsulatedContentSha256: sha(cms.fields[2].raw) };
  for (const item of cms.revocations ? children(cms.revocations) : []) {
    if (item.tag === 48) report.crlCount++;
    else if (item.tag === 161) {
      const id = oid(children(item)[0]);
      if ([OID.ocspBasic, OID.ocspResponse].includes(id)) report.ocspCount++;
      else report.otherRevocationCount++;
    } else fail('Informazioni di revoca CMS non supportate.');
  }
  for (const info of infos) {
    const s = signerFields(info);
    const signedAttrs = attributes(s.signed), unsignedAttrs = attributes(s.unsigned);
    const all = [...signedAttrs, ...unsignedAttrs];
    report.revocationAttributeCount += all.filter(a => REVOCATION_ATTRIBUTES.has(a.id)).length;
    report.archiveTimestampCount += all.filter(a => ARCHIVE_ATTRIBUTES.has(a.id)).length;
    report.unsupportedUnsignedAttributeCount += unsignedAttrs.filter(a => ![OID.timestamp, OID.counterSignature].includes(a.id)).length;

    for (const attr of unsignedAttrs) {
      if (attr.id === OID.timestamp) {
        for (const value of attr.values) {
          const nested = inspectCmsForPct(value.raw, depth + 1);
          report.nestedRevocationCount += nested.revocationCount;
        }
      } else if (attr.id === OID.counterSignature) {
        for (const value of attr.values) {
          const nested = signerFields(value);
          report.nestedRevocationCount += [...attributes(nested.signed), ...attributes(nested.unsigned)].filter(a => REVOCATION_ATTRIBUTES.has(a.id)).length;

          if (attributes(nested.unsigned).some(a => [OID.timestamp, OID.counterSignature].includes(a.id))) fail('Controfirma annidata non supportata per il controllo PCT.');
        }
      }
    }
    report.signers.push({ signatureSha256: sha(s.signature.raw), signedAttributesSha256: s.signed ? sha(s.signed.raw) : '',
      signerInfoSha256: sha(info.raw), version: integer(s.fields[0]) });
  }
  report.revocationCount = report.crlCount + report.ocspCount + report.otherRevocationCount + report.revocationAttributeCount + report.nestedRevocationCount;
  report.revocationFree = report.revocationCount === 0;
  return report;
}
function removeUnsignedRevocations(buffer) {
  const before = inspectCmsForPct(buffer);
  if (before.revocationFree) return { buffer, changed: false, before, after: before };
  if (before.revocationAttributeCount || before.nestedRevocationCount || before.archiveTimestampCount || before.unsupportedUnsignedAttributeCount) {
    fail('I dati di revoca sono in attributi o firme annidate, oppure è presente una marca di archivio. Occorre produrre una nuova firma CAdES-BES senza dati di revoca.');
  }
  const cms = parseCms(buffer);
  const choices = cms.certs ? children(cms.certs) : [];
  const eContentType = oid(children(cms.fields[2])[0]);
  const version = choices.some(n => n.tag === 163) ? 5 : choices.some(n => n.tag === 162) ? 4
    : choices.some(n => n.tag === 161) || before.signers.some(s => s.version === 3) || eContentType !== OID.data ? 3 : 1;
  const fields = cms.fields.filter(n => n !== cms.revocations).map((n, i) => i === 0 ? Buffer.from([2, 1, version]) : n.raw);
  const result = encode(48, [cms.content[0].raw, encode(160, [encode(48, fields)])]);
  const after = inspectCmsForPct(result);
  if (!after.revocationFree || before.encapsulatedContentSha256 !== after.encapsulatedContentSha256
    || before.certificatesSha256 !== after.certificatesSha256 || JSON.stringify(before.signers) !== JSON.stringify(after.signers)) {
    fail('La conversione CMS non ha preservato tutti i campi firmati.');
  }
  return { buffer: result, changed: true, before, after };
}
module.exports = { inspectCmsForPct, removeUnsignedRevocations };
