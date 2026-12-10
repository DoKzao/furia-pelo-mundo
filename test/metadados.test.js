'use strict';
// Limpeza de metadados por lista de permissão (JPEG, PNG, WebP). Escrito pelo orquestrador depois do Lote 4C.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { stripJpeg, stripPng, stripWebp, exifOrientation } = require('../src/ops');

const seg = (m, body) => Buffer.concat([Buffer.from([0xff, m]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 255]), body]);
// EXIF de verdade (TIFF little-endian) com Orientation e um campo de texto "secreto".
function exifBody(orientation) {
  const t = Buffer.alloc(8 + 2 + 12 * 2 + 4 + 16);
  t.write('II', 0, 'latin1'); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4);
  t.writeUInt16LE(2, 8);
  let e = 10; t.writeUInt16LE(0x0110, e); t.writeUInt16LE(2, e + 2); t.writeUInt32LE(16, e + 4); t.writeUInt32LE(38, e + 8); // Model -> texto
  e = 22; t.writeUInt16LE(0x0112, e); t.writeUInt16LE(3, e + 2); t.writeUInt32LE(1, e + 4); t.writeUInt16LE(orientation, e + 8);
  t.write('MODELOSECRETO-XY', 38, 'latin1');
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
}
const SOI = Buffer.from([0xff, 0xd8]), EOI = Buffer.from([0xff, 0xd9]);
const JFIF = seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
const SOS = seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0]));

test('JPEG: lista de permissão tira tudo que não é imagem, inclusive o que vem depois do fim', () => {
  const dirty = Buffer.concat([SOI, JFIF,
    seg(0xe0, Buffer.from('JFXX\0MINIATURASECRETA', 'latin1')), seg(0xe1, exifBody(6)), seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0XMPSECRETO', 'latin1')),
    seg(0xe2, Buffer.from('MPF\0MPFSECRETO', 'latin1')), seg(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01perfil', 'latin1')), seg(0xeb, Buffer.from('APP11SECRETO')),
    seg(0xed, Buffer.from('Photoshop 3.0\0IPTCSECRETO')), seg(0xef, Buffer.from('APP15SECRETO')), seg(0xfe, Buffer.from('COMSECRETO')),
    seg(0xdb, Buffer.alloc(65, 1)), seg(0xc2, Buffer.alloc(11, 2)), seg(0xc4, Buffer.alloc(20, 3)),
    SOS, Buffer.from([0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33]), seg(0xfe, Buffer.from('COMENTREVARREDURAS')), seg(0xc4, Buffer.alloc(8, 4)),
    SOS, Buffer.from([0x44, 0xff, 0x00, 0x55]), EOI,
    Buffer.from('VIDEOSECRETO-DEPOIS-DO-FIM'), SOI, Buffer.from('OUTRAIMAGEM'), EOI]);
  const clean = stripJpeg(dirty);
  for (const s of ['MINIATURASECRETA', 'MODELOSECRETO', 'XMPSECRETO', 'MPFSECRETO', 'APP11SECRETO', 'IPTCSECRETO', 'APP15SECRETO', 'COMSECRETO', 'COMENTREVARREDURAS', 'VIDEOSECRETO', 'OUTRAIMAGEM'])
    assert.ok(!clean.includes(s), `manteve ${s}`);
  assert.ok(clean.includes('JFIF') && clean.includes('ICC_PROFILE'), 'JFIF e perfil de cor ficam');
  assert.deepEqual([...clean.subarray(-2)], [0xff, 0xd9], 'termina no fim da imagem');
  assert.equal(clean.filter((b, i) => b === 0xff && clean[i + 1] === 0xda).length, 2, 'as duas varreduras ficam');
  assert.ok(clean.includes(Buffer.from([0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33])) && clean.includes(Buffer.from([0x44, 0xff, 0x00, 0x55])), 'dados comprimidos intactos');
  // A orientação é a única coisa que sobra do EXIF: um bloco de 36 bytes, logo depois do JFIF.
  const at = clean.indexOf(Buffer.from('Exif\0\0', 'latin1'));
  assert.ok(at > 0, 'bloco de orientação presente');
  assert.equal(exifOrientation(clean.subarray(at, at + 32)), 6);
  assert.equal(clean.indexOf(Buffer.from([0xff, 0xe1])), 2 + JFIF.length, 'logo depois do JFIF');
  assert.equal(clean.filter((b, i) => b === 0xff && clean[i + 1] === 0xe1).length, 1);
});

test('JPEG: sem orientação (ou orientação normal) não sobra EXIF nenhum; arquivo quebrado é recusado', () => {
  const plain = stripJpeg(Buffer.concat([SOI, JFIF, seg(0xe1, exifBody(1)), SOS, Buffer.from('dados'), EOI]));
  assert.ok(!plain.includes('Exif'));
  assert.throws(() => stripJpeg(Buffer.concat([SOI, JFIF, EOI])), /JPEG inválido/, 'sem varredura');
  assert.throws(() => stripJpeg(Buffer.concat([SOI, JFIF, SOS, Buffer.from('semfim')])), /JPEG inválido/, 'sem fim');
  assert.throws(() => stripJpeg(Buffer.concat([SOI, Buffer.from([0xff, 0xe1, 0xff, 0xff, 1, 2])])), /JPEG inválido/, 'tamanho mentiroso');
  assert.equal(exifOrientation(Buffer.from('Exif\0\0II*\0\xff\xff\xff\x7f', 'latin1')), 0, 'EXIF com ponteiro fora do arquivo não derruba');
});

test('PNG: só blocos de imagem e cor; nada depois do IEND', () => {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dirty = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('gAMA', Buffer.alloc(4, 1)), chunk('tIME', Buffer.from('DATASEC')), chunk('eXIf', Buffer.from('EXIFSECRETO')),
    chunk('prVt', Buffer.from('PRIVADOSECRETO')), chunk('zTXt', Buffer.from('Comment\0\0ZTXTSECRETO')), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0, 0, 0]))),
    chunk('IEND', Buffer.alloc(0)), Buffer.from('LIXOSECRETO-DEPOIS-DO-FIM')]);
  const clean = stripPng(dirty);
  for (const s of ['DATASEC', 'EXIFSECRETO', 'PRIVADOSECRETO', 'ZTXTSECRETO', 'LIXOSECRETO', 'tIME', 'eXIf', 'prVt', 'zTXt']) assert.ok(!clean.includes(s), `manteve ${s}`);
  for (const s of ['IHDR', 'gAMA', 'IDAT', 'IEND']) assert.ok(clean.includes(s), `perdeu ${s}`);
  assert.equal(clean.subarray(-8, -4).toString('latin1'), 'IEND');
});

