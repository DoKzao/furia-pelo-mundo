'use strict';
// "Adicionar à agenda": arquivo .ics de um jogo (evento de 3 h, alarme 1 h antes). Com local: nome, endereço e link da página.

const icsDate = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Linhas de até 75 octetos (RFC 5545), continuação com espaço.
function fold(line) {
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > 74) { out.push(cur); cur = ' '; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n');
}

function matchIcs(match, { venue = null, publicUrl, now = Date.now() } = {}) {
  const start = Date.parse(match.start_utc);
  const title = `FURIA x ${match.opponent}${match.stage ? ` · ${match.stage}` : ''}${match.tentative ? ' (a confirmar)' : ''}`;
  const desc = [`${match.modality} · ${match.championship}`, match.best_of].filter(Boolean).join(' · ');
  const url = venue ? `${publicUrl}/toca/${venue.slug}` : publicUrl;
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FURIA//Mapa da torcida//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:jogo-${match.id}${venue ? '-' + venue.slug : ''}@${new URL(publicUrl).host}`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(start + 3 * 3600e3)}`,
    `SUMMARY:${esc(title)}`,
    `DESCRIPTION:${esc(desc + (venue ? `\n${venue.name}\n${url}` : ''))}`,
    ...(venue ? [`LOCATION:${esc(`${venue.name}, ${venue.address}, ${venue.city}/${venue.uf}`)}`] : []),
    `URL:${url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'TRIGGER:-PT1H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { matchIcs, icsDate };