test('WebP: tira EXIF e XMP, desliga os avisos no VP8X e corrige o tamanho', () => {
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.write(type, 0, 'latin1'); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x2c; // ICC + EXIF + XMP
  const body = Buffer.concat([chunk('VP8X', vp8x), chunk('ICCP', Buffer.from('perfil')), chunk('VP8 ', Buffer.from('imagemwebp')), chunk('EXIF', Buffer.from('EXIFSECRETOWEBP')), chunk('XMP ', Buffer.from('XMPSECRETOWEBP'))]);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(4 + body.length, 4); head.write('WEBP', 8, 'latin1');
  const clean = stripWebp(Buffer.concat([head, body, Buffer.from('LIXODEPOIS')]));
  for (const s of ['EXIFSECRETOWEBP', 'XMPSECRETOWEBP', 'LIXODEPOIS']) assert.ok(!clean.includes(s), `manteve ${s}`);
  assert.ok(clean.includes('imagemwebp') && clean.includes('ICCP'));
  assert.equal(clean.readUInt32LE(4), clean.length - 8, 'tamanho do RIFF corrigido');
  assert.equal(clean[20] & 0x0c, 0, 'avisos de EXIF e XMP desligados'); assert.equal(clean[20] & 0x20, 0x20, 'aviso de perfil de cor mantido');
  assert.throws(() => stripWebp(Buffer.from('RIFF\x04\0\0\0WEBPxxxxxxxx', 'latin1')), /WebP inválido/);
});
